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
const { pdfDoModeloComVias, dataHoje } = require('../lib/receitas-pdf');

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
  if (!url || !segredo) throw new Error('Faltam RECEITAS_GAS_URL e RECEITAS_GAS_SEGREDO nas variáveis da Vercel (' + (process.env.VERCEL_ENV || 'local') + '). Depois de criar ou mudar variável, faça um deploy novo.');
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

// ---------------------------------------------------------------------------
// Modelos próprios (tabela receitas_modelos; o RLS garante que cada um só vê os seus)
// ---------------------------------------------------------------------------
const SEXO_TEXTO = { M: 'Masculino', F: 'Feminino', NA: '' };

function erroDeValidacao(msg) { return new ErroDoApp(msg); }

async function meusModelos(sb) {
  const { data, error } = await sb.from('receitas_modelos')
    .select('id, nome, texto, exige_cpf, exige_end, tamanho, vias, vias_layout').order('nome');
  if (error) throw new Error(error.message);
  return (data || []).map(m => ({
    id: m.id, nome: m.nome, texto: m.texto, exigeCPF: m.exige_cpf, exigeEnd: m.exige_end,
    tamanho: m.tamanho, vias: m.vias || 1, viasLayout: m.vias_layout || 'lado'
  }));
}

async function meuCabecalho(sb) {
  // o rodapé fica na coluna antiga `linhas`
  const { data, error } = await sb.from('receitas_cabecalho').select('logo1, logo2, linhas').maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { logo1: data.logo1, logo2: data.logo2, rodape: data.linhas || '' } : { logo1: null, logo2: null, rodape: '' };
}

function normNome(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase(); }

async function salvarModelo(sb, usuario, m) {
  m = m || {};
  const nome = String(m.nome || '').replace(/\s+/g, ' ').trim();
  const texto = String(m.texto || '').replace(/\r\n?/g, '\n').trim();
  if (!nome) throw erroDeValidacao('Dê um nome ao modelo.');
  if (nome.length > 120) throw erroDeValidacao('Nome longo demais (máximo 120 caracteres).');
  if (!texto) throw erroDeValidacao('Escreva o texto do modelo.');
  if (texto.length > 20000) throw erroDeValidacao('Texto longo demais.');
  // o nome não pode repetir o de um modelo da planilha (a lista é uma só)
  const planilha = await chamarAppsScript('listarReceitas', []).catch(() => []);
  if ((planilha || []).some(r => normNome(r.nome) === normNome(nome))) {
    throw erroDeValidacao('Já existe uma receita com esse nome na lista. Use outro nome.');
  }
  const linha = {
    nome, texto, exige_cpf: !!m.exigeCPF, exige_end: !!m.exigeEnd,
    tamanho: m.tamanho === 'A5' ? 'A5' : 'A4',
    vias: Number(m.vias) === 2 ? 2 : 1, vias_layout: m.viasLayout === 'separadas' ? 'separadas' : 'lado',
    atualizado_em: new Date().toISOString()
  };
  const q = m.id
    ? sb.from('receitas_modelos').update(linha).eq('id', m.id).eq('user_id', usuario.id)
    : sb.from('receitas_modelos').insert(Object.assign({ user_id: usuario.id }, linha));
  const { data, error } = await q.select('id').maybeSingle();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw erroDeValidacao('Você já tem um modelo com esse nome.');
    throw new Error(error.message);
  }
  if (!data) throw erroDeValidacao('Modelo não encontrado.');
  return { id: data.id };
}

async function apagarModelo(sb, usuario, id) {
  const { error } = await sb.from('receitas_modelos').delete().eq('id', String(id || '')).eq('user_id', usuario.id);
  if (error) throw new Error(error.message);
  return { ok: true };
}

function logoValida(url) {
  if (url == null || url === '') return null;
  url = String(url);
  if (!/^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=]+$/i.test(url)) throw erroDeValidacao('A logo precisa ser uma imagem PNG ou JPG.');
  if (url.length > 400000) throw erroDeValidacao('Logo grande demais. Use uma imagem menor.');
  return url;
}

