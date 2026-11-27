const { createClient } = require('@supabase/supabase-js');

function lerUsuarioDoToken(token) {
  // O token é validado pelo próprio Supabase em cada consulta (RLS);
  // aqui só lemos o id/e-mail para preencher user_id nas linhas novas.
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (!payload.sub) return null;
    if (payload.exp && payload.exp * 1000 < Date.now()) return null;
    return { id: payload.sub, email: payload.email || '' };
  } catch (e) {
    return null;
  }
}

// Aceita a URL do Supabase com ou sem caminho (ex.: ".../rest/v1/") e usa só a origem.
function urlSupabase() {
  const bruto = String(process.env.SUPABASE_URL || '').trim();
  try { return new URL(bruto).origin; } catch (e) { return bruto.replace(/\/+$/, ''); }
}

function clienteDoPedido(req) {
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const usuario = token && lerUsuarioDoToken(token);
  if (!usuario) return null;
  const sb = createClient(urlSupabase(), String(process.env.SUPABASE_ANON_KEY || '').trim(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return { sb, usuario };
}

function lerCorpo(req) {
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  return req.body || {};
}

function responderErro(res, e) {
  const msg = e && e.message ? e.message : String(e);
  const expirou = /JWT expired|invalid JWT|JWSError|JWSInvalid|PGRST30/i.test(msg);
  res.status(expirou ? 401 : 500).json({ erro: expirou ? 'Sessão expirada. Entre de novo.' : msg });
}

module.exports = { urlSupabase, clienteDoPedido, lerCorpo, responderErro };
