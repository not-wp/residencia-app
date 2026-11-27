// Endereço e chave pública do Supabase para o navegador (a chave anon/publishable
// é pública por definição; quem protege os dados são as regras de RLS do banco).
module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json({
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || ''
  });
};
