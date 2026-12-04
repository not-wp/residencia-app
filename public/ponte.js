// =============================================================================
// Ponte entre o app (feito para o Apps Script) e a plataforma.
//  - imita google.script.run: cada chamada vira POST /api/rpc com o token da sessão
//  - tela de login (Supabase Auth, e-mail e senha; cadastro só por convite)
//  - card "Conta" em Ajustes: sair, importar dados da planilha, convidar amigos (admin)
// Carregado no <head>, antes do script do app.
// =============================================================================
(function () {
  'use strict';

  let sb = null;
  let jaPediuSenha = false;
  let liberar;
  const pronto = new Promise(r => { liberar = r; });
  let liberado = false;

  // ---------------------------------------------------------------------------
  // google.script.run
  // ---------------------------------------------------------------------------
  async function tokenAtual() {
    await pronto;
    const { data } = await sb.auth.getSession();
    return data && data.session ? data.session.access_token : '';
  }

  // ---------------------------------------------------------------------------
  // Modo demonstração (tutorial): as leituras respondem com um histórico
  // fictício; nada é gravado. As datas são deslocadas para "hoje".
  // ---------------------------------------------------------------------------
  const demo = { ativo: false, dados: null };
  function deslocarDatas(obj, dias) {
    if (!dias) return obj;
    const ms = dias * 86400000;
    const pad = n => String(n).padStart(2, '0');
    const fmtIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const base = new Date();
    function str(v) {
      let m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) return fmtIso(new Date(new Date(+m[1], +m[2] - 1, +m[3]).getTime() + ms));
      if (/^\d{4}-\d{2}-\d{2}T/.test(v)) { const d = new Date(v); return isNaN(d) ? v : new Date(d.getTime() + ms).toISOString(); }
      m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (m) { const d = new Date(new Date(+m[3], +m[2] - 1, +m[1]).getTime() + ms); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; }
      m = v.match(/^(\d{2})\/(\d{2})$/);
      if (m) {
        let d = new Date(base.getFullYear(), +m[2] - 1, +m[1]);
        if (d - base > 200 * 86400000) d = new Date(base.getFullYear() - 1, +m[2] - 1, +m[1]);
        d = new Date(d.getTime() + ms);
        return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
      }
      return v;
    }
    (function andar(o) {
      if (Array.isArray(o)) { o.forEach((v, i) => { if (typeof v === 'string') o[i] = str(v); else if (v && typeof v === 'object') andar(v); }); return; }
      Object.keys(o).forEach(k => {
        const v = o[k];
        if (typeof v === 'string') o[k] = str(v);
        else if (typeof v === 'number' && k === 'ts' && v > 1.5e12) o[k] = v + ms;
        else if (v && typeof v === 'object') andar(v);
      });
    })(obj);
    return obj;
  }
  async function carregarDemo() {
    if (demo.dados) return;
    const r = await fetch('/tutorial-demo.json', { cache: 'no-store' });
    const d = await r.json();
    const hoje = new Date(Date.now() - 4 * 3600e3); // dia de estudo vira às 4h
    const [a, m, dd] = String(d.geradoEm).split('-').map(Number);
    const ger = new Date(a, m - 1, dd);
    const alvo = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
    const dias = Math.round((alvo - ger) / 86400000);
    demo.dados = deslocarDatas(d.respostas, dias);
  }
  function respostaDemo(fn, args) {
    if (!demo.dados) return undefined;
    let chave = fn;
    if (fn === 'apiGetRevisaoRelampago' && args && args[0] && Number(args[0].offsetDias) > 0) chave = 'apiGetRevisaoRelampago_ontem';
    const r = demo.dados[chave];
    return r === undefined ? undefined : JSON.parse(JSON.stringify(r));
  }
  window.SinaDemo = {
    async ligar() { await carregarDemo(); demo.ativo = true; },
    desligar() { demo.ativo = false; },
    get ativo() { return demo.ativo; }
  };

  async function chamar(fn, args) {
    if (demo.ativo) {
      const r = respostaDemo(fn, args);
      if (r !== undefined) return r;
      if (!/^api(Get|List|Dashboard|Chart|Plan)/.test(fn)) throw new Error('Modo demonstração: nada é salvo.');
    }
    const token = await tokenAtual();
    let r;
    try {
      r = await fetch('/api/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ fn, args })
      });
    } catch (e) {
      throw new Error('Sem conexão com o servidor.');
    }
    let corpo = null;
    try { corpo = await r.json(); } catch (e) { corpo = null; }
    if (r.status === 401) {
      mostrarLogin('Sua sessão expirou. Entre de novo.');
      throw new Error('Sessão expirada.');
    }
    if (!r.ok || !corpo || corpo.erro) {
      throw new Error((corpo && corpo.erro) || ('Erro do servidor (' + r.status + ')'));
    }
    return corpo.resultado;
  }

  function criarRunner() {
    let ok = null;
    let falha = null;
    let userObj;
    const px = new Proxy({}, {
      get(_, nome) {
        if (nome === 'withSuccessHandler') return f => { ok = f; return px; };
        if (nome === 'withFailureHandler') return f => { falha = f; return px; };
        if (nome === 'withUserObject') return o => { userObj = o; return px; };
        if (typeof nome !== 'string' || nome === 'then') return undefined;
        return function () {
          const args = Array.prototype.slice.call(arguments);
          const o = ok, f = falha, u = userObj;
          chamar(nome, args).then(
            res => { if (o) o(res, u); },
            err => { if (f) f(err, u); else console.error(nome, err); }
          );
        };
      }
    });
    return px;
  }

  window.google = window.google || {};
  window.google.script = {
    get run() { return criarRunner(); },
    url: {
      getLocation(cb) {
        const p = {};
        const ps = {};
        new URLSearchParams(location.search).forEach((v, k) => { p[k] = v; (ps[k] = ps[k] || []).push(v); });
        cb({ parameter: p, parameters: ps, hash: location.hash.replace(/^#/, '') });
      }
    },
    host: { setHeight() {}, setWidth() {}, close() {} }
  };

  // ---------------------------------------------------------------------------
  // Tela de login
  // ---------------------------------------------------------------------------
  const CSS = `
  #pl-login{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;
    background:var(--paper, #f6f3ee);padding:20px;font-family:'Plus Jakarta Sans',system-ui,sans-serif}
  #pl-login.oculto{display:none}
  #pl-login .pl-card{width:100%;max-width:380px;background:var(--surface,#fff);border:1px solid var(--line,#e5e0d8);
    border-radius:18px;padding:28px 26px;box-shadow:0 20px 60px rgba(0,0,0,.12);color:var(--ink,#1d2430)}
  #pl-login .pl-logo{height:38px;width:auto;display:block;margin:0 0 10px 0}
  #pl-login .pl-logo-escuro{display:none}
  :root[data-theme="dark"] #pl-login .pl-logo-claro{display:none}
  :root[data-theme="dark"] #pl-login .pl-logo-escuro{display:block}
  #pl-login p.pl-sub{margin:0 0 18px;color:var(--ink-faint,#7a8190);font-size:.88rem}
  #pl-login .pl-abas{display:flex;gap:6px;margin-bottom:16px;background:var(--surface-alt,#f1ede6);border-radius:10px;padding:4px}
  #pl-login .pl-abas button{flex:1;border:0;background:none;padding:8px;border-radius:8px;font:inherit;font-weight:700;
    color:var(--ink-faint,#7a8190);cursor:pointer}
  #pl-login .pl-abas button.ativa{background:var(--surface,#fff);color:var(--ink,#1d2430);box-shadow:0 1px 3px rgba(0,0,0,.08)}
  #pl-login label{display:block;font-size:.78rem;font-weight:700;margin:10px 0 4px;color:var(--ink-soft,#4a5260)}
  #pl-login input{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--line,#ddd6cc);border-radius:10px;
    font:inherit;background:var(--surface,#fff);color:var(--ink,#1d2430)}
  #pl-login .pl-btn{width:100%;margin-top:16px;padding:12px;border:0;border-radius:10px;font:inherit;font-weight:800;
    background:var(--accent,#1f6f6b);color:#fff;cursor:pointer}
  #pl-login .pl-btn[disabled]{opacity:.6;cursor:default}
  #pl-login .pl-link{background:none;border:0;padding:0;margin-top:12px;font:inherit;font-size:.82rem;color:var(--accent,#1f6f6b);cursor:pointer}
  #pl-login .pl-msg{margin-top:12px;font-size:.84rem;min-height:1.2em}
  #pl-login .pl-msg.erro{color:var(--danger,#c0392b)}
  #pl-login .pl-msg.ok{color:var(--success,#2e7d4f)}
  .pl-conta-linha{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px}
  .pl-conta-linha input[type=email]{flex:1 1 220px}
  .pl-link-mini{background:none;border:0;padding:0;font:inherit;font-size:.8rem;color:var(--accent,#4F46E5);cursor:pointer;text-decoration:underline}
  .pl-convites{margin-top:10px;font-size:.82rem;color:var(--ink-soft,#4a5260);display:flex;flex-direction:column;gap:4px}
  .pl-espera{margin-top:10px;display:flex;flex-direction:column;gap:6px;max-height:420px;overflow:auto}
  .pl-espera-item{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--line,#e4e6ef);border-radius:12px;font-size:.82rem;color:var(--ink-soft,#4a5260)}
  .pl-espera-item b{color:var(--ink,#141620)}
  .pl-espera-item .pl-espera-txt{flex:1;min-width:0;overflow-wrap:anywhere}
  .pl-espera-item .pl-espera-n{flex:none;font-weight:800;color:var(--accent,#4F46E5);min-width:28px}
  .pl-espera-item.convidado{opacity:.65}
  `;

  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstChild;
  }

  let modo = 'entrar';
  function montarLogin() {
    if (document.getElementById('pl-login')) return;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    const box = el(`
      <div id="pl-login" class="oculto">
        <form class="pl-card" autocomplete="on">
          <img src="/marca/sina-logo.svg" alt="Sina" class="pl-logo pl-logo-claro"><img src="/marca/sina-logo-escuro.svg" alt="Sina" class="pl-logo pl-logo-escuro">
          <p class="pl-sub">Revisão espaçada para residência · acesso por convite</p>
          <div class="pl-abas">
            <button type="button" data-modo="entrar" class="ativa">Entrar</button>
            <button type="button" data-modo="criar">Criar conta</button>
          </div>
          <label for="pl-email">E-mail</label>
          <input id="pl-email" type="email" autocomplete="email" required>
          <label for="pl-senha">Senha</label>
          <input id="pl-senha" type="password" autocomplete="current-password" minlength="6" required>
          <button class="pl-btn" type="submit">Entrar</button>
          <button class="pl-link" type="button" id="pl-esqueci">Esqueci minha senha</button>
          <div class="pl-msg" id="pl-msg"></div>
        </form>
      </div>`);
    document.body.appendChild(box);

    box.querySelectorAll('.pl-abas button').forEach(b => b.addEventListener('click', () => {
      modo = b.getAttribute('data-modo');
      box.querySelectorAll('.pl-abas button').forEach(x => x.classList.toggle('ativa', x === b));
      box.querySelector('.pl-btn').textContent = modo === 'entrar' ? 'Entrar' : 'Criar conta';
      document.getElementById('pl-senha').setAttribute('autocomplete', modo === 'entrar' ? 'current-password' : 'new-password');
      document.getElementById('pl-esqueci').style.display = modo === 'entrar' ? '' : 'none';
      msg('');
    }));
    box.querySelector('form').addEventListener('submit', async ev => {
      ev.preventDefault();
      const email = document.getElementById('pl-email').value.trim().toLowerCase();
      const senha = document.getElementById('pl-senha').value;
      const btn = box.querySelector('.pl-btn');
      btn.disabled = true;
      msg(modo === 'entrar' ? 'Entrando…' : 'Criando conta…');
      try {
        if (modo === 'entrar') {
          const { error } = await sb.auth.signInWithPassword({ email, password: senha });
          if (error) throw error;
        } else {
          const { data, error } = await sb.auth.signUp({ email, password: senha });
          if (error) throw error;
          if (!data.session) {
            msg('Conta criada. Confirme pelo link enviado ao seu e-mail e depois entre.', 'ok');
            btn.disabled = false;
            return;
          }
        }
      } catch (e) {
        msg(traduzirErro(e), 'erro');
      }
      btn.disabled = false;
    });
    document.getElementById('pl-esqueci').addEventListener('click', async () => {
      const email = document.getElementById('pl-email').value.trim().toLowerCase();
      if (!email) { msg('Digite seu e-mail acima primeiro.', 'erro'); return; }
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
      msg(error ? traduzirErro(error) : 'Se o e-mail tiver conta, chega um link para trocar a senha.', error ? 'erro' : 'ok');
    });
  }

  function msg(texto, tipo) {
    const m = document.getElementById('pl-msg');
    if (!m) return;
    m.textContent = texto || '';
    m.className = 'pl-msg' + (tipo ? ' ' + tipo : '');
  }

  function traduzirErro(e) {
    const t = String((e && (e.message || e.error_description)) || e || '');
    if (/Database error saving new user|convite/i.test(t)) return 'Esse e-mail não foi convidado. Peça um convite para quem administra.';
    if (/Invalid login credentials/i.test(t)) return 'E-mail ou senha incorretos.';
    if (/Email not confirmed/i.test(t)) return 'Confirme seu e-mail pelo link que chegou na caixa de entrada.';
    if (/already registered|already exists/i.test(t)) return 'Esse e-mail já tem conta. Use "Entrar".';
    if (/Password should be at least/i.test(t)) return 'A senha precisa ter pelo menos 6 caracteres.';
    if (/rate limit|too many/i.test(t)) return 'Muitas tentativas. Espere alguns minutos.';
    return t || 'Algo deu errado.';
  }

  // Abertura: o app fica escondido (classe sina-boot no <html>) até sabermos se há sessão.
  function tirarAbertura() {
    const sp = document.getElementById('sina-splash');
    if (sp && !sp.classList.contains('saindo')) { sp.classList.add('saindo'); setTimeout(() => sp.remove(), 300); }
  }
  function revelarApp() {
    document.documentElement.classList.remove('sina-boot');
    tirarAbertura();
  }

  function mostrarLogin(aviso) {
    montarLogin();
    document.getElementById('pl-login').classList.remove('oculto');
    tirarAbertura();               // o login aparece; o app continua escondido por trás
    if (aviso) msg(aviso, 'erro');
  }
  function esconderLogin() {
    const b = document.getElementById('pl-login');
    if (b) b.classList.add('oculto');
  }

  // ---------------------------------------------------------------------------
  // Card "Conta" em Ajustes
  // ---------------------------------------------------------------------------
  async function montarCardConta(sessao) {
    const ajustes = document.getElementById('ajustesPerfil') || document.getElementById('ajustes');
    if (!ajustes || document.getElementById('pl-conta')) return;
    const email = sessao.user.email;
    const card = el(`
      <div class="card" id="pl-conta">
        <span class="eyebrow">Conta e dados</span>
        <h2>${escapar(email)}</h2>
        <div class="pl-conta-linha">
          <button type="button" class="btn btn-ghost btn-small" id="pl-sair">Sair</button>
        </div>
        <h3 style="margin-top:18px;">Importar da planilha</h3>
        <p class="helper-text">Envie o arquivo .json gerado pela função <strong>exportarParaPlataforma</strong> no Apps Script. Isso <strong>substitui</strong> seu histórico aqui pelo da planilha.</p>
        <div class="pl-conta-linha">
          <input type="file" id="pl-arquivo" accept=".json,application/json">
          <button type="button" class="btn btn-primary btn-small" id="pl-importar">Importar</button>
        </div>
        <div class="helper-text" id="pl-import-msg"></div>
        <div id="pl-admin" style="display:none;">
          <h3 style="margin-top:18px;">Convidar</h3>
          <p class="helper-text">A pessoa recebe um e-mail com o link para entrar e criar a senha. Só e-mails convidados conseguem criar conta.</p>
          <div class="pl-conta-linha">
            <input type="email" id="pl-convite-email" placeholder="email@exemplo.com">
            <button type="button" class="btn btn-primary btn-small" id="pl-convidar">Convidar</button>
          </div>
          <div class="helper-text" id="pl-convite-msg" style="margin-top:6px;"></div>
          <div class="pl-convites" id="pl-convites"></div>
          <h3 style="margin-top:22px;">Lista de espera <span id="pl-espera-total" style="color:var(--ink-faint,#858a9e);font-weight:700;"></span></h3>
          <p class="helper-text">Quem se inscreveu na página <a href="/espera" target="_blank" rel="noopener">/espera</a>, na ordem de chegada. <strong>Convidar</strong> manda o e-mail de convite e marca a pessoa como convidada.</p>
          <div class="pl-conta-linha">
            <button type="button" class="btn btn-ghost btn-small" id="pl-espera-csv">Baixar CSV</button>
            <label class="helper-text" style="display:flex;align-items:center;gap:6px;"><input type="checkbox" id="pl-espera-pendentes" checked> só quem falta convidar</label>
          </div>
          <div class="helper-text" id="pl-espera-msg" style="margin-top:6px;"></div>
          <div class="pl-espera" id="pl-espera"></div>
          <h3 style="margin-top:22px;">Acesso às receitas</h3>
          <p class="helper-text">Quem pode usar a página <a href="/receitas" target="_blank" rel="noopener">/receitas</a> (receitas, atestados e outros documentos). A pessoa entra com a mesma conta da Sina.</p>
          <div class="pl-conta-linha">
            <input type="email" id="pl-rx-email" placeholder="email@exemplo.com">
            <button type="button" class="btn btn-primary btn-small" id="pl-rx-liberar">Liberar</button>
          </div>
          <div class="helper-text" id="pl-rx-msg" style="margin-top:6px;"></div>
          <div class="pl-convites" id="pl-rx-lista"></div>
        </div>
      </div>`);
    ajustes.insertBefore(card, ajustes.firstElementChild ? ajustes.firstElementChild.nextSibling : null);

    document.getElementById('pl-sair').addEventListener('click', async () => {
      await sb.auth.signOut();
      location.reload();
    });
    document.getElementById('pl-importar').addEventListener('click', importarArquivo);

    const { data: perfil } = await sb.from('perfis').select('is_admin').eq('id', sessao.user.id).maybeSingle();
    if (perfil && perfil.is_admin) {
      document.getElementById('pl-admin').style.display = '';
      document.getElementById('pl-convidar').addEventListener('click', convidar);
      listarConvites();
      document.getElementById('pl-espera-csv').addEventListener('click', baixarEsperaCsv);
      document.getElementById('pl-espera-pendentes').addEventListener('change', listarEspera);
      listarEspera();
      document.getElementById('pl-rx-liberar').addEventListener('click', liberarReceitas);
      document.getElementById('pl-rx-lista').addEventListener('click', ev => {
        const b = ev.target.closest('[data-rx-tirar]');
        if (b) tirarReceitas(b.getAttribute('data-rx-tirar'));
      });
      listarAcessoReceitas();
    }
  }

  async function listarAcessoReceitas() {
    const box = document.getElementById('pl-rx-lista');
    const { data, error } = await sb.from('receitas_acesso').select('email').order('criado_em', { ascending: true });
    if (error) { box.textContent = /receitas_acesso/.test(error.message) ? 'Rode o trecho novo do schema.sql no Supabase.' : error.message; return; }
    box.innerHTML = (data || []).map(r =>
      `<span>${escapar(r.email)} · <button type="button" class="pl-link-mini" data-rx-tirar="${escapar(r.email)}">tirar acesso</button></span>`).join('') || '<span>Ninguém liberado ainda.</span>';
  }

  async function liberarReceitas() {
    const campo = document.getElementById('pl-rx-email');
    const saida = document.getElementById('pl-rx-msg');
    const email = campo.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { saida.textContent = 'E-mail inválido.'; return; }
    const { data: { session } } = await sb.auth.getSession();
    const { error } = await sb.from('receitas_acesso').upsert({ email, liberado_por: session.user.id }, { onConflict: 'email', ignoreDuplicates: true });
    saida.textContent = error ? 'Não foi possível liberar: ' + error.message : `${email} liberado. Se ainda não tiver conta na Sina, convide acima.`;
    if (!error) campo.value = '';
    listarAcessoReceitas();
  }

  async function tirarReceitas(email) {
    if (!window.confirm(`Tirar o acesso de ${email} às receitas?`)) return;
    const { error } = await sb.from('receitas_acesso').delete().eq('email', email);
    document.getElementById('pl-rx-msg').textContent = error ? 'Não foi possível tirar: ' + error.message : `Acesso de ${email} retirado.`;
    listarAcessoReceitas();
  }

  async function importarArquivo() {
    const input = document.getElementById('pl-arquivo');
    const saida = document.getElementById('pl-import-msg');
    const arq = input.files && input.files[0];
    if (!arq) { saida.textContent = 'Escolha o arquivo .json primeiro.'; return; }
    if (!window.confirm('Isso substitui todo o seu histórico aqui pelo da planilha. Continuar?')) return;
    saida.textContent = 'Importando…';
    try {
      const dados = JSON.parse(await arq.text());
      const r = await fetch('/api/importar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await tokenAtual()) },
        body: JSON.stringify(dados)
      });
      const corpo = await r.json();
      if (!r.ok || corpo.erro) throw new Error(corpo.erro || ('Erro ' + r.status));
      const imp = corpo.resultado.importado || {};
      saida.textContent = `Importado: ${imp.LOG || 0} blocos, ${imp.REVISAO_LOG || 0} revisões, ${imp.SPACED || 0} temas. Recarregando…`;
      setTimeout(() => location.reload(), 1500);
    } catch (e) {
      saida.textContent = 'Falhou: ' + e.message;
    }
  }

  async function enviarConvite(email) {
    const r = await fetch('/api/convidar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await tokenAtual()) },
      body: JSON.stringify({ email })
    });
    const corpo = await r.json().catch(() => ({}));
    if (!r.ok || corpo.erro) throw new Error(corpo.erro || ('Erro ' + r.status));
    return corpo.resultado || {};
  }

  async function convidar() {
    const campo = document.getElementById('pl-convite-email');
    const saida = document.getElementById('pl-convite-msg');
    const email = campo.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { saida.textContent = 'E-mail inválido.'; return; }
    saida.textContent = 'Enviando convite…';
    try {
      const r = await enviarConvite(email);
      saida.textContent = r.enviado ? `Convite enviado para ${email}.` : (r.motivo || 'Convite registrado.');
      campo.value = '';
    } catch (e) {
      saida.textContent = 'Não foi possível convidar: ' + e.message;
    }
    listarConvites();
  }

  async function listarConvites() {
    const box = document.getElementById('pl-convites');
    const { data, error } = await sb.from('convites').select('email, usado_em').order('criado_em', { ascending: false });
    if (error) { box.textContent = error.message; return; }
    box.innerHTML = (data || []).map(c =>
      `<span>${escapar(c.email)} · ${c.usado_em ? 'já entrou' : 'aguardando cadastro'}${c.usado_em ? '' : ` · <button type="button" class="pl-link-mini" data-reenviar="${escapar(c.email)}">reenviar e-mail</button>`}</span>`).join('') || '<span>Nenhum convite ainda.</span>';
    box.querySelectorAll('[data-reenviar]').forEach(b => b.addEventListener('click', async () => {
      const email = b.getAttribute('data-reenviar');
      const saida = document.getElementById('pl-convite-msg');
      saida.textContent = 'Reenviando…';
      try {
        const r = await enviarConvite(email);
        saida.textContent = r.enviado ? `Convite reenviado para ${email}.` : (r.motivo || 'Convite registrado.');
      } catch (e) { saida.textContent = 'Falhou: ' + e.message; }
    }));
  }

  // Lista de espera (página /espera) — só quem administra lê (RLS)
  let esperaCache = [];
  async function listarEspera() {
    const box = document.getElementById('pl-espera');
    const total = document.getElementById('pl-espera-total');
    if (!box) return;
    const { data, error } = await sb.from('lista_espera')
      .select('id, criado_em, nome, email, ano_prova, banco, origem, convidado_em')
      .order('criado_em', { ascending: true });
    if (error) {
      box.innerHTML = `<span class="helper-text">${/does not exist|relation|schema cache/i.test(error.message)
        ? 'A tabela da lista de espera ainda não existe: rode o SQL da lista de espera no Supabase.' : escapar(error.message)}</span>`;
      return;
    }
    esperaCache = data || [];
    const faltam = esperaCache.filter(p => !p.convidado_em).length;
    total.textContent = `· ${esperaCache.length} inscritos, ${faltam} para convidar`;
    const soPendentes = document.getElementById('pl-espera-pendentes').checked;
    const dataBr = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '';
    const linhas = esperaCache.map((p, i) => ({ p, n: i + 1 })).filter(x => !soPendentes || !x.p.convidado_em);
    box.innerHTML = linhas.map(({ p, n }) => `
      <div class="pl-espera-item${p.convidado_em ? ' convidado' : ''}">
        <span class="pl-espera-n">#${n}</span>
        <span class="pl-espera-txt"><b>${escapar(p.nome)}</b> · ${escapar(p.email)}<br>
          ${[p.ano_prova ? 'prova ' + (p.ano_prova === 'nao-sei' ? 'sem data' : p.ano_prova) : '', p.banco || '', p.origem ? 'via ' + p.origem : '', 'entrou ' + dataBr(p.criado_em)].filter(Boolean).map(escapar).join(' · ')}</span>
        ${p.convidado_em ? `<span>convidado ${dataBr(p.convidado_em)}</span>` : `<button type="button" class="btn btn-primary btn-small" data-espera-id="${escapar(p.id)}">Convidar</button>`}
      </div>`).join('') || `<span class="helper-text">${soPendentes && esperaCache.length ? 'Todo mundo da lista já foi convidado.' : 'Ninguém se inscreveu ainda.'}</span>`;
    box.querySelectorAll('[data-espera-id]').forEach(b => b.addEventListener('click', () => convidarDaEspera(b)));
  }

  async function convidarDaEspera(botao) {
    const p = esperaCache.find(x => x.id === botao.getAttribute('data-espera-id'));
    const saida = document.getElementById('pl-espera-msg');
    if (!p) return;
    botao.disabled = true; botao.textContent = 'Enviando…';
    try {
      const r = await enviarConvite(p.email);
      const up = await sb.from('lista_espera').update({ convidado_em: new Date().toISOString() }).eq('id', p.id);
      if (up.error) throw up.error;
      saida.textContent = r.enviado ? `Convite enviado para ${p.email}.` : (r.motivo || 'Convite registrado.');
    } catch (e) {
      saida.textContent = 'Não foi possível convidar: ' + e.message;
      botao.disabled = false; botao.textContent = 'Convidar';
    }
    listarEspera();
    listarConvites();
  }

  function baixarEsperaCsv() {
    const cab = ['posicao', 'nome', 'email', 'ano_prova', 'banco', 'origem', 'inscrito_em', 'convidado_em'];
    const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const linhas = esperaCache.map((p, i) => [i + 1, p.nome, p.email, p.ano_prova, p.banco, p.origem, p.criado_em, p.convidado_em].map(q).join(','));
    const blob = new Blob(['\ufeff' + [cab.join(','), ...linhas].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'sina-lista-de-espera.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }

  function escapar(s) {
    return String(s || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  // ---------------------------------------------------------------------------
  // Início
  // ---------------------------------------------------------------------------
  // Chegou pelo link do e-mail (convite ou "esqueci a senha")? O Supabase põe
  // type=invite / type=recovery no endereço; lemos antes de ele limpar a URL.
  const chegouPorLink = (/type=(invite|recovery)/.exec(location.hash + location.search) || [])[1] || null;

  function pedirNovaSenha(tipo) {
    montarLogin();
    const box = document.getElementById('pl-login');
    const antigo = box.querySelector('form');
    const form = antigo.cloneNode(false); // sem os eventos do formulário de login
    antigo.replaceWith(form);
    form.innerHTML = `
      <img src="/marca/sina-logo.svg" alt="Sina" class="pl-logo pl-logo-claro"><img src="/marca/sina-logo-escuro.svg" alt="Sina" class="pl-logo pl-logo-escuro">
      <p class="pl-sub">${tipo === 'invite' ? 'Bem-vindo! Crie uma senha para entrar das próximas vezes.' : 'Crie uma senha nova.'}</p>
      <label for="pl-nova">Senha</label>
      <input id="pl-nova" type="password" autocomplete="new-password" minlength="6" required>
      <label for="pl-nova2">Repita a senha</label>
      <input id="pl-nova2" type="password" autocomplete="new-password" minlength="6" required>
      <button class="pl-btn" type="submit">${tipo === 'invite' ? 'Criar senha e entrar' : 'Salvar senha'}</button>
      <div class="pl-msg" id="pl-msg"></div>`;
    box.classList.remove('oculto');
    tirarAbertura();
    form.onsubmit = async ev => {
      ev.preventDefault();
      const a = document.getElementById('pl-nova').value, b = document.getElementById('pl-nova2').value;
      if (a !== b) { msg('As senhas não são iguais.', 'erro'); return; }
      const btn = form.querySelector('.pl-btn'); btn.disabled = true; msg('Salvando…');
      const { error } = await sb.auth.updateUser({ password: a });
      btn.disabled = false;
      if (error) { msg(traduzirErro(error), 'erro'); return; }
      history.replaceState(null, '', location.pathname);
      box.classList.add('oculto');
      if (!liberado) { liberado = true; revelarApp(); liberar(); const { data } = await sb.auth.getSession(); if (data.session) montarCardConta(data.session); }
      else revelarApp();
    };
  }

  async function iniciar() {
    // rede lenta ou erro: nunca deixar a pessoa presa na abertura
    setTimeout(() => { if (!liberado && document.getElementById('sina-splash')) mostrarLogin(); }, 12000);
    let cfg = {};
    try { cfg = await fetch('/api/config').then(r => r.json()); } catch (e) { cfg = {}; }
    if (!cfg.url || !cfg.anonKey) {
      revelarApp();
      document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">Faltam SUPABASE_URL e SUPABASE_ANON_KEY nas variáveis de ambiente da Vercel.</p>';
      return;
    }
    sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });

    sb.auth.onAuthStateChange(async (evento, sessao) => {
      if (evento === 'PASSWORD_RECOVERY' || (sessao && chegouPorLink && !jaPediuSenha)) {
        jaPediuSenha = true;
        pedirNovaSenha(evento === 'PASSWORD_RECOVERY' ? 'recovery' : chegouPorLink);
        return;
      }
      if (sessao && !liberado) {
        liberado = true;
        esconderLogin();
        revelarApp();
        liberar();
        montarCardConta(sessao);
      } else if (sessao) {
        esconderLogin();
        revelarApp();
      }
      if (evento === 'SIGNED_OUT') location.reload();
    });

    const { data } = await sb.auth.getSession();
    if (!data.session) mostrarLogin();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { montarLogin(); iniciar(); });
  } else {
    montarLogin();
    iniciar();
  }
})();
