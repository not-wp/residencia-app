/* Janelinha da sessão de hoje.
 *
 * Abre uma mini janela que fica por cima das outras abas e programas
 * (Document Picture-in-Picture, Chrome/Edge no computador), pequena, com um
 * tema da fila de hoje por vez (setas ou ← → para passar):
 * tema, área e número de questões. Dá para lançar os acertos de cada tema ali
 * mesmo; o lançamento passa pelo mesmo caminho do modal "Concluir"
 * (registrarRevisaoRapida → apiApplyReviewDone) e a fila da página principal
 * se atualiza junto.
 *
 * Navegador de computador sem essa API (Firefox, Safari) cai numa janela popup
 * comum. No celular o botão não aparece.
 *
 * Quem desenha é a página principal: renderFilaRevisoes() chama
 * SinaJanelinha.atualizar(fila) toda vez que a fila muda.
 */
(function () {
  'use strict';

  var temPip = 'documentPictureInPicture' in window;
  var ehCelular = !!(window.matchMedia &&
    window.matchMedia('(pointer: coarse)').matches &&
    !window.matchMedia('(any-pointer: fine)').matches);
  // Só no computador: em tela de toque a janelinha não faz sentido (e o PiP não existe).
  var disponivel = !ehCelular;

  var win = null;          // a janelinha aberta (ou null)
  var fila = [];
  var atual = null;        // alvo do tema que está no cartão
  var msg = null;          // última confirmação mostrada
  // Placar em andamento por tema: { a: acertos, e: erros, hist: ['a','e',...], t0, t1 }.
  // Fica no localStorage do dia, para não perder se fechar a janelinha ou der F5.
  var CHAVE_PLACAR = 'janelinhaPlacar';
  var placares = carregarPlacares();
  var salvando = {};       // alvo -> true enquanto grava
  var erros = {};          // alvo -> mensagem
  var observador = null;

  // Variáveis de tema copiadas da página principal (claro/escuro e cores das áreas).
  var VARS = [
    '--paper', '--surface', '--surface-alt', '--ink', '--ink-soft', '--ink-faint',
    '--line', '--line-strong', '--accent', '--accent-strong', '--accent-soft',
    '--accent-softer', '--accent-ink', '--accent-gradient', '--success', '--success-soft',
    '--danger', '--danger-soft', '--rust-strong', '--rust-soft',
    '--area-ped', '--area-cm', '--area-emg', '--area-go', '--area-medprev',
    '--area-cx', '--area-psiquiatria', '--area-outras'
  ];

  var CSS = [
    '*{box-sizing:border-box}',
    'html,body{margin:0;height:100%;overflow:hidden}',
    'body{font-family:"Plus Jakarta Sans",system-ui,-apple-system,"Segoe UI",sans-serif;font-weight:500;',
    '  background:var(--surface);color:var(--ink);font-size:13px;line-height:1.3;display:flex;flex-direction:column;',
    '  -webkit-font-smoothing:antialiased;user-select:none}',
    'button,input{font:inherit;color:inherit}',
    '.cartao{flex:1;display:flex;flex-direction:column;justify-content:center;gap:8px;padding:8px 8px 6px;min-height:0}',
    '.topo{display:flex;align-items:center;gap:6px}',
    '.seta{flex:0 0 auto;width:30px;height:30px;border-radius:9px;border:1px solid var(--line-strong);background:var(--surface);',
    '  display:flex;align-items:center;justify-content:center;cursor:pointer;color:var(--ink-soft);padding:0}',
    '.seta:hover:not(:disabled){border-color:var(--accent);color:var(--accent-strong);background:var(--accent-softer)}',
    '.seta:disabled{opacity:.35;cursor:default}',
    '.tema{flex:1;min-width:0;display:flex;gap:7px;align-items:stretch}',
    '.tema .cor{flex:0 0 4px;border-radius:4px;background:var(--area,var(--area-outras))}',
    '.tema .txt{min-width:0;flex:1}',
    '.tema strong{display:block;font-weight:800;font-size:14px;letter-spacing:-.015em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tema small{display:block;font-size:11.5px;color:var(--ink-soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tema small b{color:var(--ink);font-weight:800}',
    '.tema small .ex{color:var(--rust-strong);font-weight:700}',
    '.feito .tema strong{text-decoration:line-through;text-decoration-color:var(--ink-faint);color:var(--ink-soft)}',
    '.acao{display:flex;align-items:center;gap:5px;min-height:32px}',
    '.acao label{font-size:11.5px;font-weight:700;color:var(--ink-soft)}',
    '.cont{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;border-radius:9px;padding:6px 8px;cursor:pointer;',
    '  font-weight:800;font-size:12.5px;border:1px solid transparent;white-space:nowrap}',
    '.cont b{font-size:15px;font-variant-numeric:tabular-nums}',
    '.cont.acerto{background:var(--success-soft);color:var(--success)}',
    '.cont.acerto:hover:not(:disabled){border-color:var(--success)}',
    '.cont.erro{background:var(--danger-soft);color:var(--danger)}',
    '.cont.erro:hover:not(:disabled){border-color:var(--danger)}',
    '.cont:active:not(:disabled){transform:scale(.97)}',
    '.volta{flex:0 0 auto;width:30px;height:30px;border-radius:9px;border:1px solid var(--line-strong);background:var(--surface);',
    '  color:var(--ink-soft);cursor:pointer;padding:0;display:flex;align-items:center;justify-content:center}',
    '.volta:hover:not(:disabled){border-color:var(--accent);color:var(--accent-strong)}',
    '.volta:disabled,.btn-pri:disabled{opacity:.4;cursor:default}',
    '.acao input{width:46px;padding:5px 4px;border:1px solid var(--line-strong);border-radius:8px;background:var(--surface);',
    '  font-weight:800;font-size:14px;text-align:center;font-variant-numeric:tabular-nums;user-select:text;-moz-appearance:textfield}',
    '.acao input::-webkit-inner-spin-button,.acao input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}',
    '.acao input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}',
    '.acao .de{font-size:11.5px;color:var(--ink-faint)}',
    '.btn{border:0;border-radius:9px;padding:6px 11px;font-weight:800;font-size:12.5px;cursor:pointer;white-space:nowrap}',
    '.btn:disabled{opacity:.6;cursor:wait}',
    '.btn-pri{background:var(--accent-gradient);color:#fff;margin-left:auto}',
    '.btn-sec{background:var(--surface);border:1px solid var(--line-strong);color:var(--ink);flex:1;padding:6px 4px;font-size:11.5px}',
    '.btn-sec:hover:not(:disabled){border-color:var(--accent);color:var(--accent-strong)}',
    '.ok{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:var(--success)}',
    '.ok i{font-style:normal;width:20px;height:20px;border-radius:50%;background:var(--success);color:#fff;display:flex;align-items:center;justify-content:center;font-size:11px}',
    '.btn-link{background:none;border:0;padding:4px 6px;margin-left:auto;font-size:11.5px;font-weight:700;color:var(--ink-faint);cursor:pointer}',
    '.btn-link:hover{color:var(--accent)}',
    '.msg{font-size:11px;font-weight:700;color:var(--ink-faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.msg.erro{color:var(--danger)}',
    '.msg.bom{color:var(--success)}',
    '.pe{display:flex;align-items:center;gap:7px;padding:0 9px 7px}',
    '.pe .barra{flex:1;height:4px;border-radius:4px;background:var(--line);overflow:hidden}',
    '.pe .barra i{display:block;height:100%;background:var(--accent-gradient);transition:width .4s ease}',
    '.pe span{font-size:10.5px;font-weight:700;color:var(--ink-faint);font-variant-numeric:tabular-nums;white-space:nowrap}',
    '.vazio{flex:1;display:flex;align-items:center;justify-content:center;text-align:center;padding:10px 14px;font-size:12.5px;color:var(--ink-soft)}'
  ].join('\n');

  function diaHoje() {
    var d = new Date(Date.now() - 4 * 3600e3); // dia de estudo vira às 4h
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function carregarPlacares() {
    try {
      var o = JSON.parse(localStorage.getItem(CHAVE_PLACAR) || 'null');
      if (o && o.dia === diaHoje() && o.temas && typeof o.temas === 'object') return o.temas;
    } catch (e) { /* sem storage: só nesta sessão */ }
    return {};
  }

  function guardarPlacares() {
    try { localStorage.setItem(CHAVE_PLACAR, JSON.stringify({ dia: diaHoje(), temas: placares })); } catch (e) {}
  }

  function placar(alvo) {
    var p = placares[alvo];
    if (!p || typeof p !== 'object') p = placares[alvo] = { a: 0, e: 0, hist: [], t0: 0, t1: 0 };
    if (!Array.isArray(p.hist)) p.hist = [];
    return p;
  }

  function marcar(alvo, tipo) {
    var p = placar(alvo);
    var agora = Date.now();
    if (!p.t0) p.t0 = agora;
    p.t1 = agora;
    if (tipo === 'a') p.a++; else p.e++;
    p.hist.push(tipo);
    delete erros[alvo];
    msg = null;
    guardarPlacares();
    render();
  }

  function voltarToque(alvo) {
    var p = placar(alvo);
    var ult = p.hist.pop();
    if (ult === 'a' && p.a > 0) p.a--;
    else if (ult === 'e' && p.e > 0) p.e--;
    if (!p.hist.length) { p.t0 = 0; p.t1 = 0; }
    guardarPlacares();
    render();
  }

  // Tempo do bloco: do 1º ao último toque, mais uma questão média (o 1º toque
  // já é o fim da 1ª questão). Sem medida confiável, fica o tempo estimado.
  function tempoMedido(p) {
    var n = p.a + p.e;
    if (n < 2 || !p.t0 || !p.t1 || p.t1 <= p.t0) return 0;
    var seg = (p.t1 - p.t0) / 1000 * n / (n - 1);
    // Pausa longa no meio (almoço, plantão) estragaria a média de tempo do tema.
    if (seg / n > 15 * 60) return 0;
    return Math.round(seg);
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function partes(item) {
    if (item.area || item.subarea) return { area: item.area || '', subarea: item.subarea || '' };
    var p = String(item.alvo || '').split('::');
    return { area: (p[0] || '').trim(), subarea: (p[1] || '').trim() };
  }

  function corArea(area) {
    try { if (typeof areaCss === 'function') return areaCss(area); } catch (e) { /* segue */ }
    return 'var(--area-outras)';
  }

  function questoes(item) {
    var q = Number(item.questoesSugeridas);
    return isFinite(q) ? Math.max(0, Math.round(q)) : NaN;
  }

  function ehRemem(item) { return item.tipo === 'rememoracao_ativa'; }

  function acharItem(alvo) {
    for (var i = 0; i < fila.length; i++) if (fila[i] && fila[i].alvo === alvo) return fila[i];
    return null;
  }

  // ---------- tema ----------
  function sincronizarTema() {
    if (!win || win.closed) return;
    var raiz = win.document.documentElement;
    var cs = getComputedStyle(document.documentElement);
    VARS.forEach(function (v) {
      var val = cs.getPropertyValue(v);
      if (val) raiz.style.setProperty(v, val.trim());
    });
    // cores de área personalizadas (--area-c-CHAVE no style do :root)
    var st = document.documentElement.style;
    for (var i = 0; i < st.length; i++) {
      if (st[i].indexOf('--area-c-') === 0) raiz.style.setProperty(st[i], st.getPropertyValue(st[i]));
    }
    var tema = document.documentElement.getAttribute('data-theme') || 'light';
    raiz.setAttribute('data-theme', tema);
    raiz.style.colorScheme = tema === 'dark' ? 'dark' : 'light';
  }

  // ---------- montar a janela ----------
  function montar(w) {
    var d = w.document;
    d.documentElement.lang = 'pt-BR';
    d.head.innerHTML =
      '<meta charset="utf-8">' +
      '<title>Sina · hoje</title>' +
      '<link rel="icon" href="' + location.origin + '/favicon.ico">' +
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap">';
    var style = d.createElement('style');
    style.textContent = CSS;
    d.head.appendChild(style);
    d.body.innerHTML = '<div id="raiz" style="display:contents"></div>';
    d.body.addEventListener('click', aoClicar);
    d.body.addEventListener('keydown', aoTeclar);
    sincronizarTema();
  }

  // ---------- navegação ----------
  // A janelinha mostra um tema por vez (o "atual") e as setas passam.
  function navegaveis() {
    return fila.filter(function (i) { return i && !i.hidden; });
  }

  function indiceAtual(lista) {
    if (!lista.length) return -1;
    if (atual) {
      for (var i = 0; i < lista.length; i++) if (lista[i].alvo === atual) return i;
    }
    // Sem escolha (ou o tema saiu da fila): primeiro que falta fazer.
    for (var j = 0; j < lista.length; j++) if (!lista[j].__done) return j;
    return 0;
  }

  function irPara(passo) {
    var lista = navegaveis();
    var i = indiceAtual(lista);
    if (i < 0) return;
    var n = Math.max(0, Math.min(lista.length - 1, i + passo));
    atual = lista[n].alvo;
    msg = null;
    render(true);
  }

  // Depois de lançar: o próximo que ainda falta (para a frente, depois do começo).
  function proximoPendente(alvo) {
    var lista = navegaveis();
    var i = -1;
    for (var k = 0; k < lista.length; k++) if (lista[k].alvo === alvo) i = k;
    for (var a = 1; a <= lista.length; a++) {
      var it = lista[(i + a + lista.length) % lista.length];
      if (it && !it.__done) return it.alvo;
    }
    return alvo;
  }

  // ---------- desenhar ----------
  function render(focar) {
    if (!win || win.closed) return;
    var d = win.document;
    var raiz = d.getElementById('raiz');
    if (!raiz) return;

    var lista = navegaveis();
    if (!lista.length) {
      raiz.innerHTML = '<div class="vazio">Gere a lista na Sina e os temas de hoje aparecem aqui.</div>';
      return;
    }
    var idx = indiceAtual(lista);
    var item = lista[idx];
    atual = item.alvo;

    var feitos = lista.filter(function (i) { return i.__done; }).length;
    var p = partes(item);
    var nome = p.subarea || item.alvo || '—';
    var remem = ehRemem(item);
    var q = questoes(item);
    var extras = item.__done ? 0 : Math.max(0, Math.round(Number(item.questoesExtras) || 0));
    var ocupado = !!salvando[item.alvo];
    var dis = ocupado ? ' disabled' : '';

    var detalhe = esc(p.area || '');
    if (remem) detalhe += (detalhe ? ' · ' : '') + 'rememoração';
    else if (item.__done) {
      detalhe += (detalhe ? ' · ' : '') + (isFinite(q) ? q + ' ' + (q === 1 ? 'questão' : 'questões') : '');
    } else if (isFinite(q)) {
      var feitasQ = placar(item.alvo).a + placar(item.alvo).e;
      detalhe += (detalhe ? ' · ' : '') + (feitasQ ? '<b>' + feitasQ + '</b> de ' + q : '<b>' + q + '</b>') + ' ' + (q === 1 ? 'questão' : 'questões');
      if (extras > 0) detalhe += ' <span class="ex">(+' + extras + ' reforço)</span>';
    }

    var acao;
    if (item.__done) {
      acao = '<span class="ok"><i>✓</i>Feito</span>' +
        '<button type="button" class="btn-link" data-acao="desfazer"' + dis + '>' + (ocupado ? 'Desfazendo…' : 'Desfazer') + '</button>';
    } else if (remem) {
      acao = '<button type="button" class="btn btn-sec" data-acao="remem" data-nivel="bem"' + dis + '>Lembrei bem</button>' +
        '<button type="button" class="btn btn-sec" data-acao="remem" data-nivel="parcial"' + dis + '>Em parte</button>' +
        '<button type="button" class="btn btn-sec" data-acao="remem" data-nivel="fraco"' + dis + '>Não lembrei</button>';
    } else {
      var pl = placar(item.alvo);
      var vazio = pl.a + pl.e === 0;
      acao = '<button type="button" class="cont acerto" data-acao="acerto" title="Acertei (A)"' + dis + '>✓ Acertei <b>' + pl.a + '</b></button>' +
        '<button type="button" class="cont erro" data-acao="erro" title="Errei (E)"' + dis + '>✗ Errei <b>' + pl.e + '</b></button>' +
        '<button type="button" class="volta" data-acao="voltar" aria-label="Desfazer o último toque" title="Desfazer o último toque (Backspace)"' + (ocupado || vazio ? ' disabled' : '') + '>' +
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg></button>' +
        '<button type="button" class="btn btn-pri" data-acao="salvar" title="Salvar (Enter)"' + (ocupado || vazio ? ' disabled' : '') + '>' + (ocupado ? '…' : 'Salvar') + '</button>';
    }

    var linhaMsg = '';
    if (erros[item.alvo]) linhaMsg = '<div class="msg erro">' + esc(erros[item.alvo]) + '</div>';
    else if (msg) linhaMsg = '<div class="msg bom">' + esc(msg) + '</div>';

    raiz.innerHTML =
      '<div class="cartao' + (item.__done ? ' feito' : '') + '" data-alvo="' + esc(item.alvo) + '">' +
        '<div class="topo">' +
          '<button type="button" class="seta" data-acao="ant" aria-label="Tema anterior" title="Anterior (←)"' + (idx === 0 ? ' disabled' : '') + '>' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>' +
          '<div class="tema" style="--area:' + corArea(p.area) + '"><span class="cor"></span><div class="txt">' +
            '<strong title="' + esc(nome) + '">' + esc(nome) + '</strong><small>' + detalhe + '</small></div></div>' +
          '<button type="button" class="seta" data-acao="prox" aria-label="Próximo tema" title="Próximo (→)"' + (idx === lista.length - 1 ? ' disabled' : '') + '>' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg></button>' +
        '</div>' +
        '<div class="acao">' + acao + '</div>' +
        linhaMsg +
      '</div>' +
      '<div class="pe"><span>' + (idx + 1) + '/' + lista.length + '</span>' +
        '<div class="barra"><i style="width:' + Math.round(100 * feitos / lista.length) + '%"></i></div>' +
        '<span>' + feitos + ' feito' + (feitos === 1 ? '' : 's') + '</span></div>';

    // Mantém o foco do teclado na janelinha (A/E/Enter/setas) depois de redesenhar.
    if (focar && d.activeElement === d.body) { try { win.focus(); } catch (e) {} }
  }

  // ---------- ações ----------
  function lancar(item, dados) {
    if (typeof registrarRevisaoRapida !== 'function') return;
    var alvo = item.alvo;
    delete erros[alvo];
    msg = null;
    salvando[alvo] = true;
    render();
    registrarRevisaoRapida(item, dados, function (ok, texto) {
      delete salvando[alvo];
      if (ok) {
        delete placares[alvo];
        guardarPlacares();
        msg = '✓ ' + (partes(item).subarea || alvo) + (texto ? ' · ' + texto : '');
        if (atual === alvo) atual = proximoPendente(alvo);
        render(true);
      } else {
        erros[alvo] = texto || 'Não foi possível salvar.';
        render(true);
      }
    });
  }

  function salvar(alvo) {
    var item = acharItem(alvo);
    if (!item || salvando[alvo] || item.__done || ehRemem(item)) return;
    var p = placar(alvo);
    var total = p.a + p.e;
    if (total <= 0) {
      erros[alvo] = 'Marque pelo menos uma questão.';
      render();
      return;
    }
    lancar(item, { total: total, acertos: p.a, tempoSeg: tempoMedido(p) });
  }

  function desfazer(alvo) {
    var item = acharItem(alvo);
    if (!item || salvando[alvo] || typeof desfazerRevisao !== 'function') return;
    salvando[alvo] = true;
    msg = null;
    render();
    desfazerRevisao(item, function (ok, texto) {
      delete salvando[alvo];
      if (!ok) erros[alvo] = 'Não deu para desfazer: ' + (texto || 'erro');
      render(true);
    });
  }

  function aoClicar(ev) {
    var btn = ev.target.closest && ev.target.closest('[data-acao]');
    if (!btn || btn.disabled) return;
    var acao = btn.getAttribute('data-acao');
    if (acao === 'ant') return irPara(-1);
    if (acao === 'prox') return irPara(1);
    var c = btn.closest('.cartao');
    var alvo = c && c.getAttribute('data-alvo');
    if (!alvo) return;
    if (acao === 'salvar') salvar(alvo);
    else if (acao === 'acerto') marcar(alvo, 'a');
    else if (acao === 'erro') marcar(alvo, 'e');
    else if (acao === 'voltar') voltarToque(alvo);
    else if (acao === 'desfazer') desfazer(alvo);
    else if (acao === 'remem') {
      var item = acharItem(alvo);
      if (item) lancar(item, { nivel: btn.getAttribute('data-nivel') });
    }
  }

  function aoTeclar(ev) {
    if (ev.ctrlKey || ev.metaKey) return;
    var k = ev.key;
    if (k === 'ArrowRight' || k === 'ArrowLeft') {
      ev.preventDefault();
      irPara(k === 'ArrowRight' ? 1 : -1);
      return;
    }
    var item = atual && acharItem(atual);
    if (!item || item.__done || ehRemem(item) || salvando[atual]) return;
    var t = k.toLowerCase();
    if (t === 'a' || t === 'c' || k === '1') { ev.preventDefault(); marcar(atual, 'a'); }
    else if (t === 'e' || t === 'x' || k === '2') { ev.preventDefault(); marcar(atual, 'e'); }
    else if (k === 'Backspace' || t === 'z') { ev.preventDefault(); voltarToque(atual); }
    else if (k === 'Enter') { ev.preventDefault(); salvar(atual); }
  }

  // ---------- abrir / fechar ----------
  function pintarBotao() {
    var b = document.getElementById('btnJanelinha');
    if (!b) return;
    b.classList.toggle('is-hidden', !disponivel);
    var lbl = b.querySelector('.lbl');
    var estaAberta = !!(win && !win.closed);
    if (lbl) lbl.textContent = estaAberta ? 'Fechar janelinha' : 'Abrir no canto';
    b.setAttribute('aria-pressed', estaAberta ? 'true' : 'false');
  }

  function aoFechar() {
    win = null;
    if (observador) { observador.disconnect(); observador = null; }
    pintarBotao();
  }

  async function abrir() {
    if (win && !win.closed) { try { win.focus(); } catch (e) {} return; }
    var w = null;
    try {
      if (temPip) {
        w = await window.documentPictureInPicture.requestWindow({ width: 320, height: 132 });
      } else {
        w = window.open('', 'sina-janelinha', 'popup=yes,width=330,height=170');
        if (w) {
          w.document.open();
          w.document.write('<!DOCTYPE html><html><head></head><body></body></html>');
          w.document.close();
        }
      }
    } catch (e) {
      console.warn('Janelinha:', e);
      w = null;
    }
    if (!w) {
      try { toast('Não foi possível abrir a janelinha. Confira se o navegador bloqueou pop-ups.', 'warning'); } catch (e) {}
      return;
    }
    win = w;
    montar(w);
    w.addEventListener('pagehide', aoFechar);
    if (window.MutationObserver) {
      observador = new MutationObserver(sincronizarTema);
      observador.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    }
    pintarBotao();
    render(true);
  }

  function fechar() {
    if (win && !win.closed) win.close();
    aoFechar();
  }

  // Popup comum (sem PiP) não fecha sozinho quando a Sina sai da tela.
  window.addEventListener('pagehide', function () {
    if (!temPip && win && !win.closed) win.close();
  });

  window.SinaJanelinha = {
    get disponivel() { return disponivel; },
    get aberta() { return !!(win && !win.closed); },
    abrir: abrir,
    fechar: fechar,
    alternar: function () { if (win && !win.closed) fechar(); else abrir(); },
    atualizar: function (novaFila) {
      fila = Array.isArray(novaFila) ? novaFila.slice() : [];
      if (win && !win.closed) { sincronizarTema(); render(); }
    },
    pintarBotao: pintarBotao
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pintarBotao);
  else pintarBotao();
})();
