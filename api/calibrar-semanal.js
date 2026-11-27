// GET /api/calibrar-semanal — chamado pelo agendador da Vercel todo dia às 6h (vercel.json → crons).
// Calibra quem está há 6 dias ou mais sem calibração: na prática, uma vez por semana
// para cada pessoa, e quem ficou de fora por falta de tempo entra no dia seguinte.
// Roda o Calibrador para cada usuário e guarda as sugestões; NADA é aplicado
// sozinho: o usuário vê e aplica em Ajustes → Avançado.
//
// Segurança: só roda com o cabeçalho "Authorization: Bearer <CRON_SECRET>",
// que a Vercel manda automaticamente quando a variável CRON_SECRET existe.
// Usa SUPABASE_SERVICE_ROLE_KEY (só no servidor) e filtra tudo por user_id.
const { createClient } = require('@supabase/supabase-js');
const { rodar } = require('../lib/runtime');
const { urlSupabase } = require('../lib/http');

const ORCAMENTO_MS = 50000;   // para antes do limite de 60 s da função

module.exports = async function handler(req, res) {
  const segredo = String(process.env.CRON_SECRET || '').trim();
  const chave = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!segredo) { res.status(500).json({ erro: 'Falta CRON_SECRET nas variáveis da Vercel.' }); return; }
  if (String(req.headers.authorization || '') !== `Bearer ${segredo}`) { res.status(401).json({ erro: 'Não autorizado.' }); return; }
  if (!chave) { res.status(500).json({ erro: 'Falta SUPABASE_SERVICE_ROLE_KEY nas variáveis da Vercel.' }); return; }

  const inicio = Date.now();
  const admin = createClient(urlSupabase(), chave, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const { data: perfis, error } = await admin.from('perfis').select('id, email');
    if (error) throw error;

    // Quem foi calibrado há mais tempo vai primeiro: se o tempo acabar, a execução
    // do dia seguinte continua de onde parou.
    const { data: rels } = await admin.from('calibracao_relatorio').select('user_id, gerado_em');
    const ultimo = new Map((rels || []).map(r => [r.user_id, r.gerado_em ? Date.parse(r.gerado_em) : 0]));
    const SEIS_DIAS = 6 * 86400000 - 3600000;
    const fila = (perfis || [])
      .filter(p => Date.now() - (ultimo.get(p.id) || 0) >= SEIS_DIAS)
      .sort((a, b) => (ultimo.get(a.id) || 0) - (ultimo.get(b.id) || 0));

    const feitos = [], falhas = [], pulados = [];
    for (const p of fila) {
      if (Date.now() - inicio > ORCAMENTO_MS) { pulados.push(p.id); continue; }
      try {
        const r = await rodar(admin, { id: p.id, email: p.email || '' }, 'calibrarAgora', []);
        if (r.erro) falhas.push({ id: p.id, erro: r.erro });
        else {
          const sug = (r.resultado && r.resultado.sugestoes) || [];
          feitos.push({ id: p.id, acionaveis: sug.filter(s => s.acionavel).length });
        }
      } catch (e) {
        falhas.push({ id: p.id, erro: String(e && e.message || e) });
      }
    }
    console.log('calibrar-semanal', JSON.stringify({ feitos: feitos.length, falhas, pulados: pulados.length, ms: Date.now() - inicio }));
    res.status(200).json({ ok: true, feitos: feitos.length, falhas: falhas.length, pulados: pulados.length, ms: Date.now() - inicio });
  } catch (e) {
    console.error('calibrar-semanal', e);
    res.status(500).json({ erro: String(e && e.message || e) });
  }
};
