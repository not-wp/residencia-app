// =============================================================================
// "Meus modelos": cada pessoa cria os próprios modelos de receita, que entram na
// lista de receitas (os seus e os das comunidades). O PDF é montado pela Sina.
// Abre como página própria (#modelos, #comunidades, #perfil), por cima do app.
// Usa google.script.run (ponte) e funções do app: toast, escapeHtml e carregarReceitas.
// =============================================================================
(function () {
  'use strict';


  const html = `
  <div id="mmPagina" class="mm-pagina" hidden>
    <div class="mm-barra">
      <button type="button" class="mm-voltar" id="mmFechar" aria-label="Voltar para as receitas">← Receitas</button>
      <div class="mm-titulo" id="mmTitulo">Modelos e comunidades</div>
    </div>
    <div class="mm-conteudo">
      <nav class="mm-abas" role="tablist" aria-label="Seções" id="mmAbas">
        <button type="button" role="tab" data-aba="modelos">Modelos</button>
        <button type="button" role="tab" data-aba="comunidades">Comunidades</button>
        <button type="button" role="tab" data-aba="perfil">Cabeçalho</button>
      </nav>

      <section id="mmLista" data-sec="modelos">
        <div class="mm-topo">
          <button type="button" class="btn-inline btn-primary" id="mmNovo">+ Nova receita</button>
          <input type="search" class="input mm-busca" id="mmBusca" placeholder="Buscar modelo…" aria-label="Buscar modelo">
        </div>
        <div class="mm-filtros" id="mmFiltros" role="group" aria-label="Filtrar"></div>
        <div class="mm-avisos" id="mmAvisos"></div>
        <div id="mmItens"><div class="list-empty">Carregando…</div></div>
        <h3 class="mm-sub">Documentos</h3>
        <div class="tiny">Atestado, encaminhamento e os outros. Só aparece na tela de receitas o documento que tiver modelo.</div>
        <div class="mm-itens" id="mmDocs"></div>
      </section>

      <section data-sec="comunidades" hidden>
        <div class="mm-com-topo">
          <div>
            <div class="mm-com-tit">Suas comunidades</div>
            <div class="muted">Grupos que dividem os mesmos modelos: sua residência, seu plantão, sua equipe. O que alguém da comunidade cria aparece para todo mundo dela.</div>
          </div>
          <button type="button" class="btn-inline btn-primary" id="mmNovaCom" hidden>+ Nova comunidade</button>
        </div>
        <div class="mm-com-nova" id="mmNovaComCaixa" hidden>
          <label for="mmNovaPasta" class="mm-com-tit" style="font-size:14px">Nome da comunidade</label>
          <div class="mm-convite">
            <input class="input" id="mmNovaPasta" maxlength="60" placeholder="Ex.: Residência de Clínica Médica 2027" autocomplete="off">
            <button type="button" class="btn-inline btn-primary btn-mini" id="mmCriarPasta">Criar</button>
            <button type="button" class="btn-inline btn-ghost btn-mini" id="mmNovaComCancelar">Cancelar</button>
          </div>
          <div class="tiny">Você vira admin e já pode convidar as pessoas.</div>
          <div class="tiny mm-erro-txt" id="mmNovaPastaMsg"></div>
        </div>
        <div id="mmPastasLista"></div>
        <details class="mm-papeis">
          <summary>O que cada um pode fazer</summary>
          <div><b>Participante</b> usa os modelos da comunidade para gerar os PDFs.</div>
          <div><b>Editor</b> também cria, muda e apaga modelos da comunidade.</div>
          <div><b>Admin</b> também convida, muda o papel e tira pessoas.</div>
        </details>
      </section>

      <section data-sec="perfil" hidden>
        <div class="field" id="mmCabDeCampo" hidden>
          <label for="mmCabDe">Cabeçalho de</label>
          <select id="mmCabDe" class="input"></select>
        </div>
        <div class="muted" id="mmCabExplica"></div>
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
          <label for="mmRodape">Rodapé <span class="opt">(endereço e contato do seu local de trabalho)</span></label>
          <textarea id="mmRodape" class="input" rows="3" maxlength="1000" placeholder="Ex.: Nome do serviço · Rua, número · Cidade/UF&#10;(00) 0000-0000 · contato@exemplo.com.br"></textarea>
        </div>
        <div class="actions" style="align-items:center">
          <button type="button" class="btn-inline btn-ghost" id="mmRodapeSalvar">Salvar rodapé</button>
          <button type="button" class="btn-inline btn-ghost" id="mmCabCopiar" hidden>Copiar do meu cabeçalho</button>
          <span class="tiny" id="mmLogoMsg"></span>
        </div>
      </section>

      <section id="mmEditor" hidden>
        <h3 id="mmEdTitulo">Novo modelo</h3>
        <div class="aviso-resp aviso-modal" role="note"><strong>O conteúdo é seu.</strong> A Sina só preenche os campos. Medicamentos, doses e posologias do modelo são de responsabilidade de quem o escreve, e todo documento deve ser conferido e assinado.</div>
        <div class="field" id="mmCampoDestino">
          <label for="mmDestino">Salvar em</label>
          <select id="mmDestino" class="input"></select>
          <div class="tiny" id="mmDestinoDica"></div>
          <div class="mm-tambem" id="mmTambem" hidden>
            <div class="mm-tambem-tit">Também aparece em</div>
            <div class="mm-tambem-opcoes" id="mmTambemOpcoes"></div>
            <div class="tiny">É o mesmo modelo em todas: o que mudar aqui muda em todas elas.</div>
            <button type="button" class="btn-inline btn-ghost btn-mini" id="mmTambemSalvar" hidden>Salvar comunidades</button>
          </div>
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
      </section>
    </div>
  </div>`;

  const css = `
  .mm-pagina{position:fixed;inset:0;z-index:60;overflow-y:auto;background:var(--bg);-webkit-overflow-scrolling:touch}
  .mm-pagina[hidden]{display:none}
  .mm-pagina #mmEdTitulo{display:none}
  .mm-pagina .actions{display:flex;gap:10px;margin-top:14px;flex-wrap:wrap}
  .mm-pagina .btn-inline{appearance:none;border:0;cursor:pointer;padding:12px 14px;border-radius:14px;font:inherit;font-weight:800;line-height:1.1}
  .mm-pagina .btn-primary{background:var(--grad);color:#fff;box-shadow:0 10px 28px rgba(79,70,229,.28)}
  .mm-pagina .btn-ghost{background:#fff;color:var(--ink);border:1px solid var(--stroke)}
  body.dark .mm-pagina .btn-ghost{background:var(--surface)}
  .mm-pagina .btn-inline:disabled{opacity:.55;cursor:default}
  .mm-pagina .btn-mini{padding:8px 11px;border-radius:10px;font-size:13px;box-shadow:none}
  body.mm-aberta{overflow:hidden}
  .mm-barra{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:12px;padding:12px 16px;
    background:color-mix(in srgb, var(--bg) 88%, transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--stroke)}
  .mm-voltar{appearance:none;border:1px solid var(--stroke);background:var(--card, #fff);color:var(--ink);font:inherit;font-weight:700;font-size:14px;
    padding:8px 14px;border-radius:999px;cursor:pointer}
  body.dark .mm-voltar{background:transparent}
  .mm-titulo{font-weight:800;font-size:17px}
  .mm-conteudo{max-width:820px;margin:0 auto;padding:16px 16px 60px}
  .mm-abas{display:flex;gap:6px;border-bottom:1px solid var(--stroke);margin-bottom:16px;overflow-x:auto}
  .mm-abas button{appearance:none;border:0;background:none;font:inherit;font-weight:700;font-size:14px;color:var(--muted);padding:10px 12px;
    border-bottom:2px solid transparent;margin-bottom:-1px;cursor:pointer;white-space:nowrap}
  .mm-abas button[aria-selected="true"]{color:var(--brand);border-bottom-color:var(--brand)}
  body.dark .mm-abas button[aria-selected="true"]{color:var(--brand-ink);border-bottom-color:var(--brand-ink)}
  .mm-abas.escondida{display:none}
  .mm-topo{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
  .mm-busca{flex:1;min-width:180px}
  .mm-filtros{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
  .mm-filtros button{appearance:none;cursor:pointer;font:inherit;font-size:13px;font-weight:700;padding:5px 12px;border-radius:999px;
    border:1px solid var(--chip-stroke);background:transparent;color:var(--ink)}
  .mm-filtros button[aria-pressed="true"]{background:var(--brand);border-color:var(--brand);color:#fff}
  .mm-sub{font-size:15px;margin-top:22px}
  .mm-grupo{margin-top:12px}
  .mm-grupo-tit{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:800;font-size:13px;margin-bottom:6px}
  .mm-grupo-tit .tiny{font-weight:500}
  .mm-grupo-tit button{margin-left:auto}
.mm-tambem{margin-top:10px;padding:10px 12px;border:1px dashed var(--chip-stroke);border-radius:14px}
  .mm-tambem-tit{font-weight:800;font-size:13px;margin-bottom:6px}
  .mm-tambem-opcoes{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px}
  .mm-tambem-opcoes label{display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;font-weight:700;padding:5px 12px;border-radius:999px;
    border:1px solid var(--chip-stroke);background:transparent;color:var(--ink)}
  .mm-tambem-opcoes label:has(input:checked){background:rgba(16,185,129,.12);border-color:rgba(16,185,129,.55);color:#047857}
  body.dark .mm-tambem-opcoes label:has(input:checked){color:#34D399}
  .mm-tambem-opcoes label:has(input:disabled){opacity:.6;cursor:default}
  .mm-tambem-opcoes input{accent-color:#10b981;margin:0}
  .mm-tambem #mmTambemSalvar{margin-top:8px}
.mm-avatar[class*="cor-"]{background:var(--cc-bg);color:var(--cc-txt)}
  .mm-ponto{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--cc-forte)}
  .mm-com-ajustes{margin-top:12px;padding-top:12px;border-top:1px solid var(--stroke)}
  .mm-aj-tit{font-weight:800;font-size:13px;margin-bottom:8px}
  .mm-cores{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
  .mm-cor{appearance:none;cursor:pointer;width:30px;height:30px;border-radius:50%;border:3px solid var(--card,#fff);background:var(--cc-forte);box-shadow:0 0 0 1px var(--stroke)}
  .mm-cor[aria-pressed="true"]{box-shadow:0 0 0 2px var(--cc-forte)}
  .mm-cor-previa{font-size:13px;color:var(--muted);display:flex;align-items:center;gap:8px}
  .mm-pagina .mm-btn-perigo{color:var(--danger,#dc2626)}
  .mm-perigo{padding:12px;border:1px solid rgba(239,68,68,.35);border-radius:14px;background:rgba(239,68,68,.04)}
  .mm-perigo ul{margin:6px 0 10px 18px;padding:0;font-size:13px;color:var(--muted)}
  .mm-guardar{display:flex;gap:8px;align-items:flex-start;font-size:13px;font-weight:600;margin-bottom:6px}
  .mm-pagina .btn-perigo{background:var(--danger,#dc2626);color:#fff}
  .mm-com-topo{display:flex;gap:14px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
  .mm-com-topo > div{flex:1;min-width:240px}
  .mm-com-tit{display:block;font-weight:800;font-size:16px;margin-bottom:4px}
  .mm-com-nova{margin-top:14px;padding:14px;border:1px solid var(--chip-stroke);background:var(--pill);border-radius:16px}
  .mm-erro-txt{color:var(--danger)}
  .mm-com{margin-top:14px;border:1px solid var(--stroke);border-radius:18px;padding:14px;background:var(--card,#fff)}
  body.dark .mm-com{background:var(--surface)}
  .mm-com-cab{display:flex;align-items:center;gap:12px}
  .mm-avatar{flex:none;width:44px;height:44px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px;letter-spacing:.5px}
  .mm-avatar.peq{width:30px;height:30px;border-radius:50%;font-size:12px}
  .mm-com-info{display:flex;flex-direction:column;min-width:0}
  .mm-com-info b{font-size:16px;overflow-wrap:anywhere}
  .mm-papel{display:inline-block;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:var(--chip);color:var(--brand-ink);margin-right:6px;vertical-align:1px}
  .mm-com-acoes{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
  .mm-com-pessoas{margin-top:12px;padding-top:12px;border-top:1px solid var(--stroke)}
  .mm-pessoa{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--stroke)}
  .mm-voce{font-size:11px;font-weight:700;color:var(--muted)}
  .mm-pessoa select,.mm-convite select{width:auto;padding:6px 8px}
  .mm-pessoa .mm-x{appearance:none;border:0;background:none;cursor:pointer;font-size:18px;line-height:1;color:var(--muted);padding:4px 6px;border-radius:8px}
  .mm-pessoa .mm-x:hover{color:var(--danger)}
  .mm-convite{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center}
  .mm-convite input{flex:1;min-width:180px}
  .mm-papeis{margin-top:18px;font-size:13px;color:var(--muted)}
  .mm-papeis summary{cursor:pointer;font-weight:700;color:var(--ink)}
  .mm-papeis div{padding:4px 0}
  .mm-pessoa:last-child{border-bottom:0}
  .mm-pessoa .mm-email{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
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
  let filtro = 'todas'; // 'todas' | 'minhas' | id da pasta
  let pastas = [];       // [{id, nome, papel}]
  let adminSina = false;
  const PAPEL_TXT = { membro: 'você participa', editor: 'você é editor', admin: 'você administra' };
  const PAPEL_NOME = { membro: 'Participante', editor: 'Editor', admin: 'Admin' };
  let podeCriar = false;
  let meuEmail = '';
  let compartilha = false;
  const podeEditarPasta = p => !!p && (p.papel === 'editor' || p.papel === 'admin');
  let documentos = [];   // [{chave, nome, campos}]
  let editandoChave = null;
  const logos = { 1: null, 2: null };
  // de quem é o cabeçalho na aba: '' = da conta (Minhas receitas) ou o id da comunidade
  let cabAlvo = '';
  let cabPessoal = { logo1: null, logo2: null, rodape: '' };
  let cabsCom = {};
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

    $('btnMeusModelos').addEventListener('click', () => abrir('modelos'));
    // recarregou a página com #modelos/#pastas/#perfil: já abre ali
    if (ABAS.includes(location.hash.replace('#', '')) || location.hash === '#editar') setTimeout(mostrarPagina, 0);
    $('mmFechar').addEventListener('click', () => { if (!$('mmEditor').hidden) mostrarLista(); else fechar(); });
    document.querySelectorAll('#mmAbas [data-aba]').forEach(b => b.addEventListener('click', () => { location.hash = b.getAttribute('data-aba'); }));
    $('mmBusca').addEventListener('input', desenharLista);
    $('mmFiltros').addEventListener('click', ev => {
      const b = ev.target.closest('[data-filtro]');
      if (b) { filtro = b.getAttribute('data-filtro'); desenharLista(); }
    });
    $('mmPastasLista').addEventListener('click', ev => {
      const mv = ev.target.closest('[data-mover]');
      if (mv) { moverTodas(mv.getAttribute('data-mover')); return; }
      const ver = ev.target.closest('[data-ver-pasta]');
      if (ver) { filtro = ver.getAttribute('data-ver-pasta'); location.hash = 'modelos'; desenharLista(); return; }
      const cb = ev.target.closest('[data-cab]');
      if (cb) { cabAlvo = cb.getAttribute('data-cab'); mostrarCabecalho(); location.hash = 'perfil'; return; }
      const pa = ev.target.closest('[data-painel]');
      if (pa) {
        const id = pa.getAttribute('data-id'), qual = pa.getAttribute('data-painel');
        corEscolhida.delete(id);
        if (painelAberto(id) === qual) paineis.delete(id); else paineis.set(id, qual);
        desenharPastas(); return;
      }
      const cor = ev.target.closest('[data-cor]');
      if (cor) { corEscolhida.set(cor.closest('.mm-com').getAttribute('data-pasta'), cor.getAttribute('data-cor')); desenharPastas(); return; }
      const sc = ev.target.closest('[data-salvar-cor]');
      if (sc) { salvarCor(sc.getAttribute('data-salvar-cor'), sc); return; }
      const ex = ev.target.closest('[data-excluir]');
      if (ex) { excluirComunidade(ex.getAttribute('data-excluir'), ex); return; }
      const pe = ev.target.closest('[data-pessoas]');
      if (pe) { abrirPessoas(pe.getAttribute('data-pessoas')); return; }
      acaoPessoas(ev);
    });
    $('mmPastasLista').addEventListener('change', acaoPessoas);
    $('mmPastasLista').addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.closest('.mm-convite input')) { ev.preventDefault(); ev.target.closest('.mm-convite').querySelector('[data-add]').click(); } });
    $('mmNovaCom').addEventListener('click', () => { $('mmNovaComCaixa').hidden = false; $('mmNovaCom').hidden = true; $('mmNovaPasta').focus(); });
    $('mmNovaComCancelar').addEventListener('click', fecharNovaCom);
    $('mmCriarPasta').addEventListener('click', criarPasta);
    $('mmNovaPasta').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); criarPasta(); } });
    $('mmNovo').addEventListener('click', () => editar(null));
    $('mmVoltar').addEventListener('click', mostrarLista);
    $('mmSalvar').addEventListener('click', salvar);
    $('mmTambemSalvar').addEventListener('click', salvarSoComunidades);
    $('mmDestino').addEventListener('change', () => desenharTambem([...document.querySelectorAll('#mmTambemOpcoes input:checked')].map(i => i.value)));
    $('mmPrevia').addEventListener('click', verPrevia);
    document.querySelectorAll('input[data-logo]').forEach(inp => inp.addEventListener('change', () => escolherLogo(inp)));
    document.querySelectorAll('[data-tirar]').forEach(b => b.addEventListener('click', () => { logos[b.getAttribute('data-tirar')] = null; salvarCabecalho(); }));
    $('mmRodapeSalvar').addEventListener('click', salvarCabecalho);
    $('mmCabDe').addEventListener('change', () => { cabAlvo = $('mmCabDe').value; mostrarCabecalho(); });
    $('mmCabCopiar').addEventListener('click', () => {
      logos[1] = cabPessoal.logo1; logos[2] = cabPessoal.logo2; $('mmRodape').value = cabPessoal.rodape || '';
      salvarCabecalho();
    });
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
    ['mmItens', 'mmDocs'].forEach(id => $(id).addEventListener('click', ev => {
      const mv = ev.target.closest('[data-mover]');
      if (mv) { moverTodas(mv.getAttribute('data-mover')); return; }
      const ed = ev.target.closest('[data-editar]');
      const ap = ev.target.closest('[data-apagar]');
      const cr = ev.target.closest('[data-criar]');
      if (ed) editar(ed.getAttribute('data-editar'));
      if (ap) apagar(ap.getAttribute('data-apagar'));
      if (cr) editar(null, cr.getAttribute('data-criar'));
    }));
  }

  // ---- página própria (no lugar do pop-up), com abas e o "voltar" do navegador ----
  const ABAS = ['modelos', 'comunidades', 'perfil'];
  let abaAtual = 'modelos';
  let carregou = false;
  function abrir(aba) {
    if (location.hash.replace('#', '') !== (aba || 'modelos')) location.hash = aba || 'modelos';
    else mostrarPagina();
  }
  function fechar() {
    if (ABAS.includes(location.hash.replace('#', '')) || location.hash === '#editar') history.replaceState(null, '', location.pathname + location.search);
    esconderPagina();
  }
  function mostrarPagina() {
    const h = location.hash.replace('#', '');
    if (h === 'editar' && $('mmEditor').hidden) { location.replace('#modelos'); return; }
    const pag = $('mmPagina');
    if (pag.hidden) { pag.hidden = false; document.body.classList.add('mm-aberta'); if (!carregou) { carregou = true; carregar(); } else carregar(); }
    if (ABAS.includes(h)) mostrarAba(h);
  }
  function esconderPagina() {
    $('mmPagina').hidden = true;
    document.body.classList.remove('mm-aberta');
    if (window.carregarReceitas) window.carregarReceitas();
    if (window.carregarDocs) window.carregarDocs();
  }
  function mostrarAba(aba) {
    abaAtual = aba;
    $('mmEditor').hidden = true;
    $('mmAbas').classList.remove('escondida');
    document.querySelectorAll('#mmPagina [data-sec]').forEach(sec => { sec.hidden = sec.getAttribute('data-sec') !== aba; });
    document.querySelectorAll('#mmAbas [data-aba]').forEach(b => b.setAttribute('aria-selected', String(b.getAttribute('data-aba') === aba)));
    $('mmTitulo').textContent = 'Modelos e comunidades';
    $('mmFechar').textContent = '← Receitas';
    $('mmPagina').scrollTop = 0;
  }
  window.addEventListener('hashchange', () => {
    const h = location.hash.replace('#', '');
    if (ABAS.includes(h) || h === 'editar') mostrarPagina();
    else if (!$('mmPagina').hidden) esconderPagina();
  });
  function mostrarLista() {
    // volta do editor para a aba de modelos (pelo histórico, para o "voltar" do celular funcionar)
    if (location.hash === '#editar') history.back();
    else mostrarAba('modelos');
  }

  async function carregar() {
    $('mmItens').innerHTML = '<div class="list-empty">Carregando…</div>';
    try {
      const r = await chamar('listarMeusModelos');
      modelos = r.modelos || [];
      documentos = r.documentos || [];
      pastas = r.pastas || [];
      adminSina = !!r.adminSina;
      podeCriar = !!(r.podeCriar || r.adminSina);
      meuEmail = r.eu || '';
      compartilha = !!r.compartilha;
      cabPessoal = { logo1: (r.cabecalho && r.cabecalho.logo1) || null, logo2: (r.cabecalho && r.cabecalho.logo2) || null, rodape: (r.cabecalho && r.cabecalho.rodape) || '' };
      cabsCom = r.cabecalhosComunidades || {};
      mostrarCabecalho();
      desenharLista();
      desenharPessoas();
    } catch (e) {
      $('mmItens').innerHTML = '<div class="list-empty">⚠️ ' + escapeHtml(msgErro(e)) + '</div>';
    }
  }

  function selos(m) {
    return (m.exigeCPF ? '<span class="req-badge">CPF</span>' : '') + (m.exigeEnd ? '<span class="req-badge end">END</span>' : '') +
      ((m.comunidades && m.comunidades.length) ? m.comunidades.map((n, i) => '<span class="req-badge pasta cor-' + escapeHtml(corDa({ cor: (m.cores || [])[i] })) + '">' + escapeHtml(n) + '</span>').join('')
        : (m.pasta ? '<span class="req-badge pasta">' + escapeHtml(m.pasta) + '</span>' : '<span class="req-badge meu">MEU</span>'));
  }
  function linhaModelo(m) {
    return `
        <div class="mm-item">
          <span class="mm-nome">${escapeHtml(m.nome)}${selos(m)}</span>
          <button type="button" data-editar="${escapeHtml(m.id)}">${m.podeEditar ? 'Editar' : 'Ver'}</button>
          ${m.podeEditar ? `<button type="button" class="mm-apagar" data-apagar="${escapeHtml(m.id)}">Apagar</button>` : ''}
        </div>`;
  }

  // o modelo pode estar em várias comunidades: no "Todas" aparece uma vez só (na primeira);
  // filtrando por uma comunidade, aparece tudo o que está nela
  function naComunidade(m, id) { return (m.comunidadeIds || (m.pastaId ? [m.pastaId] : [])).includes(id); }
  function primeiraComunidade(m) { return (m.comunidadeIds && m.comunidadeIds[0]) || m.pastaId || null; }
  function desenharLista() {
    const receitas = modelos.filter(m => !m.chave);
    const minhas = receitas.filter(m => !m.pastaId);
    $('mmDocs').innerHTML = documentos.map(d => {
      const doMesmo = modelos.filter(x => x.chave === d.chave);
      if (!doMesmo.length) return `
        <div class="mm-item">
          <span class="mm-nome mm-falta">${escapeHtml(d.nome)} · sem modelo</span>
          <button type="button" data-criar="${escapeHtml(d.chave)}">Criar</button>
        </div>`;
      return doMesmo.map(m => linhaModelo(Object.assign({}, m, { nome: d.nome }))).join('');
    }).join('');
    // filtros: Todas / Minhas / cada pasta, e a busca pelo nome
    if (filtro !== 'todas' && filtro !== 'minhas' && !pastas.some(p => p.id === filtro)) filtro = 'todas';
    const opcoes = [['todas', 'Todas', receitas.length], ['minhas', 'Minhas', minhas.length]]
      .concat(pastas.map(p => [p.id, p.nome, receitas.filter(m => naComunidade(m, p.id)).length, corDa(p)]));
    $('mmFiltros').innerHTML = opcoes.length > 2 || minhas.length !== receitas.length
      ? opcoes.map(([v, t, n, cor]) => `<button type="button" data-filtro="${escapeHtml(v)}" aria-pressed="${v === filtro}">${cor ? '<span class="mm-ponto cor-' + escapeHtml(cor) + '"></span> ' : ''}${escapeHtml(t)} · ${n}</button>`).join('')
      : '';
    const q = normaliza($('mmBusca').value);
    const casa = m => !q || normaliza(m.nome).includes(q);
    const grupos = [{ id: 'minhas', titulo: 'Minhas receitas', dica: 'só você vê', itens: minhas, vazio: 'Você ainda não criou nenhuma receita sua. Toque em "+ Nova receita".' }]
      .concat(pastas.map(p => ({ id: p.id, cor: corDa(p), titulo: p.nome, dica: PAPEL_TXT[p.papel] || '', itens: receitas.filter(m => filtro === p.id ? naComunidade(m, p.id) : primeiraComunidade(m) === p.id), vazio: 'Nenhuma receita nesta comunidade ainda.' })))
      .filter(g => filtro === 'todas' || g.id === filtro);
    const html = grupos.map(g => {
      const itens = g.itens.filter(casa);
      if (q && !itens.length) return '';
      return `
      <div class="mm-grupo">
        <div class="mm-grupo-tit">${g.cor ? '<span class="mm-ponto cor-' + escapeHtml(g.cor) + '"></span>' : ''}${escapeHtml(g.titulo)} <span class="tiny">${escapeHtml(g.dica)} · ${g.itens.length}</span></div>
        <div class="mm-itens">${itens.length ? itens.map(linhaModelo).join('') : '<div class="list-empty">' + g.vazio + '</div>'}</div>
      </div>`;
    }).join('');
    $('mmItens').innerHTML = html || '<div class="list-empty" style="margin-top:12px">Nenhum modelo com esse nome.</div>';
    desenharPastas();
  }
  function normaliza(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }

  // ---- aba Comunidades: um cartão por comunidade; quem administra abre "Pessoas" ali mesmo ----
  function iniciais(nome) {
    const ps = String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ')
      .split(/\s+/).filter(w => w && !/^(de|da|do|das|dos|e)$/i.test(w));
    return ((ps[0] || '?')[0] + (ps[1] ? ps[1][0] : (ps[0] || '').slice(1, 2))).toUpperCase();
  }
  function corDe(txt) {
    let h = 0;
    for (const c of String(txt || '')) h = (h * 31 + c.charCodeAt(0)) % 360;
    return document.body.classList.contains('dark')
      ? `background:hsl(${h} 45% 26%);color:hsl(${h} 80% 86%)`
      : `background:hsl(${h} 80% 93%);color:hsl(${h} 55% 32%)`;
  }
  const abertasPessoas = new Set();
  function desenharPastas() {
    $('mmNovaCom').hidden = !podeCriar || !$('mmNovaComCaixa').hidden;
    const temMinhas = modelos.some(m => !m.pastaId);
    $('mmPastasLista').innerHTML = pastas.length ? pastas.map(p => {
      const n = modelos.filter(m => naComunidade(m, p.id)).length;
      const info = [n === 1 ? '1 modelo' : n + ' modelos'];
      if (p.pessoas != null) info.unshift(p.pessoas === 1 ? '1 pessoa' : p.pessoas + ' pessoas');
      const admin = p.papel === 'admin';
      const aberta = admin && abertasPessoas.has(p.id);
      return `<div class="mm-com" data-pasta="${escapeHtml(p.id)}">
        <div class="mm-com-cab">
          <span class="mm-avatar cor-${escapeHtml(corDa(p))}" aria-hidden="true">${escapeHtml(iniciais(p.nome))}</span>
          <div class="mm-com-info"><b>${escapeHtml(p.nome)}</b>
            <span class="tiny"><span class="mm-papel">${escapeHtml(PAPEL_NOME[p.papel] || '')}</span>${escapeHtml(info.join(' · '))}</span></div>
        </div>
        <div class="mm-com-acoes">
          <button type="button" class="btn-inline btn-ghost btn-mini" data-ver-pasta="${escapeHtml(p.id)}">Ver modelos</button>
          ${admin ? `<button type="button" class="btn-inline btn-ghost btn-mini" data-pessoas="${escapeHtml(p.id)}" aria-expanded="${aberta}">${aberta ? 'Fechar pessoas' : 'Pessoas e convites'}</button>` : ''}
          ${podeEditarPasta(p) && temMinhas ? `<button type="button" class="btn-inline btn-ghost btn-mini" data-mover="${escapeHtml(p.id)}">Mover as minhas para cá</button>` : ''}
          ${admin ? `<button type="button" class="btn-inline btn-ghost btn-mini" data-cab="${escapeHtml(p.id)}">Logos e rodapé</button>` : ''}
          ${admin ? `<button type="button" class="btn-inline btn-ghost btn-mini" data-painel="cor" data-id="${escapeHtml(p.id)}" aria-expanded="${painelAberto(p.id) === 'cor'}"><span class="mm-ponto cor-${escapeHtml(corDa(p))}"></span> Cor da tag</button>` : ''}
          ${admin ? `<button type="button" class="btn-inline btn-ghost btn-mini mm-btn-perigo" data-painel="excluir" data-id="${escapeHtml(p.id)}" aria-expanded="${painelAberto(p.id) === 'excluir'}">Excluir</button>` : ''}
        </div>
        ${admin && painelAberto(p.id) === 'cor' ? painelCor(p) : ''}
        ${admin && painelAberto(p.id) === 'excluir' ? painelExcluir(p) : ''}
        ${admin ? `<div class="mm-com-pessoas"${aberta ? '' : ' hidden'}>
          <div class="mm-lista-pessoas"><div class="list-empty">Carregando…</div></div>
          <div class="mm-convite">
            <input type="email" class="input" placeholder="E-mail de quem você quer chamar" aria-label="E-mail para convidar">
            <select class="input" aria-label="Papel">${['membro', 'editor', 'admin'].map(v => `<option value="${v}">${PAPEL_NOME[v]}</option>`).join('')}</select>
            <button type="button" class="btn-inline btn-primary btn-mini" data-add="1">Convidar</button>
          </div>
          <div class="tiny">A pessoa entra com a conta da Sina desse e-mail e já vê os modelos da comunidade.</div>
          <div class="tiny mm-pessoas-msg"></div>
        </div>` : ''}
      </div>`;
    }).join('') : `<div class="list-empty" style="margin-top:14px">Você ainda não está em nenhuma comunidade.${podeCriar ? ' Crie uma para o seu grupo ou peça para alguém te convidar.' : ' Peça para quem administra a comunidade do seu grupo te convidar.'}</div>`;
    pastas.forEach(p => { if (p.papel === 'admin' && abertasPessoas.has(p.id)) carregarPessoas(p.id); });
  }
  // ---- ajustes da comunidade (quem administra): cor da tag e excluir ----
  const CORES = [['verde', 'Verde'], ['azul', 'Azul'], ['roxo', 'Roxo'], ['rosa', 'Rosa'], ['vermelho', 'Vermelho'], ['laranja', 'Laranja'], ['amarelo', 'Amarelo'], ['cinza', 'Cinza']];
  function corDa(p) { return p && CORES.some(c => c[0] === p.cor) ? p.cor : 'verde'; }
  // um painel por vez em cada cartão: 'cor' ou 'excluir'
  const paineis = new Map();
  const painelAberto = id => paineis.get(id) || null;
  const corEscolhida = new Map(); // cor marcada e ainda não salva
  const abertosAjustes = { delete: id => { paineis.delete(id); corEscolhida.delete(id); } };
  function resumoExclusao(p) {
    const origem = modelos.filter(m => m.pastaId === p.id);
    const soAqui = origem.filter(m => !(m.tambemEm || []).some(id => id !== p.id));
    return {
      soAqui: soAqui.length,
      emOutras: origem.length - soAqui.length,
      deFora: modelos.filter(m => m.pastaId !== p.id && (m.tambemEm || []).includes(p.id)).length
    };
  }
  const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
  function painelCor(p) {
    const atual = corDa(p);
    const marcada = corEscolhida.get(p.id) || atual;
    return `<div class="mm-com-ajustes">
      <div class="mm-aj-tit">Cor da tag</div>
      <div class="mm-cores" role="radiogroup" aria-label="Cor da tag">${CORES.map(([c, n]) =>
        `<button type="button" class="mm-cor cor-${c}" data-cor="${c}" role="radio" aria-checked="${marcada === c}" aria-pressed="${marcada === c}" title="${n}" aria-label="${n}"></button>`).join('')}</div>
      <div class="mm-cor-previa">Fica assim: <span class="req-badge pasta cor-${escapeHtml(marcada)}">${escapeHtml(p.nome)}</span></div>
      <div class="actions" style="margin-top:10px">
        <button type="button" class="btn-inline btn-primary btn-mini" data-salvar-cor="${escapeHtml(p.id)}"${marcada === atual ? ' disabled' : ''}>Salvar cor</button>
        <button type="button" class="btn-inline btn-ghost btn-mini" data-painel="cor" data-id="${escapeHtml(p.id)}">Cancelar</button>
      </div>
      <div class="tiny mm-erro-txt mm-aj-msg"></div>
    </div>`;
  }
  function painelExcluir(p) {
    const r = resumoExclusao(p);
    const itens = [];
    if (r.emOutras) itens.push(`${plural(r.emOutras, 'modelo que também está em outra comunidade continua', 'modelos que também estão em outra comunidade continuam')} lá.`);
    if (r.deFora) itens.push(`${plural(r.deFora, 'modelo de outra comunidade deixa', 'modelos de outras comunidades deixam')} de aparecer aqui (${r.deFora === 1 ? 'continua na comunidade dele' : 'continuam na comunidade deles'}).`);
    if (p.pessoas) itens.push(`${plural(p.pessoas, 'pessoa sai', 'pessoas saem')} da comunidade. Quem só entrava nas receitas por ela perde o acesso.`);
    return `<div class="mm-com-ajustes">
      <div class="mm-perigo">
        <div class="mm-aj-tit">Excluir a comunidade ${escapeHtml(p.nome)}</div>
        ${r.soAqui ? `<label class="mm-guardar"><input type="checkbox" data-guardar checked> Guardar em Minhas receitas ${plural(r.soAqui, 'o modelo que só está', 'os ' + r.soAqui + ' modelos que só estão').replace(/^\d+ /, '')} aqui (sem isso, ${r.soAqui === 1 ? 'ele é apagado' : 'eles são apagados'})</label>` : ''}
        ${itens.length ? '<ul>' + itens.map(t => '<li>' + escapeHtml(t) + '</li>').join('') + '</ul>' : ''}
        <div class="actions" style="margin-top:6px">
          <button type="button" class="btn-inline btn-perigo btn-mini" data-excluir="${escapeHtml(p.id)}">Excluir comunidade</button>
          <button type="button" class="btn-inline btn-ghost btn-mini" data-painel="excluir" data-id="${escapeHtml(p.id)}">Cancelar</button>
        </div>
        <div class="tiny mm-erro-txt mm-aj-msg"></div>
      </div>
    </div>`;
  }
  async function salvarCor(pastaId, btn) {
    const p = pastas.find(x => x.id === pastaId);
    const cor = corEscolhida.get(pastaId);
    if (!p || !cor || cor === corDa(p)) return;
    const antes = p.cor;
    btn.disabled = true; btn.textContent = 'Salvando…';
    try {
      await chamar('corComunidade', { pastaId, cor });
      p.cor = cor; abertosAjustes.delete(pastaId);
      toast('Cor salva');
      await carregar();
      if (window.carregarReceitas) window.carregarReceitas();
    } catch (e) {
      p.cor = antes; btn.disabled = false; btn.textContent = 'Salvar cor';
      const msg = caixaPasta(pastaId) && caixaPasta(pastaId).querySelector('.mm-aj-msg');
      if (msg) msg.textContent = msgErro(e); else toast(msgErro(e));
    }
  }
  async function excluirComunidade(pastaId, btn) {
    const p = pastas.find(x => x.id === pastaId);
    if (!p) return;
    const caixa = caixaPasta(pastaId);
    const marca = caixa && caixa.querySelector('[data-guardar]');
    const guardar = !marca || marca.checked;
    const r = resumoExclusao(p);
    const aviso = 'Excluir a comunidade "' + p.nome + '"? Não dá para desfazer.' +
      (r.soAqui ? '\n\n' + plural(r.soAqui, 'modelo só daqui', 'modelos só daqui') + (guardar ? ' vão para Minhas receitas.' : ' serão APAGADOS.') : '');
    if (!window.confirm(aviso)) return;
    btn.disabled = true;
    try {
      const res = await chamar('excluirComunidade', { pastaId, guardar });
      abertosAjustes.delete(pastaId); abertasPessoas.delete(pastaId);
      if (filtro === pastaId) filtro = 'todas';
      const partes = [];
      if (res.guardados) partes.push(plural(res.guardados, 'modelo foi', 'modelos foram') + ' para Minhas receitas');
      if (res.ficaram) partes.push(plural(res.ficaram, 'continua', 'continuam') + ' em outra comunidade');
      if (res.apagados) partes.push(plural(res.apagados, 'apagado', 'apagados'));
      toast('Comunidade excluída' + (partes.length ? ': ' + partes.join(', ') : ''));
      await carregar();
      if (window.carregarReceitas) window.carregarReceitas();
      if (window.carregarDocs) window.carregarDocs();
    } catch (e) {
      btn.disabled = false;
      const msg = caixa && caixa.querySelector('.mm-aj-msg');
      if (msg) msg.textContent = msgErro(e); else toast(msgErro(e));
    }
  }
  function abrirPessoas(id) {
    if (abertasPessoas.has(id)) abertasPessoas.delete(id); else abertasPessoas.add(id);
    desenharPastas();
  }
  function desenharPessoas() { desenharPastas(); }
  function caixaPasta(id) { return document.querySelector('.mm-com[data-pasta="' + CSS.escape(id) + '"]'); }
  async function carregarPessoas(pastaId) {
    const caixa = caixaPasta(pastaId);
    if (!caixa) return;
    const alvo = caixa.querySelector('.mm-lista-pessoas');
    if (!alvo) return;
    const eu = meuEmail;
    try {
      const r = await chamar('listarMembros', pastaId);
      const ms = r.membros || [];
      const p = pastas.find(x => x.id === pastaId);
      if (p && p.pessoas !== ms.length) { p.pessoas = ms.length; const t = caixa.querySelector('.mm-com-info .tiny'); if (t) { const n = modelos.filter(m => naComunidade(m, pastaId)).length; t.innerHTML = '<span class="mm-papel">' + escapeHtml(PAPEL_NOME[p.papel] || '') + '</span>' + escapeHtml((ms.length === 1 ? '1 pessoa' : ms.length + ' pessoas') + ' · ' + (n === 1 ? '1 modelo' : n + ' modelos')); } }
      alvo.innerHTML = ms.map(m => `
        <div class="mm-pessoa" data-email="${escapeHtml(m.email)}">
          <span class="mm-avatar peq" style="${corDe(m.email)}" aria-hidden="true">${escapeHtml(m.email.slice(0, 1).toUpperCase())}</span>
          <span class="mm-email">${escapeHtml(m.email)}${m.email === eu ? ' <span class="mm-voce">(você)</span>' : ''}</span>
          <select class="input" aria-label="Papel de ${escapeHtml(m.email)}">${['membro', 'editor', 'admin'].map(v => `<option value="${v}"${v === m.papel ? ' selected' : ''}>${PAPEL_NOME[v]}</option>`).join('')}</select>
          <button type="button" class="mm-x" data-tirar-pessoa="1" title="Tirar da comunidade" aria-label="Tirar ${escapeHtml(m.email)} da comunidade">×</button>
        </div>`).join('') || '<div class="list-empty">Ninguém ainda.</div>';
    } catch (e) { alvo.innerHTML = '<div class="list-empty">⚠️ ' + escapeHtml(msgErro(e)) + '</div>'; }
  }
  async function acaoPessoas(ev) {
    const caixa = ev.target.closest('.mm-com[data-pasta]');
    if (!caixa || !caixa.querySelector('.mm-com-pessoas')) return;
    const pastaId = caixa.getAttribute('data-pasta');
    const msg = caixa.querySelector('.mm-pessoas-msg');
    try {
      if (ev.type === 'click' && ev.target.closest('[data-add]')) {
        const email = caixa.querySelector('.mm-convite input').value.trim();
        const papel = caixa.querySelector('.mm-convite select').value;
        await chamar('salvarMembro', { pastaId, email, papel });
        caixa.querySelector('.mm-convite input').value = '';
        msg.textContent = email + ' entrou como ' + PAPEL_NOME[papel] + '.';
      } else if (ev.type === 'click' && ev.target.closest('[data-tirar-pessoa]')) {
        const email = ev.target.closest('.mm-pessoa').getAttribute('data-email');
        if (!window.confirm('Tirar ' + email + ' da comunidade?')) return;
        await chamar('tirarMembro', { pastaId, email });
        msg.textContent = email + ' saiu da comunidade.';
      } else if (ev.type === 'change' && ev.target.closest('.mm-pessoa select')) {
        const email = ev.target.closest('.mm-pessoa').getAttribute('data-email');
        await chamar('salvarMembro', { pastaId, email, papel: ev.target.value });
        msg.textContent = email + ' agora é ' + PAPEL_NOME[ev.target.value] + '.';
      } else return;
      carregarPessoas(pastaId);
    } catch (e) { msg.textContent = msgErro(e); carregarPessoas(pastaId); }
  }
  function fecharNovaCom() {
    $('mmNovaComCaixa').hidden = true;
    $('mmNovaPasta').value = '';
    $('mmNovaPastaMsg').textContent = '';
    $('mmNovaCom').hidden = !podeCriar;
  }
  async function criarPasta() {
    const b = $('mmCriarPasta');
    if (b.disabled) return;
    b.disabled = true;
    try {
      const r = await chamar('criarPasta', $('mmNovaPasta').value);
      toast('Comunidade criada');
      fecharNovaCom();
      if (r && r.id) abertasPessoas.add(r.id);
      await carregar();
    } catch (e) { $('mmNovaPastaMsg').textContent = msgErro(e); }
    finally { b.disabled = false; }
  }
  async function moverTodas(pastaId) {
    const p = pastas.find(x => x.id === pastaId);
    if (!p || !window.confirm('Mover todos os seus modelos (receitas e documentos) para a comunidade ' + p.nome + '? Todo mundo da comunidade vai ver e usar.')) return;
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
        .map(p => '<option value="' + escapeHtml(p.id) + '">Comunidade ' + escapeHtml(p.nome) + ' (todos dela veem)</option>').join('') +
      (m && m.pastaId && !pastaDoModelo ? '<option value="' + escapeHtml(m.pastaId) + '">Outra comunidade (de origem)</option>' : '');
    $('mmDestino').value = destino;
    $('mmCampoDestino').style.display = (editaveis.length || (m && m.pastaId)) ? '' : 'none';
    const soVer = !!(m && !m.podeEditar);
    $('mmDestino').disabled = soVer;
    $('mmDestinoDica').textContent = soVer ? 'Só editores da comunidade mudam este modelo. Você pode ver o PDF de exemplo.' : '';
    $('mmSalvar').style.display = soVer ? 'none' : '';
    desenharTambem(m ? (m.tambemEm || []) : []);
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
    document.querySelectorAll('#mmPagina [data-sec]').forEach(sec => { sec.hidden = true; });
    $('mmAbas').classList.add('escondida');
    $('mmEditor').hidden = false;
    $('mmTitulo').textContent = $('mmEdTitulo').textContent;
    $('mmFechar').textContent = '← Modelos';
    $('mmPagina').scrollTop = 0;
    if (location.hash !== '#editar') location.hash = 'editar';
    setTimeout(() => $('mmNome').focus(), 50);
  }

  // "Também aparece em": outras comunidades (além da de origem) em que o modelo entra.
  // Editor na origem marca e desmarca as comunidades em que também é editor; quem só é
  // editor numa comunidade em que o modelo já está pode tirá-lo de lá.
  function desenharTambem(marcadas) {
    const caixa = $('mmTambem');
    const m = editando ? modelos.find(x => x.id === editando) : null;
    const editaOrigem = !m || m.podeEditar;
    const origem = editaOrigem ? $('mmDestino').value : (m.pastaId || '');
    const sel = new Set(marcadas);
    const ops = !compartilha || !origem ? [] : pastas.filter(p => p.id !== origem && (podeEditarPasta(p) || sel.has(p.id)))
      .map(p => ({ p, on: sel.has(p.id), pode: podeEditarPasta(p) && (editaOrigem || sel.has(p.id)) }))
      .filter(o => o.pode || o.on);
    caixa.hidden = !ops.length;
    $('mmTambemOpcoes').innerHTML = ops.map(o => `<label><input type="checkbox" value="${escapeHtml(o.p.id)}"${o.on ? ' checked' : ''}${o.pode ? '' : ' disabled'}>${escapeHtml(o.p.nome)}</label>`).join('');
    $('mmTambemSalvar').hidden = editaOrigem || !ops.some(o => o.pode);
  }
  function tambemMarcadas() {
    if ($('mmTambem').hidden) return undefined;
    return [...document.querySelectorAll('#mmTambemOpcoes input:checked')].map(i => i.value);
  }
  function mostrarAvisos(avisos) {
    if (!avisos || !avisos.length) return;
    $('mmAvisos').innerHTML = avisos.map(a => '<div>' + escapeHtml(a) + '</div>').join('');
    toast(avisos[0]);
  }
  async function salvarSoComunidades() {
    const marcadas = tambemMarcadas() || [];
    return comBotao($('mmTambemSalvar'), 'Salvando…', async () => {
      try {
        $('mmErro').textContent = '';
        const r = await chamar('comunidadesDoModelo', { id: editando, tambemEm: marcadas });
        toast('Comunidades salvas');
        await carregar();
        mostrarAvisos(r && r.avisos);
        mostrarLista();
        if (window.carregarReceitas) window.carregarReceitas();
        if (window.carregarDocs) window.carregarDocs();
      } catch (e) { $('mmErro').textContent = msgErro(e); }
    });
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
      pastaId: $('mmDestino').value || null,
      tambemEm: tambemMarcadas()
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
        const res = await chamar('salvarModelo', r);
        toast('Modelo salvo');
        await carregar();
        mostrarAvisos(res && res.avisos);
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

  // ---- aba Cabeçalho: da conta ou de uma comunidade que a pessoa administra ----
  function mostrarCabecalho() {
    const admins = pastas.filter(p => p.papel === 'admin');
    if (cabAlvo && !admins.some(p => p.id === cabAlvo)) cabAlvo = '';
    $('mmCabDeCampo').hidden = !admins.length;
    $('mmCabDe').innerHTML = '<option value="">Minhas receitas (só os seus modelos)</option>' +
      admins.map(p => '<option value="' + escapeHtml(p.id) + '">Comunidade ' + escapeHtml(p.nome) + '</option>').join('');
    $('mmCabDe').value = cabAlvo;
    const c = cabAlvo ? (cabsCom[cabAlvo] || { logo1: null, logo2: null, rodape: '' }) : cabPessoal;
    logos[1] = c.logo1 || null; logos[2] = c.logo2 || null;
    $('mmRodape').value = c.rodape || '';
    const p = pastas.find(x => x.id === cabAlvo);
    $('mmCabExplica').textContent = p
      ? 'Vale para os PDFs dos modelos da comunidade ' + p.nome + ', para qualquer pessoa que gere. Enquanto ela não tiver logo nem rodapé, os PDFs saem com o cabeçalho de quem gera. Até 2 imagens (PNG ou JPG), uma à esquerda e outra à direita; os dados do paciente e a data ficam ao lado delas.'
      : 'Vale para os PDFs dos seus modelos (Minhas receitas). Os modelos de uma comunidade saem com o cabeçalho da comunidade. Até 2 imagens (PNG ou JPG), uma à esquerda e outra à direita; os dados do paciente e a data ficam ao lado delas.';
    $('mmCabCopiar').hidden = !cabAlvo || !(cabPessoal.logo1 || cabPessoal.logo2 || cabPessoal.rodape);
    $('mmLogoMsg').textContent = '';
    desenharLogos();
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
      const c = { logo1: logos[1], logo2: logos[2], rodape: $('mmRodape').value };
      if (cabAlvo) {
        await chamar('salvarCabecalhoComunidade', Object.assign({ pastaId: cabAlvo }, c));
        cabsCom[cabAlvo] = c;
      } else {
        await chamar('salvarCabecalho', c);
        cabPessoal = c;
      }
      desenharLogos();
      $('mmLogoMsg').textContent = 'Salvo.';
    } catch (e) {
      $('mmLogoMsg').textContent = msgErro(e);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar);
  else montar();
})();