async function salvarCabecalho(sb, usuario, c) {
  c = c || {};
  const linha = {
    user_id: usuario.id, logo1: logoValida(c.logo1), logo2: logoValida(c.logo2),
    linhas: String(c.rodape || '').replace(/\r\n?/g, '\n').trim().slice(0, 1000),
    atualizado_em: new Date().toISOString()
  };
  // logo 1 = esquerda, logo 2 = direita (uma só pode ficar em qualquer lado)
  const { error } = await sb.from('receitas_cabecalho').upsert(linha, { onConflict: 'user_id' });
  if (error) throw new Error(error.message);
  return { ok: true };
}

function cpfValido(cpf) {
  cpf = String(cpf || '').replace(/\D/g, '');
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const dv = (base, peso) => { let s = 0; for (let i = 0; i < base.length; i++) s += +base[i] * (peso - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(cpf.slice(0, 9), 10) === +cpf[9] && dv(cpf.slice(0, 10), 11) === +cpf[10];
}

function camposDoPaciente(p) {
  const nome = String(p.nome || '').trim();
  const sexo = String(p.sexo || '').toUpperCase();
  const sx = Object.prototype.hasOwnProperty.call(SEXO_TEXTO, sexo) ? SEXO_TEXTO[sexo] : '';
  const cpf = String(p.cpf || '').replace(/\D/g, '');
  return {
    NOME: nome,
    DATA: dataHoje(),
    CPF: p.cpfNaoInformado === true ? 'Não informado' : (cpf.length === 11 ? cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : cpf),
    END: p.endNaoInformado === true ? 'Não informado' : String(p.endereco || '').replace(/\s+/g, ' ').trim(),
    SEXO: sx,
    nomeComSexo: sx ? nome + ' (' + sx + ')' : nome
  };
}

// Mesmas regras e mensagens do Apps Script (o front depende das mensagens).
function validarProprios(p, proprios) {
  if (!String(p.nome || '').trim()) throw erroDeValidacao('Informe o nome do paciente.');
  const nomes = f => proprios.filter(f).map(m => m.nome);
  const algo = nomes(m => m.exigeCPF || m.exigeEnd);
  const sexo = String(p.sexo || '').toUpperCase();
  if (algo.length && !Object.prototype.hasOwnProperty.call(SEXO_TEXTO, sexo)) {
    throw erroDeValidacao('Sexo do paciente obrigatório para: ' + algo.join(', ') + '.');
  }
  const cpf = nomes(m => m.exigeCPF);
  if (cpf.length && p.cpfNaoInformado !== true && !cpfValido(p.cpf)) {
    throw erroDeValidacao('CPF inválido ou ausente. Obrigatório para: ' + cpf.join(', ') + '.');
  }
  if (p.cpfNaoInformado !== true && String(p.cpf || '').replace(/\D/g, '') && !cpfValido(p.cpf)) {
    throw erroDeValidacao('O CPF informado é inválido.');
  }
  const end = nomes(m => m.exigeEnd);
  if (end.length && p.endNaoInformado !== true && !String(p.endereco || '').trim()) {
    throw erroDeValidacao('Endereço do paciente obrigatório para: ' + end.join(', ') + '.');
  }
}

function temDocOpcional(p) {
  const inteiro = v => /^\d+$/.test(String(v == null ? '' : v).trim()) && parseInt(v, 10) >= 1;
  return inteiro(p.diasAtestado) || !!String(p.ambEspecialidade || '').trim() || inteiro(p.diasRetiradaPontos)
    || !!String(p.psEspecialidade || '').trim() || !!String(p.motivoUBS || '').trim();
}

function nomeDoArquivo(nome) {
  const agora = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date());
  return 'Documentos - ' + nome + ' - ' + agora.replace(':', '') + '.pdf';
}

async function emitir(sb, p) {
  p = p || {};
  const selecionadas = Array.isArray(p.receitas) ? p.receitas.map(String) : [];
  const meus = await meusModelos(sb);
  const porNome = new Map(meus.map(m => [m.nome, m]));
  const proprias = selecionadas.filter(n => porNome.has(n));
  const daPlanilha = selecionadas.filter(n => !porNome.has(n));
  validarProprios(p, proprias.map(n => porNome.get(n)));

  // modelos da planilha e documentos opcionais: Apps Script
  let gas = { pdfs: [], receitasGeradas: [] };
  if (daPlanilha.length || temDocOpcional(p)) {
    gas = await chamarAppsScript('gerarPdfs', [Object.assign({}, p, { receitas: daPlanilha })]);
  }
  const geradas = Array.isArray(gas.receitasGeradas) ? gas.receitasGeradas : daPlanilha;
  const pdfPlanilha = new Map(geradas.map((n, i) => [n, gas.pdfs[i]]));
  const opcionais = (gas.pdfs || []).slice(geradas.length);

  // receitas na ordem em que foram escolhidas, depois os documentos opcionais
  const cab = proprias.length ? await meuCabecalho(sb) : null;
  const campos = camposDoPaciente(p);
  const lista = [];
  for (const n of selecionadas) {
    if (porNome.has(n)) lista.push(Buffer.from(await pdfDoModeloComVias(porNome.get(n), cab, campos)).toString('base64'));
    else if (pdfPlanilha.has(n)) lista.push(pdfPlanilha.get(n));
  }
  lista.push(...opcionais);
  if (!lista.length) {
    throw erroDeValidacao('Selecione ao menos um documento: receita(s), atestado, encaminhamento, cuidados pós sutura, retorno ao PS ou carta à UBS.');
  }
  return { pdfBase64: await juntarPdfs(lista), nomeArquivo: gas.nomeArquivo || nomeDoArquivo(campos.NOME) };
}

async function previa(sb, m) {
  const exemplo = {
    NOME: 'Maria da Silva', DATA: dataHoje(), CPF: '000.000.000-00',
    END: 'Rua Exemplo, 123 - Centro, Curitiba/PR - CEP 80000-000', SEXO: 'Feminino', nomeComSexo: 'Maria da Silva (Feminino)'
  };
  m = m || {};
  const modelo = {
    nome: String(m.nome || 'Prévia'), texto: String(m.texto || ''), exigeCPF: !!m.exigeCPF, exigeEnd: !!m.exigeEnd,
    tamanho: m.tamanho === 'A5' ? 'A5' : 'A4', vias: Number(m.vias) === 2 ? 2 : 1, viasLayout: m.viasLayout === 'separadas' ? 'separadas' : 'lado'
  };
  const cab = await meuCabecalho(sb);
  return { pdfBase64: Buffer.from(await pdfDoModeloComVias(modelo, cab, exemplo)).toString('base64'), nomeArquivo: 'Previa - ' + modelo.nome + '.pdf' };
}

async function executar(fn, args, c) {
  const sb = c && c.sb, usuario = c && c.usuario;
  if (fn === 'acesso') return { ok: true };
  if (fn === 'buscarCEP') return buscarCEP(args[0]);
  if (fn === 'listarReceitas') {
    // se as tabelas de modelos ainda não existirem, a lista da planilha continua funcionando
    const [planilha, meus] = await Promise.all([chamarAppsScript('listarReceitas', []), meusModelos(sb).catch(e => { console.error('receitas modelos', e.message); return []; })]);
    const nomes = new Set(meus.map(m => m.nome));
    return (planilha || []).filter(r => !nomes.has(r.nome))
      .concat(meus.map(m => ({ nome: m.nome, exigeCPF: m.exigeCPF, exigeEnd: m.exigeEnd, proprio: true })));
  }
  if (NO_APPS_SCRIPT[fn]) return chamarAppsScript(NO_APPS_SCRIPT[fn], args.slice(0, 1));
  if (fn === 'emitirDocumentos') return emitir(sb, args[0]);
  if (fn === 'listarMeusModelos') {
    const [modelos, cabecalho] = await Promise.all([meusModelos(sb), meuCabecalho(sb)]);
    return { modelos, cabecalho };
  }
  if (fn === 'salvarModelo') return salvarModelo(sb, usuario, args[0]);
  if (fn === 'apagarModelo') return apagarModelo(sb, usuario, args[0]);
  if (fn === 'salvarCabecalho') return salvarCabecalho(sb, usuario, args[0]);
  if (fn === 'previaModelo') {
    const r = await previa(sb, args[0]);
    return r;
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
    res.status(200).json({ resultado: await executar(fn, args, c) });
  } catch (e) {
    if (e instanceof ErroDoApp) { res.status(422).json({ erro: e.message }); return; }
    // só o nome da função e a mensagem: nunca os dados do paciente
    console.error('receitas', fn, e && e.message);
    res.status(e.status || 500).json({ erro: e.message || 'Erro no servidor.' });
  }
}

module.exports = handler;
module.exports._interno = { executar, juntarPdfs, buscarCEP, chamarAppsScript };
