// POST /api/importar  { abas: { LOG: [[...], ...], ... }, props: { ... } }
// Substitui os dados do usuário pelos da planilha (arquivo gerado pelo Exportar.gs)
// e reprocessa tudo em seguida.
const { importar, rodar } = require('../lib/runtime');
const { clienteDoPedido, lerCorpo, responderErro } = require('../lib/http');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ erro: 'Use POST.' }); return; }
  const c = clienteDoPedido(req);
  if (!c) { res.status(401).json({ erro: 'Sessão expirada. Entre de novo.' }); return; }
  try {
    const dados = lerCorpo(req);
    if (!dados || typeof dados.abas !== 'object') { res.status(400).json({ erro: 'Arquivo de exportação inválido.' }); return; }
    const r = await importar(c.sb, c.usuario, dados);
    if (r.erro) { res.status(r.status || 500).json({ erro: r.erro }); return; }
    // reprocessa com o próprio Code.gs (STATS, SPACED, MODEL, fila do dia)
    const proc = await rodar(c.sb, c.usuario, 'apiProcessAll', []);
    res.status(200).json({ resultado: Object.assign({}, r.resultado, { processamento: proc.erro ? { erro: proc.erro } : proc.resultado }) });
  } catch (e) {
    console.error('importar', e);
    responderErro(res, e);
  }
};
