// POST /api/convidar  { email }
// Só admin. Registra o convite e manda o e-mail de convite pelo Supabase Auth
// (precisa de SUPABASE_SERVICE_ROLE_KEY nas variáveis da Vercel — nunca no navegador).
const { createClient } = require('@supabase/supabase-js');
const { clienteDoPedido, lerCorpo, responderErro, urlSupabase } = require('../lib/http');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ erro: 'Use POST.' }); return; }
  const c = clienteDoPedido(req);
  if (!c) { res.status(401).json({ erro: 'Sessão expirada. Entre de novo.' }); return; }
  try {
    const email = String((lerCorpo(req).email || '')).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { res.status(400).json({ erro: 'E-mail inválido.' }); return; }

    const { data: perfil, error: ePerfil } = await c.sb.from('perfis').select('is_admin').eq('id', c.usuario.id).maybeSingle();
    if (ePerfil) throw ePerfil;
    if (!perfil || !perfil.is_admin) { res.status(403).json({ erro: 'Só quem administra pode convidar.' }); return; }

    const ins = await c.sb.from('convites').insert({ email, convidado_por: c.usuario.id });
    if (ins.error && !/duplicate|unique/i.test(ins.error.message)) throw ins.error;

    const chave = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!chave) {
      res.status(200).json({ resultado: { ok: true, enviado: false, motivo: 'Convite registrado, mas o e-mail não foi enviado: falta SUPABASE_SERVICE_ROLE_KEY na Vercel.' } });
      return;
    }
    const admin = createClient(urlSupabase(), chave, { auth: { persistSession: false, autoRefreshToken: false } });
    const origem = String(process.env.SITE_URL || `https://${req.headers.host}`).replace(/\/+$/, '');
    const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${origem}/?convite=1` });
    if (error) {
      const msg = String(error.message || error);
      if (/already been registered|already registered|already exists/i.test(msg)) {
        res.status(200).json({ resultado: { ok: true, enviado: false, motivo: 'Essa pessoa já tem conta.' } });
        return;
      }
      if (/rate limit|too many/i.test(msg)) {
        res.status(200).json({ resultado: { ok: true, enviado: false, motivo: 'Limite de envio de e-mails atingido. Configure um SMTP próprio no Supabase (Authentication → Emails → SMTP).' } });
        return;
      }
      res.status(200).json({ resultado: { ok: true, enviado: false, motivo: 'Convite registrado, mas o e-mail falhou: ' + msg } });
      return;
    }
    res.status(200).json({ resultado: { ok: true, enviado: true } });
  } catch (e) {
    console.error('convidar', e);
    responderErro(res, e);
  }
};
