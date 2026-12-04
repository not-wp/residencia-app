// =============================================================================
// "Meus modelos": cada pessoa cria os próprios modelos de receita, que entram na
// lista junto com os da planilha. O PDF desses modelos é montado pela Sina.
// Usa google.script.run (ponte) e funções do app: mostrarModal, esconderModal,
// toast, escapeHtml e carregarReceitas.
// =============================================================================
(function () {
  'use strict';


  const html = `
  <div id="mmBackdrop" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="mmTitulo">
    <div class="modal mm-modal">
      <button type="button" class="close-x" title="Fechar" aria-label="Fechar" id="mmFechar">×</button>

      <div id="mmLista">
        <h3 id="mmTitulo">Meus modelos</h3>
        <div class="muted">Os seus modelos (selo <span class="req-badge meu">MEU</span>, só você vê) e os das pastas de especialidade, compartilhados com todos da pasta (selo verde com o nome da pasta).</div>
        <div class="mm-import" id="mmImport">
          <div><strong>Trazer da planilha do Google</strong><div class="tiny">Copia o texto de todas as receitas e documentos da planilha para cá. Depois disso tudo sai direto pela Sina, sem esperar o Google. Pode repetir: atualiza o que já existe.</div></div>
          <button type="button" class="btn-inline btn-primary" id="mmImportar">Importar tudo</button>
          <div class="tiny" id="mmImportMsg"></div>
          <div class="mm-avisos" id="mmAvisos"></div>
          <label class="ni mm-so"><input type="checkbox" id="mmSoMeus"> Usar só os meus modelos (não consultar a planilha)</label>
        </div>
        <h3 style="font-size:15px;margin-top:14px">Receitas</h3>
        <div id="mmItens"><div class="list-empty">Carregando…</div></div>
        <div class="actions">
          <button type="button" class="btn-inline btn-primary" id="mmNovo">+ Nova receita</button>
        </div>
        <h3 style="font-size:15px;margin-top:14px">Documentos</h3>
        <div class="tiny">Atestado, encaminhamento e os outros. Os que não tiverem modelo aqui continuam vindo da planilha.</div>
        <div class="mm-itens" id="mmDocs"></div>
        <div id="mmPessoas"></div>
        <div class="sep"></div>
        <h3 style="font-size:15px">Cabeçalho e rodapé</h3>
        <div class="muted">Até 2 imagens (PNG ou JPG), uma à esquerda e outra à direita. Os dados do paciente e a data ficam ao lado delas. No pé vão a linha para carimbo e assinatura e o rodapé abaixo.</div>
        <div class="mm-logos">
          <div class="mm-logo" data-slot="1">
            <div class="mm-logo-img" id="mmLogo1Img"><span>Esquerda</span></div>
            <label class="btn outline btn-mini mm-logo-btn">Escolher<input type="file" accept="image/png,image/jpeg" data-logo="1" hidden></label>
            <button type="button" class="mm-tirar" data-tirar="1">Tirar</button>
          </div>
          <div class="mm-logo" data-slot="2">
            <div class="mm-logo-img" id="mmLogo2Img"><span>Direita</span></div>
            <label class="btn outline btn-mini mm-logo-btn">Escolher<input type="file" accept="image/png,image/jpeg" data-logo="2" hidden></label>
            <button type="button" class="mm-tirar" data-tirar="2">Tirar</button>
          </div>
        </div>
        <div class="field">
          <label for="mmRodape">Rodapé <span class="opt">(endereço, telefone e contato do hospital ou local)</span></label>
          <textarea id="mmRodape" class="input" rows="3" maxlength="1000" placeholder="Ex.: Hospital Universitário Cajuru · Av. São José, 300 · Curitiba/PR&#10;(41) 0000-0000 · contato@hospital.org.br"></textarea>
        </div>
        <div class="actions" style="align-items:center">
          <button type="button" class="btn-inline btn-ghost" id="mmRodapeSalvar">Salvar rodapé</button>
          <span class="tiny" id="mmLogoMsg"></span>
        </div>
      </div>

      <div id="mmEditor" style="display:none">
        <h3 id="mmEdTitulo">Novo modelo</h3>
        <div class="aviso-resp aviso-modal" role="note"><strong>O conteúdo é seu.</strong> A Sina só preenche os campos. Medicamentos, doses e posologias do modelo são de responsabilidade de quem o escreve, e todo documento deve ser conferido e assinado.</div>
        <div class="field" id="mmCampoDestino">
          <label for="mmDestino">Salvar em</label>
          <select id="mmDestino" class="input"></select>
          <div class="tiny" id="mmDestinoDica"></div>
        </div>
        <div class="field" id="mmCampoNome">
          <label for="mmNome">Nome na lista</label>
          <input id="mmNome" class="input" maxlength="120" placeholder="Ex.: Amoxicilina 500 mg · 7 dias">
        </div>
        <div class="field">
          <div class="lbl-row">
            <label for="mmTexto">Texto da receita</label>
            <span class="tiny">Linha entre <b>**</b> sai em negrito</span>
          </div>
          <div class="tiny" style="margin-bottom:6px" id="mmDica">Escreva só a medicação e as orientações. Nome do paciente, data, e CPF/endereço (quando marcados abaixo) entram sozinhos no cabeçalho.</div>
          <textarea id="mmTexto" class="input mm-texto" rows="10" placeholder="Ex.:&#10;**Uso oral**&#10;1. Amoxicilina 500 mg ---------- 21 cápsulas&#10;   Tomar 1 cápsula de 8/8 horas por 7 dias."></textarea>
        </div>
        <div class="field">
          <label>Imagem (opcional)</label>
          <div class="tiny" style="margin-bottom:6px">Escreva <code>[[imagem]]</code> no texto onde ela entra: fica à esquerda, com o texto seguinte ao lado. <code>[[nova página]]</code> começa outra folha, com cabeçalho e assinatura próprios. Numa folha, <code>[[duas vias]]</code> põe a 1ª e a 2ª via lado a lado na A4 deitada, e <code>[[folha deitada]]</code> com <code>[[imagem]]</code> deixa a imagem na metade esquerda e o texto na direita.</div>
          <div class="mm-img" id="mmImgBox"></div>
          <div class="mm-checks">
            <label class="btn-inline btn-ghost mm-img-btn">Escolher imagem<input type="file" accept="image/png,image/jpeg" id="mmImgArq" hidden></label>
            <button type="button" class="btn-inline btn-ghost" id="mmImgTirar" style="display:none">Tirar imagem</button>
          </div>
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
          <label class="ni mm-vias"><input type="checkbox" id="mmVias"> Receita de duas vias</label>
          <div class="seg" id="mmViasLayout" role="radiogroup" aria-label="Como imprimir as duas vias" style="display:none;margin-top:8px">
            <label class="seg-opt"><input type="radio" name="mmLayout" value="lado" checked><span>Mesma A4 deitada (lado a lado)</span></label>
            <label class="seg-opt"><input type="radio" name="mmLayout" value="separadas"><span>Duas folhas A4</span></label>
          </div>
        </div>
        <div class="field" id="mmCampoTam">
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
  .mm-grupo{margin-top:12px}
  .mm-grupo-tit{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:800;font-size:13px;margin-bottom:6px}
  .mm-grupo-tit .tiny{font-weight:500}
  .mm-grupo-tit button{margin-left:auto}
  .mm-pessoas{margin-top:14px;border:1px solid var(--stroke);border-radius:14px;padding:12px}
  .mm-pessoa{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--stroke)}
  .mm-pessoa:last-child{border-bottom:0}
  .mm-pessoa .mm-email{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
  .mm-pessoa select,.mm-add select{width:auto;padding:6px 8px}
  .mm-add{display:flex;gap:8px;margin-top:8px;flex-wrap:wrap}
  .mm-add input{flex:1;min-width:180px}
  .mm-img img{max-width:180px;max-height:140px;border:1px solid var(--stroke);border-radius:10px;display:block;margin-bottom:8px;background:#fff}
  .mm-img-btn{cursor:pointer}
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
  .mm-checks .ni, .mm-vias, .mm-so{font-size:14px;color:var(--ink)}
  .mm-import{margin-top:12px;padding:12px 14px;border:1px solid var(--chip-stroke);background:var(--pill);border-radius:14px;display:flex;flex-direction:column;gap:8px}
  .mm-avisos{font-size:12px;color:var(--muted);max-height:160px;overflow:auto}
  .mm-avisos div{padding:2px 0;border-bottom:1px dashed var(--stroke)}
  .mm-falta{color:var(--faint);font-weight:600}
  .mm-dica-campos code{font-size:12px;background:var(--chip);border-radius:6px;padding:1px 5px;margin-right:4px}
  .mm-logos{display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-top:10px}
  .mm-logo{display:flex;flex-direction:column;align-items:center;gap:6px}
  .mm-logo-img{width:150px;height:72px;border:1px dashed var(--line-strong);border-radius:14px;display:flex;align-items:center;justify-content:center;
    background:#fff;overflow:hidden;color:var(--faint);font-size:12px;font-weight:700}
  .mm-logo-img img{max-width:92%;max-height:84%;object-fit:contain}
  .mm-logo-btn{cursor:pointer}
  .mm-tirar{appearance:none;border:0;background:none;cursor:pointer;font:inherit;font-size:12px;font-weight:700;color:var(--danger)}
  `;

  function $(id) { return document.getElementById(id); }
  function chamar(fn, arg) {
    return new Promise((ok, falha) => {
      google.script.run.withSuccessHandler(ok).withFailureHandler(falha)[fn](arg);
    });
  }
  function msgErro(e) { return String(e && e.message ? e.message : e); }

  let modelos = [];
  let pastas = [];       // [{id, nome, papel}]
  let adminSina = false;
  const PAPEL_TXT = { membro: 'você usa', editor: 'você é editor', admin: 'você administra' };
  const podeEditarPasta = p => !!p && (p.papel === 'editor' || p.papel === 'admin');
  let documentos = [];   // [{chave, nome, campos}]
  let editandoChave = null;
  const logos = { 1: null, 2: null };
  let editando = null; // id do modelo em edição (null = novo)
  let imagemAtual = null; // data URL da imagem do modelo em edição
  let pdfPrevia = '';

  function montar() {
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    document.body.appendChild(t.content.firstChild);

    $('btnMeusModelos').addEventListener('click', abrir);
    $('mmFechar').addEventListener('click', fechar);
    $('mmBackdrop').addEventListener('click', ev => { if (ev.target === $('mmBackdrop')) fechar(); });
    $('mmNovo').addEventListener('click', () => editar(null));
    $('mmVoltar').addEventListener('click', mostrarLista);
    $('mmSalvar').addEventListener('click', salvar);
    $('mmPrevia').addEventListener('click', verPrevia);
    document.querySelectorAll('input[data-logo]').forEach(inp => inp.addEventListener('change', () => escolherLogo(inp)));
    document.querySelectorAll('[data-tirar]').forEach(b => b.addEventListener('click', () => { logos[b.getAttribute('data-tirar')] = null; salvarCabecalho(); }));
    $('mmRodapeSalvar').addEventListener('click', salvarCabecalho);
    $('mmVias').addEventListener('change', atualizarVias);
    document.querySelectorAll('input[name="mmLayout"]').forEach(r => r.addEventListener('change', atualizarVias));
    $('mmImgArq').addEventListener('change', async ev => {
      const arq = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!arq) return;
      try {
        imagemAtual = await reduzir(arq, 1400, 1400, 'image/jpeg');
        if (!/\[\[\s*imagem\s*\]\]/i.test($('mmTexto').value)) $('mmTexto').value = '[[imagem]]\n' + $('mmTexto').value;
        desenharImagem();
      } catch (e) { $('mmErro').textContent = msgErro(e); }
    });
    $('mmImgTirar').addEventListener('click', () => {
      imagemAtual = null;
      $('mmTexto').value = $('mmTexto').value.replace(/^[ \t]*\[\[\s*imagem\s*\]\][ \t]*\n?/gim, '');
      desenharImagem();
    });
    ['mmNome', 'mmTexto'].forEach(id => $(id).addEventListener('input', () => { $('mmErro').textContent = ''; }));
    $('mmPessoas').addEventListener('click', ev => { if (ev.target.closest('#mmCriarPasta')) criarPasta(); else acaoPessoas(ev); });
    $('mmPessoas').addEventListener('change', acaoPessoas);
    ['mmItens', 'mmDocs'].forEach(id => $(id).addEventListener('click', ev => {
      const mv = ev.target.closest('[data-mover]');
      if (mv) { moverTodas(mv.getAttribute('data-mover')); return; }
      const ri = ev.target.closest('[data-reimportar]');
      if (ri) { importarUm(ri.getAttribute('data-reimportar'), ri); return; }
      const ed = ev.target.closest('[data-editar]');
      const ap = ev.target.closest('[data-apagar]');
      const cr = ev.target.closest('[data-criar]');
      if (ed) editar(ed.getAttribute('data-editar'));
      if (ap) apagar(ap.getAttribute('data-apagar'));
      if (cr) editar(null, cr.getAttribute('data-criar'));
    }));
    $('mmImportar').addEventListener('click', importar);
    $('mmSoMeus').addEventListener('change', async () => {
      try {
        await chamar('salvarSoMeus', $('mmSoMeus').checked);
        toast($('mmSoMeus').checked ? 'Agora só os seus modelos' : 'A planilha voltou para a lista');
        if (window.carregarReceitas) window.carregarReceitas();
      } catch (e) { toast(msgErro(e)); $('mmSoMeus').checked = !$('mmSoMeus').checked; }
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
      documentos = r.documentos || [];
      pastas = r.pastas || [];
      adminSina = !!r.adminSina;
      $('mmSoMeus').checked = !!(r.cabecalho && r.cabecalho.soMeus);
      logos[1] = (r.cabecalho && r.cabecalho.logo1) || null;
      logos[2] = (r.cabecalho && r.cabecalho.logo2) || null;
      $('mmRodape').value = (r.cabecalho && r.cabecalho.rodape) || '';
      desenharLogos();
      desenharLista();
      desenharPessoas();
    } catch (e) {
      $('mmItens').innerHTML = '<div class="list-empty">⚠️ ' + escapeHtml(msgErro(e)) + '</div>';
    }
  }

  function selos(m) {
    return (m.exigeCPF ? '<span class="req-badge">CPF</span>' : '') + (m.exigeEnd ? '<span class="req-badge end">END</span>' : '') +
      (m.pasta ? '<span class="req-badge pasta">' + escapeHtml(m.pasta) + '</span>' : '<span class="req-badge meu">MEU</span>');
  }
  function linhaModelo(m) {
    return `
        <div class="mm-item">
          <span class="mm-nome">${escapeHtml(m.nome)}${selos(m)}</span>
          ${m.podeEditar ? `<button type="button" data-reimportar="${escapeHtml(m.chave || m.nome)}" title="Trazer de novo da planilha do Google">Importar</button>` : ''}
          <button type="button" data-editar="${escapeHtml(m.id)}">${m.podeEditar ? 'Editar' : 'Ver'}</button>
          ${m.podeEditar ? `<button type="button" class="mm-apagar" data-apagar="${escapeHtml(m.id)}">Apagar</button>` : ''}
        </div>`;
  }

  function desenharLista() {
    const receitas = modelos.filter(m => !m.chave);
    const minhas = receitas.filter(m => !m.pastaId);
    $('mmDocs').innerHTML = documentos.map(d => {
      const doMesmo = modelos.filter(x => x.chave === d.chave);
      if (!doMesmo.length) return `
        <div class="mm-item">
          <span class="mm-nome mm-falta">${escapeHtml(d.nome)} · ${pastas.length ? 'sem modelo' : 'da planilha'}</span>
          <button type="button" data-reimportar="${escapeHtml(d.chave)}" title="Trazer da planilha do Google">Importar</button>
          <button type="button" data-criar="${escapeHtml(d.chave)}">Criar</button>
        </div>`;
      return doMesmo.map(m => linhaModelo(Object.assign({}, m, { nome: d.nome }))).join('');
    }).join('');
    const grupos = [{ titulo: 'Minhas receitas', dica: 'só você vê', itens: minhas, vazio: 'Você ainda não criou nenhuma receita sua.' }]
      .concat(pastas.map(p => ({ pasta: p, titulo: p.nome, dica: PAPEL_TXT[p.papel] || '', itens: receitas.filter(m => m.pastaId === p.id), vazio: 'Nenhuma receita nesta pasta ainda.' })));
    $('mmItens').innerHTML = grupos.map(g => `
      <div class="mm-grupo">
        <div class="mm-grupo-tit">${escapeHtml(g.titulo)} <span class="tiny">${escapeHtml(g.dica)}</span>
          ${g.pasta && podeEditarPasta(g.pasta) && modelos.some(m => !m.pastaId) ? `<button type="button" class="btn-inline btn-ghost btn-mini" data-mover="${escapeHtml(g.pasta.id)}">Mover as minhas para cá</button>` : ''}
        </div>
        <div class="mm-itens">${g.itens.length ? g.itens.map(linhaModelo).join('') : '<div class="list-empty">' + g.vazio + '</div>'}</div>
      </div>`).join('');
  }

  // ---- pessoas das pastas (quem administra) e nova pasta (quem administra a Sina) ----
  async function desenharPessoas() {
    const minhas = pastas.filter(p => p.papel === 'admin');
    let h = '';
    for (const p of minhas) {
      h += `<div class="mm-pessoas" data-pasta="${escapeHtml(p.id)}">
        <div class="mm-grupo-tit">Pessoas da pasta ${escapeHtml(p.nome)}</div>
        <div class="tiny">Membro usa os modelos da pasta. Editor também cria e muda. Admin também libera e tira pessoas. Quem está na pasta já entra nas receitas com a conta da Sina.</div>
        <div class="mm-lista-pessoas"><div class="list-empty">Carregando…</div></div>
        <div class="mm-add">
          <input type="email" class="input" placeholder="e-mail da conta da Sina" aria-label="E-mail">
          <select class="input" aria-label="Papel"><option value="membro">Membro</option><option value="editor">Editor</option><option value="admin">Admin</option></select>
          <button type="button" class="btn-inline btn-primary btn-mini" data-add="1">Adicionar</button>
        </div>
        <div class="tiny mm-pessoas-msg"></div>
      </div>`;
    }
    if (adminSina) {
      h += `<div class="mm-pessoas"><div class="mm-grupo-tit">Nova pasta de especialidade</div>
        <div class="mm-add"><input class="input" id="mmNovaPasta" maxlength="60" placeholder="Ex.: Ortopedia"><button type="button" class="btn-inline btn-ghost btn-mini" id="mmCriarPasta">Criar pasta</button></div>
        <div class="tiny" id="mmNovaPastaMsg"></div></div>`;
    }
    $('mmPessoas').innerHTML = h;
    for (const p of minhas) carregarPessoas(p.id);
  }
  function caixaPasta(id) { return document.querySelector('.mm-pessoas[data-pasta="' + CSS.escape(id) + '"]'); }
  async function carregarPessoas(pastaId) {
    const caixa = caixaPasta(pastaId);
    if (!caixa) return;
    const alvo = caixa.querySelector('.mm-lista-pessoas');
    try {
      const r = await chamar('listarMembros', pastaId);
      alvo.innerHTML = (r.membros || []).map(m => `
        <div class="mm-pessoa" data-email="${escapeHtml(m.email)}">
          <span class="mm-email">${escapeHtml(m.email)}</span>
          <select class="input" aria-label="Papel de ${escapeHtml(m.email)}">${['membro', 'editor', 'admin'].map(v => `<option value="${v}"${v === m.papel ? ' selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select>
          <button type="button" class="mm-apagar" data-tirar-pessoa="1">Tirar</button>
        </div>`).join('') || '<div class="list-empty">Ninguém ainda.</div>';
    } catch (e) { alvo.innerHTML = '<div class="list-empty">⚠️ ' + escapeHtml(msgErro(e)) + '</div>'; }
  }
  async function acaoPessoas(ev) {
    const caixa = ev.target.closest('.mm-pessoas[data-pasta]');
    if (!caixa) return;
    const pastaId = caixa.getAttribute('data-pasta');
    const msg = caixa.querySelector('.mm-pessoas-msg');
    try {
      if (ev.type === 'click' && ev.target.closest('[data-add]')) {
        const email = caixa.querySelector('.mm-add input').value.trim();
        const papel = caixa.querySelector('.mm-add select').value;
        await chamar('salvarMembro', { pastaId, email, papel });
        caixa.querySelector('.mm-add input').value = '';
        msg.textContent = email + ' adicionado.';
      } else if (ev.type === 'click' && ev.target.closest('[data-tirar-pessoa]')) {
        const email = ev.target.closest('.mm-pessoa').getAttribute('data-email');
        if (!window.confirm('Tirar ' + email + ' da pasta?')) return;
        await chamar('tirarMembro', { pastaId, email });
        msg.textContent = email + ' saiu da pasta.';
      } else if (ev.type === 'change' && ev.target.closest('.mm-pessoa select')) {
        const email = ev.target.closest('.mm-pessoa').getAttribute('data-email');
        await chamar('salvarMembro', { pastaId, email, papel: ev.target.value });
        msg.textContent = 'Papel de ' + email + ' mudado.';
      } else return;
      carregarPessoas(pastaId);
    } catch (e) { msg.textContent = msgErro(e); carregarPessoas(pastaId); }
  }
  async function criarPasta() {
    try {
      await chamar('criarPasta', $('mmNovaPasta').value);
      toast('Pasta criada');
      await carregar();
    } catch (e) { $('mmNovaPastaMsg').textContent = msgErro(e); }
  }
  async function moverTodas(pastaId) {
    const p = pastas.find(x => x.id === pastaId);
    if (!p || !window.confirm('Mover todos os seus modelos (receitas e documentos) para a pasta ' + p.nome + '? Todos da pasta vão ver e usar.')) return;
    try {
      const r = await chamar('moverParaPasta', pastaId);
      toast(r.movidos + ' modelos movidos para ' + p.nome);
      $('mmAvisos').innerHTML = (r.ficaram || []).map(a => '<div><b>' + escapeHtml(a.nome) + ':</b> ficou com você (' + escapeHtml(a.motivo) + ')</div>').join('');
      await carregar();
      if (window.carregarReceitas) window.carregarReceitas();
      if (window.carregarDocs) window.carregarDocs();
    } catch (e) { toast(msgErro(e)); }
  }

  function editar(id, chaveNova) {
    const m = modelos.find(x => x.id === id) || null;
    editando = m ? m.id : null;
    editandoChave = m ? (m.chave || null) : (chaveNova || null);
    const doc = editandoChave ? documentos.find(d => d.chave === editandoChave) : null;
    $('mmEdTitulo').textContent = doc ? doc.nome : (m ? 'Editar receita' : 'Nova receita');
    $('mmCampoNome').style.display = doc ? 'none' : '';
    $('mmDica').innerHTML = doc
      ? 'Nome do paciente, data, e CPF/endereço (quando marcados) entram sozinhos no cabeçalho. Campos deste documento, para usar no texto: <span class="mm-dica-campos">' +
        doc.campos.map(c => '<code>&lt;&lt;' + c + '&gt;&gt;</code>').join('') + '</span>'
      : 'Escreva só a medicação e as orientações. Nome do paciente, data, e CPF/endereço (quando marcados abaixo) entram sozinhos no cabeçalho.';
    const editaveis = pastas.filter(podeEditarPasta);
    const destino = m ? (m.pastaId || '') : '';
    const pastaDoModelo = m && m.pastaId ? pastas.find(p => p.id === m.pastaId) : null;
    $('mmDestino').innerHTML = '<option value="">Minha conta (só eu vejo)</option>' +
      editaveis.concat(pastaDoModelo && !editaveis.includes(pastaDoModelo) ? [pastaDoModelo] : [])
        .map(p => '<option value="' + escapeHtml(p.id) + '">Pasta ' + escapeHtml(p.nome) + ' (todos da pasta veem)</option>').join('');
    $('mmDestino').value = destino;
    $('mmCampoDestino').style.display = (editaveis.length || pastaDoModelo) ? '' : 'none';
    const soVer = !!(m && !m.podeEditar);
    $('mmDestino').disabled = soVer;
    $('mmDestinoDica').textContent = soVer ? 'Só editores da pasta mudam este modelo. Você pode ver o PDF de exemplo.' : '';
    $('mmSalvar').style.display = soVer ? 'none' : '';
    $('mmNome').value = m ? m.nome : (doc ? doc.nome : '');
    $('mmTexto').value = m ? m.texto : '';
    $('mmCpf').checked = !!(m && m.exigeCPF);
    $('mmEnd').checked = !!(m && m.exigeEnd);
    document.querySelectorAll('input[name="mmTam"]').forEach(r => { r.checked = r.value === ((m && m.tamanho) || 'A4'); });
    $('mmVias').checked = !!(m && Number(m.vias) === 2);
    document.querySelectorAll('input[name="mmLayout"]').forEach(r => { r.checked = r.value === ((m && m.viasLayout) || 'lado'); });
    atualizarVias();
    imagemAtual = (m && m.imagem) || null;
    desenharImagem();
    $('mmErro').textContent = '';
    $('mmLista').style.display = 'none';
    $('mmEditor').style.display = '';
    setTimeout(() => $('mmNome').focus(), 50);
  }

  function rascunho() {
    const tam = document.querySelector('input[name="mmTam"]:checked');
    return {
      id: editando,
      chave: editandoChave,
      nome: $('mmNome').value,
      texto: $('mmTexto').value,
      exigeCPF: $('mmCpf').checked,
      exigeEnd: $('mmEnd').checked,
      tamanho: tam ? tam.value : 'A4',
      vias: $('mmVias').checked ? 2 : 1,
      viasLayout: (document.querySelector('input[name="mmLayout"]:checked') || {}).value || 'lado',
      imagem: imagemAtual,
      pastaId: $('mmDestino').value || null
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
        if (window.carregarDocs) window.carregarDocs();
      } catch (e) {
        $('mmErro').textContent = msgErro(e);
      }
    });
  }

  function verPrevia() {
    const r = rascunho();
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

  async function importar() {
    if (!window.confirm('Importar todas as receitas e documentos da planilha? Os que já existirem aqui com o mesmo nome serão atualizados.')) return;
    const btn = $('mmImportar');
    btn.disabled = true;
    $('mmAvisos').innerHTML = '';
    let inicio = 0, feitos = 0;
    const avisos = [];
    try {
      while (inicio !== null) {
        $('mmImportMsg').textContent = 'Importando… ' + feitos + (inicio ? ' até agora' : '');
        const r = await chamar('importarLote', { inicio });
        feitos += (r.feitos || []).length;
        avisos.push(...(r.avisos || []));
        $('mmImportMsg').textContent = 'Importando… ' + feitos + ' de ' + r.total;
        inicio = r.proximo;
      }
      await chamar('salvarSoMeus', true);
      $('mmImportMsg').textContent = feitos + ' modelos importados. A lista agora usa só os seus modelos.' + (avisos.length ? ' Confira os avisos abaixo.' : '');
      $('mmAvisos').innerHTML = avisos.map(a => '<div><b>' + escapeHtml(a.nome) + ':</b> ' + escapeHtml(a.motivo) + '</div>').join('');
      await carregar();
      if (window.carregarReceitas) window.carregarReceitas();
      if (window.carregarDocs) window.carregarDocs();
    } catch (e) {
      $('mmImportMsg').textContent = 'Parou com erro depois de ' + feitos + ' modelos: ' + msgErro(e) + '. Pode tentar de novo.';
    } finally {
      btn.disabled = false;
    }
  }

  // importa um só (documento pela chave, receita pelo nome); documentos vêm no 1º lote
  async function importarUm(alvo, btn) {
    const doc = documentos.find(d => d.chave === alvo);
    const rotulo = doc ? doc.nome : alvo;
    if (!window.confirm('Trazer "' + rotulo + '" da planilha do Google? Se já existir aqui, o texto e a imagem são substituídos.')) return;
    btn.disabled = true; btn.textContent = 'Importando…';
    $('mmAvisos').innerHTML = '';
    try {
      let inicio = 0, feito = false;
      const avisos = [];
      while (inicio !== null && !feito) {
        const r = await chamar('importarLote', { inicio, somente: [alvo] });
        feito = (r.feitos || []).length > 0;
        avisos.push(...(r.avisos || []));
        inicio = doc ? null : r.proximo;
      }
      toast(feito ? '"' + rotulo + '" importado' : 'Não achei "' + rotulo + '" na planilha');
      $('mmAvisos').innerHTML = avisos.map(a => '<div><b>' + escapeHtml(a.nome) + ':</b> ' + escapeHtml(a.motivo) + '</div>').join('');
      await carregar();
      if (window.carregarReceitas) window.carregarReceitas();
      if (window.carregarDocs) window.carregarDocs();
    } catch (e) {
      toast(msgErro(e));
      btn.disabled = false; btn.textContent = 'Importar';
    }
  }

  async function apagar(id) {
    const m = modelos.find(x => x.id === id);
    if (!m || !window.confirm('Apagar o modelo "' + m.nome + '"?')) return;
    try {
      await chamar('apagarModelo', id);
      toast('Modelo apagado');
      await carregar();
      if (window.carregarReceitas) window.carregarReceitas();
      if (window.carregarDocs) window.carregarDocs();
    } catch (e) {
      toast(msgErro(e));
    }
  }

  // com duas vias, o tamanho é fixo: meia folha (lado a lado) ou A4 (separadas)
  function atualizarVias() {
    const duas = $('mmVias').checked;
    $('mmViasLayout').style.display = duas ? '' : 'none';
    $('mmCampoTam').style.display = duas ? 'none' : '';
  }

  function desenharLogos() {
    [1, 2].forEach(n => {
      $('mmLogo' + n + 'Img').innerHTML = logos[n] ? `<img alt="Logo ${n}" src="${logos[n]}">` : `<span>${n === 1 ? 'Esquerda' : 'Direita'}</span>`;
      document.querySelector(`[data-tirar="${n}"]`).style.visibility = logos[n] ? 'visible' : 'hidden';
    });
  }

  // reduz a imagem no navegador (máx. 600×240) antes de guardar
  function desenharImagem() {
    $('mmImgBox').innerHTML = imagemAtual ? '<img alt="Imagem do modelo" src="' + escapeHtml(imagemAtual) + '">' : '';
    $('mmImgTirar').style.display = imagemAtual ? '' : 'none';
  }

  function reduzir(arquivo, maxW = 600, maxH = 240, tipo = 'image/png') {
    return new Promise((ok, falha) => {
      const leitor = new FileReader();
      leitor.onerror = () => falha(new Error('Não foi possível ler a imagem.'));
      leitor.onload = () => {
        const img = new Image();
        img.onerror = () => falha(new Error('Arquivo de imagem inválido.'));
        img.onload = () => {
          const k = Math.min(1, maxW / img.width, maxH / img.height);
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k));
          c.height = Math.max(1, Math.round(img.height * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          let url;
          if (tipo === 'image/jpeg') {
            // fundo branco (JPG não tem transparência) e qualidade caindo até caber
            const g = document.createElement('canvas'); g.width = c.width; g.height = c.height;
            const cx = g.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, g.width, g.height); cx.drawImage(c, 0, 0);
            for (const q of [0.88, 0.75, 0.6, 0.45]) { url = g.toDataURL('image/jpeg', q); if (url.length < 1500000) break; }
          } else {
            url = c.toDataURL('image/png');
            if (url.length > 380000) url = c.toDataURL('image/jpeg', 0.9);
          }
          ok(url);
        };
        img.src = leitor.result;
      };
      leitor.readAsDataURL(arquivo);
    });
  }

  async function escolherLogo(inp) {
    const arq = inp.files && inp.files[0];
    inp.value = '';
    if (!arq) return;
    try {
      logos[inp.getAttribute('data-logo')] = await reduzir(arq);
      await salvarCabecalho();
    } catch (e) {
      $('mmLogoMsg').textContent = msgErro(e);
    }
  }

  async function salvarCabecalho() {
    $('mmLogoMsg').textContent = 'Salvando…';
    try {
      await chamar('salvarCabecalho', { logo1: logos[1], logo2: logos[2], rodape: $('mmRodape').value });
      desenharLogos();
      $('mmLogoMsg').textContent = 'Salvo.';
    } catch (e) {
      $('mmLogoMsg').textContent = msgErro(e);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar);
  else montar();
})();
