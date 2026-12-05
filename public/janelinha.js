/* Janelinha da sessão de hoje.
 *
 * Abre uma mini janela que fica por cima das outras abas e programas
 * (Document Picture-in-Picture, Chrome/Edge no computador) com a fila de hoje:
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
  var aberto = null;       // alvo com o formulário de acertos aberto
  var salvando = {};       // alvo -> true enquanto grava
  var erros = {};          // alvo -> mensagem
  var avisoTimer = null;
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
    'html,body{margin:0;height:100%}',
    'body{font-family:"Plus Jakarta Sans",system-ui,-apple-system,"Segoe UI",sans-serif;font-weight:500;',
    '  background:var(--paper);color:var(--ink);font-size:14px;line-height:1.4;display:flex;flex-direction:column;',
    '  -webkit-font-smoothing:antialiased}',
    'button,input{font:inherit;color:inherit}',
    '.topo{display:flex;align-items:center;gap:10px;padding:12px 14px 10px;background:var(--surface);border-bottom:1px solid var(--line)}',
    '.marca{flex:0 0 auto;width:30px;height:30px;border-radius:9px;background:var(--accent-gradient);color:#fff;',
    '  display:flex;align-items:center;justify-content:center;font-weight:800;font-size:17px;letter-spacing:-.03em}',
    '.marca i{display:inline-block;width:5px;height:5px;border-radius:50%;background:#fff;margin:9px 0 0 1px}',
    '.topo-txt{min-width:0;flex:1}',
    '.topo-txt strong{display:block;font-weight:800;font-size:15px;letter-spacing:-.02em}',
    '.topo-txt span{display:block;font-size:12px;color:var(--ink-soft)}',
    '.barra{height:4px;background:var(--line);}',
    '.barra i{display:block;height:100%;width:0;background:var(--accent-gradient);transition:width .4s ease}',
    '.lista{list-style:none;margin:0;padding:8px;overflow:auto;flex:1;display:flex;flex-direction:column;gap:6px}',
    '.item{flex:0 0 auto;background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden;',
    '  border-left:4px solid var(--area,var(--area-outras))}',
    '.item.aberto{border-color:var(--accent);border-left-color:var(--area,var(--area-outras));box-shadow:0 4px 14px rgba(79,70,229,.14)}',
    '.linha{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;padding:9px 10px 9px 11px;cursor:pointer}',
    '.linha:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;border-radius:10px}',
    '.nome{flex:1;min-width:0}',
    '.nome strong{display:block;font-weight:700;font-size:13.5px;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.nome small{display:block;font-size:11.5px;color:var(--ink-faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.num{flex:0 0 auto;text-align:right;line-height:1.05}',
    '.num b{display:block;font-weight:800;font-size:19px;letter-spacing:-.02em;font-variant-numeric:tabular-nums}',
    '.num small{font-size:10.5px;color:var(--ink-faint)}',
    '.num.remem b{font-size:15px}',
    '.item.feito{background:var(--surface-alt);opacity:.78}',
    '.item.feito .nome strong{text-decoration:line-through;text-decoration-color:var(--ink-faint)}',
    '.check{flex:0 0 auto;width:22px;height:22px;border-radius:50%;background:var(--success);color:#fff;',
    '  display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800}',
    '.item.congelado{opacity:.55}',
    '.item.congelado .linha{cursor:default}',
    '.form{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:0 10px 10px 11px}',
    '.form label{font-size:12px;font-weight:700;color:var(--ink-soft)}',
    '.form input{width:56px;padding:7px 8px;border:1px solid var(--line-strong);border-radius:9px;background:var(--surface);',
    '  font-weight:700;font-size:15px;text-align:center;font-variant-numeric:tabular-nums}',
    '.form input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}',
    '.form .de{font-size:12px;color:var(--ink-faint)}',
    '.btn{border:0;border-radius:10px;padding:8px 12px;font-weight:800;font-size:13px;cursor:pointer}',
    '.btn:disabled{opacity:.6;cursor:wait}',
    '.btn-pri{background:var(--accent-gradient);color:#fff;margin-left:auto;box-shadow:0 6px 16px rgba(79,70,229,.25)}',
    '.btn-sec{background:var(--surface);border:1px solid var(--line-strong);color:var(--ink)}',
    '.btn-sec:hover{border-color:var(--accent);color:var(--accent-strong)}',
    '.btn-link{background:none;border:0;padding:4px 6px;font-size:11.5px;font-weight:700;color:var(--ink-faint);cursor:pointer}',
    '.btn-link:hover{color:var(--accent)}',
    '.remem-btns{display:flex;gap:6px;width:100%}',
    '.remem-btns .btn{flex:1;padding:8px 4px;font-size:12px}',
    '.erro{width:100%;font-size:11.5px;font-weight:700;color:var(--danger)}',
    '.vazio{margin:auto;padding:24px 20px;text-align:center;color:var(--ink-soft);font-size:13px}',
    '.vazio strong{display:block;color:var(--ink);font-size:15px;margin-bottom:4px}',
    '.aviso{margin:0 8px 8px;padding:8px 10px;border-radius:10px;background:var(--success-soft);color:var(--success);',
    '  font-size:12px;font-weight:700;display:none}',
    '.aviso.on{display:block}',
    '.aviso.ruim{background:var(--danger-soft);color:var(--danger)}',
    '.rodape{padding:6px 12px 9px;font-size:11px;color:var(--ink-faint);text-align:center}'
  ].join('\n');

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
    d.body.innerHTML =
      '<header class="topo"><span class="marca">S<i></i></span>' +
      '<div class="topo-txt"><strong>Sessão de hoje</strong><span id="resumo">—</span></div></header>' +
      '<div class="barra"><i id="barra"></i></div>' +
      '<ul class="lista" id="lista"></ul>' +
      '<div class="aviso" id="aviso" role="status"></div>' +
      '<div class="rodape">Fica por cima das outras abas. Fechar não apaga nada.</div>';
    d.body.addEventListener('click', aoClicar);
    d.body.addEventListener('keydown', aoTeclar);
    sincronizarTema();
  }

  // ---------- desenhar ----------
  function render() {
    if (!win || win.closed) return;
    var d = win.document;
    var lista = d.getElementById('lista');
    if (!lista) return;

    // Guarda o que estava sendo digitado (a fila pode mudar enquanto a pessoa digita).
    var rascunho = null;
    var focado = d.activeElement && d.activeElement.getAttribute && d.activeElement.getAttribute('data-campo');
    var formAtual = lista.querySelector('.item.aberto');
    if (formAtual) {
      var a = formAtual.querySelector('[data-campo="acertos"]');
      var t = formAtual.querySelector('[data-campo="total"]');
      rascunho = { alvo: formAtual.getAttribute('data-alvo'), acertos: a ? a.value : '', total: t ? t.value : '' };
    }

    var itens = fila.filter(Boolean);
    var ativos = itens.filter(function (i) { return !i.hidden; });
    var feitos = ativos.filter(function (i) { return i.__done; }).length;
    var qRestantes = ativos.reduce(function (s, i) {
      var q = questoes(i);
      return s + (!i.__done && !ehRemem(i) && isFinite(q) ? q : 0);
    }, 0);

    var resumo = d.getElementById('resumo');
    if (resumo) {
      if (!ativos.length) resumo.textContent = 'sem fila gerada';
      else if (feitos === ativos.length) resumo.textContent = 'Tudo revisado por hoje! 🎉';
      else resumo.textContent = feitos + ' de ' + ativos.length + ' temas · ' + qRestantes + ' ' +
        (qRestantes === 1 ? 'questão' : 'questões') + ' a fazer';
    }
    var barra = d.getElementById('barra');
    if (barra) barra.style.width = (ativos.length ? Math.round(100 * feitos / ativos.length) : 0) + '%';

    if (aberto) {
      var it = acharItem(aberto);
      if (!it || it.__done || it.hidden) aberto = null;
    }

    if (!itens.length) {
      lista.innerHTML = '<li class="vazio"><strong>Nada na fila ainda</strong>' +
        'Clique em "Gerar lista" na Sina e os temas aparecem aqui.</li>';
      return;
    }

    lista.innerHTML = itens.map(function (item) {
      var p = partes(item);
      var nome = p.subarea || item.alvo || '—';
      var remem = ehRemem(item);
      var q = questoes(item);
      var cls = ['item'];
      if (item.__done) cls.push('feito');
      if (item.hidden) cls.push('congelado');
      var estaAberto = aberto === item.alvo;
      if (estaAberto) cls.push('aberto');
      var ocupado = !!salvando[item.alvo];

      var direita;
      if (item.__done) {
        direita = '<button type="button" class="btn-link" data-acao="desfazer"' + (ocupado ? ' disabled' : '') + '>' +
          (ocupado ? 'Desfazendo…' : 'Desfazer') + '</button><span class="check" aria-label="feito">✓</span>';
      } else if (remem) {
        direita = '<span class="num remem"><b>📝</b><small>rememoração</small></span>';
      } else {
        direita = '<span class="num"><b>' + (isFinite(q) ? q : '—') + '</b><small>' +
          (q === 1 ? 'questão' : 'questões') + '</small></span>';
      }

      var sub = p.area || '';
      if (item.hidden) sub = (sub ? sub + ' · ' : '') + 'congelado';

      var html = '<li class="' + cls.join(' ') + '" data-alvo="' + esc(item.alvo) + '" style="--area:' + corArea(p.area) + '">';
      if (item.__done || item.hidden) {
        html += '<div class="linha" style="cursor:default">';
      } else {
        html += '<button type="button" class="linha" data-acao="abrir" aria-expanded="' + estaAberto + '"' +
          ' title="Lançar os acertos deste tema">';
      }
      html += '<span class="nome"><strong>' + esc(nome) + '</strong><small>' + esc(sub) + '</small></span>' + direita;
      html += (item.__done || item.hidden) ? '</div>' : '</button>';

      if (estaAberto && remem) {
        html += '<div class="form"><label style="width:100%">Como foi a rememoração?</label>' +
          '<div class="remem-btns">' +
          '<button type="button" class="btn btn-sec" data-acao="remem" data-nivel="bem"' + (ocupado ? ' disabled' : '') + '>Lembrei bem</button>' +
          '<button type="button" class="btn btn-sec" data-acao="remem" data-nivel="parcial"' + (ocupado ? ' disabled' : '') + '>Lembrei parte</button>' +
          '<button type="button" class="btn btn-sec" data-acao="remem" data-nivel="fraco"' + (ocupado ? ' disabled' : '') + '>Não lembrei</button>' +
          '</div>' + (erros[item.alvo] ? '<span class="erro">' + esc(erros[item.alvo]) + '</span>' : '') + '</div>';
      } else if (estaAberto) {
        html += '<div class="form">' +
          '<label for="jAcertos">Acertos</label>' +
          '<input id="jAcertos" data-campo="acertos" type="number" inputmode="numeric" min="0" step="1" placeholder="0"' + (ocupado ? ' disabled' : '') + '>' +
          '<span class="de">de</span>' +
          '<input data-campo="total" type="number" inputmode="numeric" min="1" step="1" aria-label="Questões feitas" value="' +
          (isFinite(q) && q > 0 ? q : '') + '"' + (ocupado ? ' disabled' : '') + '>' +
          '<button type="button" class="btn btn-pri" data-acao="salvar"' + (ocupado ? ' disabled' : '') + '>' +
          (ocupado ? 'Salvando…' : 'Salvar') + '</button>' +
          (erros[item.alvo] ? '<span class="erro">' + esc(erros[item.alvo]) + '</span>' : '') +
          '</div>';
      }
      return html + '</li>';
    }).join('');

    if (rascunho && aberto === rascunho.alvo) {
      var li = itemLi(aberto);
      if (li) {
        var ia = li.querySelector('[data-campo="acertos"]');
        var itot = li.querySelector('[data-campo="total"]');
        if (ia) ia.value = rascunho.acertos;
        if (itot) itot.value = rascunho.total;
      }
    }
    if (focado && aberto) {
      var liF = itemLi(aberto);
      var campo = liF && liF.querySelector('[data-campo="' + focado + '"]');
      if (campo && !campo.disabled) campo.focus();
    }
  }

  function itemLi(alvo) {
    if (!win || win.closed) return null;
    var lis = win.document.querySelectorAll('.item');
    for (var i = 0; i < lis.length; i++) if (lis[i].getAttribute('data-alvo') === alvo) return lis[i];
    return null;
  }

  function avisar(texto, ruim) {
    if (!win || win.closed) return;
    var el = win.document.getElementById('aviso');
    if (!el) return;
    el.textContent = texto;
    el.className = 'aviso on' + (ruim ? ' ruim' : '');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(function () { el.className = 'aviso'; }, 4000);
  }

  // ---------- ações ----------
  function abrirForm(alvo) {
    aberto = aberto === alvo ? null : alvo;
    delete erros[alvo];
    render();
    var li = aberto && itemLi(aberto);
    var campo = li && (li.querySelector('[data-campo="acertos"]') || li.querySelector('[data-acao="remem"]'));
    if (campo) campo.focus();
  }

  function lancar(item, dados) {
    if (typeof registrarRevisaoRapida !== 'function') return;
    var alvo = item.alvo;
    delete erros[alvo];
    salvando[alvo] = true;
    render();
    registrarRevisaoRapida(item, dados, function (ok, msg) {
      delete salvando[alvo];
      var nome = partes(item).subarea || alvo;
      if (ok) {
        if (aberto === alvo) aberto = null;
        avisar('✓ ' + nome + (msg ? ' · ' + msg : ' registrado'));
      } else {
        erros[alvo] = msg || 'Não foi possível salvar.';
      }
      render();
      if (!ok) {
        var li = itemLi(alvo);
        var campo = li && li.querySelector('[data-campo="acertos"]');
        if (campo) campo.focus();
      }
    });
  }

  function salvar(alvo) {
    var item = acharItem(alvo);
    var li = itemLi(alvo);
    if (!item || !li || salvando[alvo]) return;
    var a = li.querySelector('[data-campo="acertos"]');
    var t = li.querySelector('[data-campo="total"]');
    var acertos = parseInt(a && a.value, 10);
    var total = parseInt(t && t.value, 10);
    var msg = '';
    if (!isFinite(total) || total <= 0) msg = 'Informe quantas questões você fez.';
    else if (!isFinite(acertos) || acertos < 0) msg = 'Informe quantas você acertou.';
    else if (acertos > total) msg = 'Os acertos passam do total de questões.';
    if (msg) {
      erros[alvo] = msg;
      render();
      var campo = itemLi(alvo).querySelector('[data-campo="' + (/total|questões você fez/.test(msg) ? 'total' : 'acertos') + '"]');
      if (campo) campo.focus();
      return;
    }
    lancar(item, { total: total, acertos: acertos });
  }

  function desfazer(alvo) {
    var item = acharItem(alvo);
    if (!item || salvando[alvo] || typeof desfazerRevisao !== 'function') return;
    salvando[alvo] = true;
    render();
    desfazerRevisao(item, function (ok, msg) {
      delete salvando[alvo];
      if (!ok) avisar('Não deu para desfazer: ' + (msg || 'erro'), true);
      render();
    });
  }

  function alvoDo(el) {
    var li = el && el.closest && el.closest('.item');
    return li ? li.getAttribute('data-alvo') : null;
  }

  function aoClicar(ev) {
    var btn = ev.target.closest && ev.target.closest('[data-acao]');
    if (!btn || btn.disabled) return;
    var alvo = alvoDo(btn);
    if (!alvo) return;
    var acao = btn.getAttribute('data-acao');
    if (acao === 'abrir') abrirForm(alvo);
    else if (acao === 'salvar') salvar(alvo);
    else if (acao === 'desfazer') desfazer(alvo);
    else if (acao === 'remem') {
      var item = acharItem(alvo);
      if (item) lancar(item, { nivel: btn.getAttribute('data-nivel') });
    }
  }

  function aoTeclar(ev) {
    var campo = ev.target.getAttribute && ev.target.getAttribute('data-campo');
    if (ev.key === 'Enter' && campo) {
      ev.preventDefault();
      salvar(alvoDo(ev.target));
    } else if (ev.key === 'Escape' && aberto) {
      var alvo = aberto;
      aberto = null;
      render();
      var li = itemLi(alvo);
      var linha = li && li.querySelector('.linha');
      if (linha && linha.focus) linha.focus();
    }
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
    aberto = null;
    if (observador) { observador.disconnect(); observador = null; }
    pintarBotao();
  }

  async function abrir() {
    if (win && !win.closed) { try { win.focus(); } catch (e) {} return; }
    var w = null;
    try {
      if (temPip) {
        w = await window.documentPictureInPicture.requestWindow({ width: 340, height: 520 });
      } else {
        w = window.open('', 'sina-janelinha', 'popup=yes,width=360,height=580');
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
    render();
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
