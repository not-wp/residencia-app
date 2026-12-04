// =============================================================================
// Ponte da página /receitas (app de receitas e documentos clínicos).
//  - imita google.script.run: cada chamada vira POST /api/receitas com o token
//  - login próprio: mesma conta da Sina, mas sessão separada no navegador
//    (storageKey diferente), e só entra quem foi liberado em receitas_acesso
//  - o PDF volta em base64 e vira um arquivo local (blob): sem link público
// Carregado no <head>, antes do script do app.
// =============================================================================
(function () {
  'use strict';

  const CHAVE_SESSAO = 'sina-receitas-auth';
  let sb = null;
  let liberar;
  const pronto = new Promise(r => { liberar = r; });
  let liberado = false;
  let ultimoBlob = '';

  async function tokenAtual() {
    await pronto;
    const { data } = await sb.auth.getSession();
    return data && data.session ? data.session.access_token : '';
  }

  async function pedir(fn, args, token) {
    let r;
    try {
      r = await fetch('/api/receitas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ fn, args })
      });
    } catch (e) {
      throw new Error('Sem conexão com o servidor.');
    }
    let corpo = null;
    try { corpo = await r.json(); } catch (e) { corpo = null; }
    return { status: r.status, ok: r.ok && corpo && !corpo.erro, corpo };
  }

  // principal = PDF do paciente (troca o anterior); prévias são liberadas por quem as pediu
  function pdfDeBase64(b64, principal) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    if (principal) { if (ultimoBlob) URL.revokeObjectURL(ultimoBlob); ultimoBlob = url; }
    return url;
  }

  async function chamar(fn, args) {
    const r = await pedir(fn, args, await tokenAtual());
    if (r.status === 401) { mostrarLogin('Sua sessão expirou. Entre de novo.'); throw new Error('Sessão expirada.'); }
    if (r.status === 403) { mostrarSemAcesso(); throw new Error((r.corpo && r.corpo.erro) || 'Sem acesso.'); }
    if (!r.ok) throw new Error((r.corpo && r.corpo.erro) || ('Erro do servidor (' + r.status + ')'));
    const res = r.corpo.resultado;
    if (res && res.pdfBase64) {
      return { pdfUrl: pdfDeBase64(res.pdfBase64, fn === 'emitirDocumentos'), nomeArquivo: res.nomeArquivo };
    }
    return res;
  }

  function criarRunner() {
    let ok = null, falha = null, userObj;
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
  window.google.script = { get run() { return criarRunner(); } };

  // ---------------------------------------------------------------------------
  // Tela de login (no visual da Sina)
  // ---------------------------------------------------------------------------
  const CSS = `
  #rx-login{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:20px;
    font-family:'Plus Jakarta Sans',system-ui,sans-serif;
    background:radial-gradient(900px 500px at 8% -6%, rgba(139,92,246,.12), transparent 60%),
               radial-gradient(900px 500px at 92% -10%, rgba(79,70,229,.10), transparent 60%), #F3F4F9}
  :root[data-theme="dark"] #rx-login{background:radial-gradient(900px 500px at 8% -6%, rgba(139,92,246,.16), transparent 60%), #0E1016}
  #rx-login.oculto{display:none}
  #rx-login .rx-card{width:100%;max-width:380px;background:#fff;border:1px solid #E4E6EF;border-radius:20px;padding:28px 26px;
    box-shadow:0 20px 60px rgba(20,22,32,.12);color:#141620}
  :root[data-theme="dark"] #rx-login .rx-card{background:#161922;border-color:#262A36;color:#E6E8EF}
  #rx-login .rx-logo{height:34px;width:auto;display:block}
  #rx-login .rx-logo-escuro{display:none}
  :root[data-theme="dark"] #rx-login .rx-logo-claro{display:none}
  :root[data-theme="dark"] #rx-login .rx-logo-escuro{display:block}
  #rx-login .rx-eyebrow{display:block;margin:14px 0 2px;font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:#4F46E5}
  :root[data-theme="dark"] #rx-login .rx-eyebrow{color:#A29DFF}
  #rx-login h1{margin:0 0 4px;font-size:22px;font-weight:800;letter-spacing:-.02em}
  #rx-login p.rx-sub{margin:0 0 16px;color:#858A9E;font-size:.88rem;line-height:1.45}
  #rx-login label{display:block;font-size:.78rem;font-weight:700;margin:10px 0 4px;color:#4A4F63}
  :root[data-theme="dark"] #rx-login label{color:#A7ACBD}
  #rx-login input{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #D2D5E2;border-radius:14px;font:inherit;background:#fff;color:inherit}
  :root[data-theme="dark"] #rx-login input{background:#1C202B;border-color:#343A49}
  #rx-login input:focus{outline:none;border-color:#4F46E5;box-shadow:0 0 0 4px rgba(79,70,229,.15)}
  #rx-login .rx-btn{width:100%;margin-top:16px;padding:12px;border:0;border-radius:14px;font:inherit;font-weight:800;color:#fff;cursor:pointer;
    background:linear-gradient(135deg,#4F46E5 0%,#8B5CF6 100%);box-shadow:0 10px 28px rgba(79,70,229,.28)}
  #rx-login .rx-btn[disabled]{opacity:.6;cursor:default}
  #rx-login .rx-btn.sec{background:transparent;color:inherit;border:1px solid #D2D5E2;box-shadow:none}
  #rx-login .rx-link{background:none;border:0;padding:0;margin-top:12px;font:inherit;font-size:.82rem;color:#4F46E5;cursor:pointer}
  :root[data-theme="dark"] #rx-login .rx-link{color:#A29DFF}
  #rx-login .rx-msg{margin-top:12px;font-size:.84rem;min-height:1.2em}
  #rx-login .rx-msg.erro{color:#D03B3B}
  #rx-login .rx-msg.ok{color:#0CA30C}
  #rx-login .rx-aviso{margin:14px 0 0;padding-top:12px;border-top:1px solid #E4E6EF;font-size:.74rem;line-height:1.45;color:#858A9E}
  :root[data-theme="dark"] #rx-login .rx-aviso{border-top-color:#262A36}
  `;

  function msg(texto, tipo) {
    const m = document.getElementById('rx-msg');
    if (!m) return;
    m.textContent = texto || '';
    m.className = 'rx-msg' + (tipo ? ' ' + tipo : '');
  }

  function traduzirErro(e) {
    const t = String((e && (e.message || e.error_description)) || e || '');
    if (/Invalid login credentials/i.test(t)) return 'E-mail ou senha incorretos.';
    if (/Email not confirmed/i.test(t)) return 'Confirme seu e-mail pelo link que chegou na caixa de entrada.';
    if (/rate limit|too many/i.test(t)) return 'Muitas tentativas. Espere alguns minutos.';
    return t || 'Algo deu errado.';
  }

  const TOPO = `
    <img src="/marca/sina-logotipo-gradiente.svg" alt="Sina" class="rx-logo rx-logo-claro">
    <img src="/marca/sina-logotipo-branco.svg" alt="Sina" class="rx-logo rx-logo-escuro">
    <span class="rx-eyebrow">Receitas e documentos</span>`;

  function montarLogin() {
    if (document.getElementById('rx-login')) return;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    const box = document.createElement('div');
    box.id = 'rx-login'; // começa visível e vazio: cobre o app até sabermos se há sessão
    document.body.appendChild(box);
  }

  function telaEntrar(aviso) {
    const box = document.getElementById('rx-login');
    box.innerHTML = `
      <form class="rx-card" autocomplete="on">
        ${TOPO}
        <h1>Entrar</h1>
        <p class="rx-sub">Use a mesma conta da Sina. O acesso às receitas é liberado à parte.</p>
        <label for="rx-email">E-mail</label>
        <input id="rx-email" type="email" autocomplete="email" required>
        <label for="rx-senha">Senha</label>
        <input id="rx-senha" type="password" autocomplete="current-password" minlength="6" required>
        <button class="rx-btn" type="submit">Entrar</button>
        <button class="rx-link" type="button" id="rx-esqueci">Esqueci minha senha</button>
        <div class="rx-msg" id="rx-msg"></div>
        <p class="rx-aviso">Ferramenta de preenchimento de modelos. Não se responsabiliza por medicamentos, doses ou posologias. Todo documento deve ser conferido e assinado por quem prescreve.</p>
      </form>`;
    const form = box.querySelector('form');
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const email = document.getElementById('rx-email').value.trim().toLowerCase();
      const senha = document.getElementById('rx-senha').value;
      const btn = form.querySelector('.rx-btn');
      btn.disabled = true;
      msg('Entrando…');
      const { error } = await sb.auth.signInWithPassword({ email, password: senha });
      btn.disabled = false;
      if (error) msg(traduzirErro(error), 'erro');
    });
    document.getElementById('rx-esqueci').addEventListener('click', async () => {
      const email = document.getElementById('rx-email').value.trim().toLowerCase();
      if (!email) { msg('Digite seu e-mail acima primeiro.', 'erro'); return; }
      // a troca de senha acontece na própria Sina (página inicial)
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/' });
      msg(error ? traduzirErro(error) : 'Se o e-mail tiver conta, chega um link para trocar a senha.', error ? 'erro' : 'ok');
    });
    if (aviso) msg(aviso, 'erro');
  }

  function mostrarLogin(aviso) {
    montarLogin();
    telaEntrar(aviso);
    document.getElementById('rx-login').classList.remove('oculto');
  }

  function mostrarSemAcesso() {
    montarLogin();
    const box = document.getElementById('rx-login');
    box.innerHTML = `
      <div class="rx-card">
        ${TOPO}
        <h1>Sem acesso</h1>
        <p class="rx-sub">Sua conta da Sina ainda não foi liberada para as receitas. Peça a liberação a quem administra a Sina.</p>
        <button class="rx-btn sec" type="button" id="rx-trocar">Entrar com outra conta</button>
      </div>`;
    box.classList.remove('oculto');
    document.getElementById('rx-trocar').addEventListener('click', async () => {
      await sb.auth.signOut();
      mostrarLogin();
    });
  }

  function esconderLogin() {
    const b = document.getElementById('rx-login');
    if (b) b.classList.add('oculto');
  }

  // Confere o acesso antes de liberar o app (que já pede as listas ao abrir).
  async function entrarSeLiberado(sessao) {
    const r = await pedir('acesso', [], sessao.access_token);
    if (r.status === 401) { mostrarLogin('Sua sessão expirou. Entre de novo.'); return; }
    if (r.status === 403) { mostrarSemAcesso(); return; }
    if (!r.ok) { mostrarLogin((r.corpo && r.corpo.erro) || 'Não foi possível conferir o acesso.'); return; }
    esconderLogin();
    if (!liberado) { liberado = true; liberar(); }
  }

  async function iniciar() {
    montarLogin();
    const sair = document.getElementById('rxSair');
    if (sair) sair.addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

    let cfg = {};
    try { cfg = await fetch('/api/config').then(r => r.json()); } catch (e) { cfg = {}; }
    if (!cfg.url || !cfg.anonKey) { mostrarLogin('Servidor sem configuração do Supabase.'); return; }
    sb = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { storageKey: CHAVE_SESSAO, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    sb.auth.onAuthStateChange((evento, sessao) => {
      if (evento === 'SIGNED_IN' && sessao && !liberado) entrarSeLiberado(sessao);
    });
    const { data } = await sb.auth.getSession();
    if (data.session) entrarSeLiberado(data.session);
    else mostrarLogin();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
