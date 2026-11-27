// Endereço e chave pública do Supabase para o navegador (a chave anon/publishable
// é pública por definição; quem protege os dados são as regras de RLS do banco).
const { urlSupabase } = require('../lib/http');

module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    url: urlSupabase(),
    anonKey: String(process.env.SUPABASE_ANON_KEY || '').trim()
  });
};
