// POST /api/rpc  { fn: 'apiGetDashboardAnalytics', args: [ ... ] }
// Header: Authorization: Bearer <token da sessão do Supabase>
const { rodar } = require('../lib/runtime');
const { clienteDoPedido, lerCorpo, responderErro } = require('../lib/http');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ erro: 'Use POST.' }); return; }
  const c = clienteDoPedido(req);
  if (!c) { res.status(401).json({ erro: 'Sessão expirada. Entre de novo.' }); return; }
  const corpo = lerCorpo(req);
  try {
    const r = await rodar(c.sb, c.usuario, corpo.fn, Array.isArray(corpo.args) ? corpo.args : []);
    if (r.erro) { res.status(r.status || 500).json({ erro: r.erro }); return; }
    res.status(200).json({ resultado: r.resultado });
  } catch (e) {
    console.error('rpc', corpo.fn, e);
    responderErro(res, e);
  }
};
