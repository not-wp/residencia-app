// POST /api/receitas  { fn, args }
// Header: Authorization: Bearer <token da sessão do Supabase>
//
// App de receitas e documentos clínicos (página /receitas). Mesma conta da Sina,
// mas só entra quem está em `receitas_acesso` (função tem_acesso_receitas()).
// Os modelos continuam no Google Docs: o trabalho com eles é feito pelo Web App
// do Apps Script (receitas/SinaReceitas.gs), chamado daqui com um segredo.
//
// Dados de paciente só passam por aqui: nada é gravado no banco nem no log.
const { PDFDocument } = require('pdf-lib');
const { clienteDoPedido, lerCorpo } = require('../lib/http');

const NO_APPS_SCRIPT = {
  listarReceitas: 'listarReceitas',
  listarExigenciasDocumentos: 'listarExigenciasDocumentos',
  getContextoUBS: 'getContextoUBS',
  buscarCID11: 'buscarCID11'
};

class ErroDoApp extends Error {}

async function chamarAppsScript(fn, args) {
  const url = String(process.env.RECEITAS_GAS_URL || '').trim();
  const segredo = String(process.env.RECEITAS_GAS_SEGREDO || '').trim();
  if (!url || !segredo) throw new Error('Faltam RECEITAS_GAS_URL e RECEITAS_GAS_SEGREDO nas variáveis da Vercel.');
  let r;
  try {
    // text/plain: o Apps Script lê o corpo cru; ele responde com um redirecionamento
    // para googleusercontent.com, que o fetch segue sozinho.
    r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ segredo, fn, args }),
      redirect: 'follow',
      signal: AbortSignal.timeout(55000)
    });
  } catch (e) {
    throw new Error('O serviço de documentos não respondeu. Tente de novo.');
  }
  const texto = await r.text();
  let corpo;
  try { corpo = JSON.parse(texto); } catch (e) {
    throw new Error('Resposta inesperada do serviço de documentos (HTTP ' + r.status + '). Confira a implantação do Apps Script.');
  }
  if (!corpo.ok) throw new ErroDoApp(corpo.erro || 'Erro no serviço de documentos.');
  return corpo.resultado;
}

async function buscarCEP(cep) {
  cep = String(cep || '').replace(/\D/g, '');
  if (cep.length !== 8) return { ok: false, erro: 'O CEP deve ter 8 dígitos.' };
  let naoEncontrado = false;
  try {
    const r = await fetch('https://viacep.com.br/ws/' + cep + '/json/', { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const d = await r.json();
      if (d.erro === true || d.erro === 'true') naoEncontrado = true;
      else return { ok: true, rua: d.logradouro || '', bairro: d.bairro || '', cidade: d.localidade || '', uf: d.uf || '' };
    }
  } catch (e) { /* tenta a reserva */ }
  try {
    const r = await fetch('https://brasilapi.com.br/api/cep/v1/' + cep, { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const d = await r.json();
      return { ok: true, rua: d.street || '', bairro: d.neighborhood || '', cidade: d.city || '', uf: d.state || '' };
    }
    if (r.status === 404) naoEncontrado = true;
  } catch (e) { /* sem reserva */ }
  return {
    ok: false,
    erro: naoEncontrado
      ? 'CEP não encontrado. Confira o número ou preencha o endereço à mão.'
      : 'Não foi possível consultar o CEP agora. Preencha o endereço à mão.'
  };
}

// Junta os PDFs (um por documento) preservando tamanho e orientação de cada página.
async function juntarPdfs(listaBase64) {
  const final = await PDFDocument.create();
  for (const b64 of listaBase64) {
    const origem = await PDFDocument.load(Buffer.from(b64, 'base64'));
    const paginas = await final.copyPages(origem, origem.getPageIndices());
    paginas.forEach(p => final.addPage(p));
  }
  return Buffer.from(await final.save()).toString('base64');
}

async function temAcesso(sb) {
  const { data, error } = await sb.rpc('tem_acesso_receitas');
  if (error) {
    if (/JWT|JWS|PGRST30/i.test(error.message || '')) { const e = new Error('Sessão expirada. Entre de novo.'); e.status = 401; throw e; }
    throw new Error(error.message);
  }
  return data === true;
}

async function executar(fn, args) {
  if (fn === 'acesso') return { ok: true };
  if (fn === 'buscarCEP') return buscarCEP(args[0]);
  if (NO_APPS_SCRIPT[fn]) return chamarAppsScript(NO_APPS_SCRIPT[fn], args.slice(0, 1));
  if (fn === 'emitirDocumentos') {
    const r = await chamarAppsScript('gerarPdfs', [args[0] || {}]);
    if (!r || !Array.isArray(r.pdfs) || !r.pdfs.length) throw new Error('Nenhum documento foi gerado.');
    return { pdfBase64: await juntarPdfs(r.pdfs), nomeArquivo: r.nomeArquivo || 'Documentos.pdf' };
  }
  const e = new Error('Função desconhecida.'); e.status = 400; throw e;
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ erro: 'Use POST.' }); return; }
  const c = clienteDoPedido(req);
  if (!c) { res.status(401).json({ erro: 'Sessão expirada. Entre de novo.' }); return; }
  let corpo;
  try { corpo = lerCorpo(req); } catch (e) { res.status(400).json({ erro: 'Pedido inválido.' }); return; }
  const fn = String(corpo.fn || '');
  const args = Array.isArray(corpo.args) ? corpo.args : [];
  try {
    if (!(await temAcesso(c.sb))) {
      res.status(403).json({ erro: 'Sua conta não tem acesso às receitas. Peça a liberação a quem administra a Sina.' });
      return;
    }
    res.status(200).json({ resultado: await executar(fn, args) });
  } catch (e) {
    if (e instanceof ErroDoApp) { res.status(422).json({ erro: e.message }); return; }
    // só o nome da função e a mensagem: nunca os dados do paciente
    console.error('receitas', fn, e && e.message);
    res.status(e.status || 500).json({ erro: e.message || 'Erro no servidor.' });
  }
}

module.exports = handler;
module.exports._interno = { executar, juntarPdfs, buscarCEP, chamarAppsScript };
