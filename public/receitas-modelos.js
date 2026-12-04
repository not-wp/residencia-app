// =============================================================================
// "Meus modelos": cada pessoa cria os próprios modelos de receita, que entram na
// lista junto com os da planilha. O PDF desses modelos é montado pela Sina.
// Usa google.script.run (ponte) e funções do app: mostrarModal, esconderModal,
// toast, escapeHtml e carregarReceitas.
// =============================================================================
(function () {
  'use strict';

  const CAMPOS = [
    ['NOME', 'nome do paciente'], ['DATA', 'data de hoje'], ['CPF', 'CPF'], ['END', 'endereço'], ['SEXO', 'sexo']
  ];

  const html = `
  <div id="mmBackdrop" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="mmTitulo">
    <div class="modal mm-modal">
      <button type="button" class="close-x" title="Fechar" aria-label="Fechar" id="mmFechar">×</button>

      <div id="mmLista">
        <h3 id="mmTitulo">Meus modelos</h3>
        <div class="muted">Modelos que só você vê. Eles aparecem na lista de receitas com o selo <span class="req-badge meu">MEU</span>.</div>
        <div class="mm-itens" id="mmItens"><div class="list-empty">Carregando…</div></div>
        <div class="actions">
          <button type="button" class="btn-inline btn-primary" id="mmNovo">+ Novo modelo</button>
        </div>
        <div class="sep"></div>
        <h3 style="font-size:15px">Cabeçalho dos seus modelos</h3>
        <div class="muted">Vai no topo de cada PDF e embaixo da linha de assinatura.</div>
        <div class="field">
          <label for="mmCabTitulo">Nome e registro</label>
          <input id="mmCabTitulo" class="input" maxlength="200" placeholder="Ex.: Dr. Fulano de Tal · CRM-PR 00000">
        </div>
        <div class="field">
          <label for="mmCabLinhas">Linhas abaixo <span class="opt">(serviço, endereço, telefone)</span></label>
          <textarea id="mmCabLinhas" class="input" rows="3" maxlength="1000" placeholder="Ex.: Cirurgia Geral · Hospital Universitário Cajuru&#10;Av. São José, 300 · Curitiba/PR"></textarea>
        </div>
        <div class="actions">
          <button type="button" class="btn-inline btn-ghost" id="mmCabSalvar">Salvar cabeçalho</button>
        </div>
      </div>

      <div id="mmEditor" style="display:none">
        <h3 id="mmEdTitulo">Novo modelo</h3>
        <div class="aviso-resp aviso-modal" role="note"><strong>O conteúdo é seu.</strong> A Sina só preenche os campos. Medicamentos, doses e posologias do modelo são de responsabilidade de quem o escreve, e todo documento deve ser conferido e assinado.</div>
        <div class="field">
          <label for="mmNome">Nome na lista</label>
          <input id="mmNome" class="input" maxlength="120" placeholder="Ex.: Amoxicilina 500 mg · 7 dias">
        </div>
        <div class="field">
          <div class="lbl-row">
            <label for="mmTexto">Texto da receita</label>
            <span class="tiny">Linha entre <b>**</b> sai em negrito</span>
          </div>
          <div class="mm-campos" id="mmCampos"></div>
          <textarea id="mmTexto" class="input mm-texto" rows="10" placeholder="Ex.:&#10;**Uso oral**&#10;1. Amoxicilina 500 mg ---------- 21 cápsulas&#10;   Tomar 1 cápsula de 8/8 horas por 7 dias."></textarea>
        </div>
        <div class="field">
          <label>O modelo exige</label>
          <div class="mm-checks">
            <label class="ni"><input type="checkbox" id="mmCpf"> CPF do paciente</label>
            <label class="ni"><input type="checkbox" id="mmEnd"> Endereço do paciente</label>
          </div>
          <div class="tiny">Marque para receitas controladas. Nesse caso o sexo também é pedido, e o nome sai como "Nome (Feminino)".</div>
        </div>
        <div class="field">
          <label>Tamanho da folha</label>
          <div class="seg" role="radiogroup" aria-label="Tamanho da folha">
            <label class="seg-opt"><input type="radio" name="mmTam" value="A4" checked><span>A4</span></label>
            <label class="seg-opt"><input type="radio" name="mmTam" value="A5"><span>A5 (meia folha)</span></label>
          </div>
        </div>
        <div class="err" id="mmErro"></div>
        <div class="actions">
          <button type="button" class="btn-inline btn-primary" id="mmSalvar">Salvar modelo</button>
          <button type="button" class="btn-inline btn-ghost" id="mmPrevia">Ver PDF de exemplo</button>
          <button type="button" class="btn-inline btn-ghost" id="mmVoltar">Voltar</button>
        </div>
      </div>
    </div>
  </div>`;

  const css = `
  .mm-modal{max-width:640px}
  .mm-itens{margin-top:12px;border:1px solid var(--stroke);border-radius:14px;overflow:hidden}
  .mm-item{display:flex;align-items:center;gap:10px;padding:10px 12px;border-bottom:1px solid var(--stroke)}
  .mm-item:last-child{border-bottom:0}
  .mm-item .mm-nome{flex:1;min-width:0;font-weight:700;overflow-wrap:anywhere}
  .mm-item button{appearance:none;border:0;background:none;cursor:pointer;font:inherit;font-size:13px;font-weight:700;color:var(--brand);padding:4px 6px}
  body.dark .mm-item button{color:var(--brand-ink)}
  .mm-item button.mm-apagar{color:var(--danger)}
  .mm-campos{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
  .mm-campos button{appearance:none;cursor:pointer;font:inherit;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;
    border:1px solid var(--chip-stroke);background:var(--chip);color:var(--brand-ink)}
  .mm-texto{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;line-height:1.5;min-height:200px}
  .mm-checks{display:flex;gap:18px;flex-wrap:wrap;margin-bottom:4px}
  .mm-checks .ni{font-size:14px;color:var(--ink)}
  `;

  function $(id) { return document.getElementById(id); }
  function chamar(fn, arg) {
    return new Promise((ok, falha) => {
      google.script.run.withSuccessHandler(ok).withFailureHandler(falha)[fn](arg);
    });
  }
  function msgErro(e) { return String(e && e.message ? e.message : e); }

  let modelos = [];
  let editando = null; // id do modelo em edição (null = novo)
  let pdfPrevia = '';

  function montar() {
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    document.body.appendChild(t.content.firstChild);

    $('mmCampos').innerHTML = CAMPOS.map(([k, d]) =>
      `<button type="button" data-campo="${k}" title="Inserir ${d}">&lt;&lt;${k}&gt;&gt;</button>`).join('');
    $('mmCampos').addEventListener('click', ev => {
      const b = ev.target.closest('[data-campo]');
      if (!b) return;
      const ta = $('mmTexto');
      const txt = '<<' + b.getAttribute('data-campo') + '>>';
      const ini = ta.selectionStart, fim = ta.selectionEnd;
      ta.value = ta.value.slice(0, ini) + txt + ta.value.slice(fim);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = ini + txt.length;
    });

    $('btnMeusModelos').addEventListener('click', abrir);
    $('mmFechar').addEventListener('click', fechar);
    $('mmBackdrop').addEventListener('click', ev => { if (ev.target === $('mmBackdrop')) fechar(); });
    $('mmNovo').addEventListener('click', () => editar(null));
    $('mmVoltar').addEventListener('click', mostrarLista);
    $('mmSalvar').addEventListener('click', salvar);
    $('mmPrevia').addEventListener('click', verPrevia);
    $('mmCabSalvar').addEventListener('click', salvarCabecalho);
    ['mmNome', 'mmTexto'].forEach(id => $(id).addEventListener('input', () => { $('mmErro').textContent = ''; }));
    $('mmItens').addEventListener('click', ev => {
      const ed = ev.target.closest('[data-editar]');
      const ap = ev.target.closest('[data-apagar]');
      if (ed) editar(ed.getAttribute('data-editar'));
      if (ap) apagar(ap.getAttribute('data-apagar'));
    });
  }

  function abrir() {
    mostrarLista();
    mostrarModal($('mmBackdrop'));
    carregar();
  }
  function fechar() { esconderModal($('mmBackdrop')); }

  function mostrarLista() {
    $('mmEditor').style.display = 'none';
    $('mmLista').style.display = '';
  }

  async function carregar() {
    $('mmItens').innerHTML = '<div class="list-empty">Carregando…</div>';
    try {
      const r = await chamar('listarMeusModelos');
      modelos = r.modelos || [];
      $('mmCabTitulo').value = (r.cabecalho && r.cabecalho.titulo) || '';
      $('mmCabLinhas').value = (r.cabecalho && r.cabecalho.linhas) || '';
      desenharLista();
    } catch (e) {
      $('mmItens').innerHTML = '<div class="list-empty">⚠️ ' + escapeHtml(msgErro(e)) + '</div>';
    }
  }

  function desenharLista() {
    $('mmItens').innerHTML = modelos.length
      ? modelos.map(m => `
        <div class="mm-item">
          <span class="mm-nome">${escapeHtml(m.nome)}${m.exigeCPF ? '<span class="req-badge">CPF</span>' : ''}${m.exigeEnd ? '<span class="req-badge end">END</span>' : ''}</span>
          <button type="button" data-editar="${escapeHtml(m.id)}">Editar</button>
          <button type="button" class="mm-apagar" data-apagar="${escapeHtml(m.id)}">Apagar</button>
        </div>`).join('')
      : '<div class="list-empty">Você ainda não criou nenhum modelo.</div>';
  }

  function editar(id) {
    const m = modelos.find(x => x.id === id) || null;
    editando = m ? m.id : null;
    $('mmEdTitulo').textContent = m ? 'Editar modelo' : 'Novo modelo';
    $('mmNome').value = m ? m.nome : '';
    $('mmTexto').value = m ? m.texto : '';
    $('mmCpf').checked = !!(m && m.exigeCPF);
    $('mmEnd').checked = !!(m && m.exigeEnd);
    document.querySelectorAll('input[name="mmTam"]').forEach(r => { r.checked = r.value === ((m && m.tamanho) || 'A4'); });
    $('mmErro').textContent = '';
    $('mmLista').style.display = 'none';
    $('mmEditor').style.display = '';
    setTimeout(() => $('mmNome').focus(), 50);
  }

  function rascunho() {
    const tam = document.querySelector('input[name="mmTam"]:checked');
    return {
      id: editando,
      nome: $('mmNome').value,
      texto: $('mmTexto').value,
      exigeCPF: $('mmCpf').checked,
      exigeEnd: $('mmEnd').checked,
      tamanho: tam ? tam.value : 'A4'
    };
  }

  async function comBotao(btn, rotulo, fn) {
    const antes = btn.textContent;
    btn.disabled = true; btn.textContent = rotulo;
    try { await fn(); } finally { btn.disabled = false; btn.textContent = antes; }
  }

  function salvar() {
    const r = rascunho();
    if (!r.nome.trim()) { $('mmErro').textContent = 'Dê um nome ao modelo.'; $('mmNome').focus(); return; }
    if (!r.texto.trim()) { $('mmErro').textContent = 'Escreva o texto do modelo.'; $('mmTexto').focus(); return; }
    return comBotao($('mmSalvar'), 'Salvando…', async () => {
      try {
        $('mmErro').textContent = '';
        await chamar('salvarModelo', r);
        toast('Modelo salvo');
        await carregar();
        mostrarLista();
        if (window.carregarReceitas) window.carregarReceitas();
      } catch (e) {
        $('mmErro').textContent = msgErro(e);
      }
    });
  }

  function verPrevia() {
    const r = rascunho();
    r.cabecalho = { titulo: $('mmCabTitulo').value, linhas: $('mmCabLinhas').value };
    // abre a aba já, antes da resposta, para o navegador não bloquear o pop-up
    const aba = window.open('', '_blank');
    return comBotao($('mmPrevia'), 'Gerando…', async () => {
      try {
        $('mmErro').textContent = '';
        const res = await chamar('previaModelo', r);
        if (pdfPrevia) URL.revokeObjectURL(pdfPrevia);
        pdfPrevia = res.pdfUrl;
        if (aba) aba.location.href = pdfPrevia; else window.open(pdfPrevia, '_blank');
      } catch (e) {
        if (aba) aba.close();
        $('mmErro').textContent = msgErro(e);
      }
    });
  }

  async function apagar(id) {
    const m = modelos.find(x => x.id === id);
    if (!m || !window.confirm('Apagar o modelo "' + m.nome + '"?')) return;
    try {
      await chamar('apagarModelo', id);
      toast('Modelo apagado');
      await carregar();
      if (window.carregarReceitas) window.carregarReceitas();
    } catch (e) {
      toast(msgErro(e));
    }
  }

  function salvarCabecalho() {
    return comBotao($('mmCabSalvar'), 'Salvando…', async () => {
      try {
        await chamar('salvarCabecalho', { titulo: $('mmCabTitulo').value, linhas: $('mmCabLinhas').value });
        toast('Cabeçalho salvo');
      } catch (e) {
        toast(msgErro(e));
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar);
  else montar();
})();
