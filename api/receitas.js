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
// Modelos próprios (tabela receitas_modelos; o RLS garante que cada um só vê
// os seus). `chave` vazia = receita da lista; `chave` preenchida = documento
// opcional (atestado, encaminhamento, sutura, retorno ao PS, carta à UBS).
// Com `so_meus` ligado, nada passa pelo Google (só a busca de CID).
// ---------------------------------------------------------------------------
const SEXO_TEXTO = { M: 'Masculino', F: 'Feminino', NA: '' };
const DOCS = [
  { chave: 'atestado', nome: 'Atestado', campos: ['DIAS_ATESTADO', 'DATA_FIM_ATESTADO', 'CID'] },
  { chave: 'amb', nome: 'Encaminhamento ambulatorial', campos: ['ESPECIALIDADE', 'RETORNO_SEMANAS'] },
  { chave: 'sutura', nome: 'Cuidados pós sutura', campos: ['DIAS_RETIRADA_PONTOS', 'DATA_RETIRADA_PONTOS'] },
  { chave: 'ps', nome: 'Retorno ao PS', campos: ['PS_DATA', 'PS_HORA', 'PS_ESPECIALIDADE', 'PS_RETORNO_TEXTO'] },
  { chave: 'ubs', nome: 'Carta à UBS', campos: ['MOTIVO_UBS'] }
];
const DOC_POR_CHAVE = new Map(DOCS.map(d => [d.chave, d]));

function erroDeValidacao(msg) { return new ErroDoApp(msg); }

// Pastas de especialidade que a pessoa enxerga, com o papel dela (membro, editor, admin).
// Sem a função no banco (SQL ainda não rodado), segue sem pastas.
async function minhasPastas(sb) {
  const { data, error } = await sb.rpc('receitas_minhas_pastas');
  if (error) { if (!/receitas_minhas_pastas/.test(error.message)) console.error('receitas pastas', error.message); return []; }
  return (data || []).map(p => ({ id: p.id, nome: p.nome, papel: p.papel }));
}
const podeEditarPasta = p => !!p && (p.papel === 'editor' || p.papel === 'admin');

// Todos os modelos visíveis (os seus e os das pastas). `rotulo` é o nome na lista:
// os seus primeiro; um da pasta com nome repetido ganha " · Pasta" no fim.
async function meusModelos(sb, pastasJa) {
  const [res, pastas] = await Promise.all([
    sb.from('receitas_modelos').select('id, nome, texto, exige_cpf, exige_end, tamanho, vias, vias_layout, chave, pasta_id').order('nome'),
    pastasJa ? Promise.resolve(pastasJa) : minhasPastas(sb)
  ]);
  let { data, error } = res;
  if (error && /pasta_id/.test(error.message)) {
    // banco ainda sem a coluna das pastas
    ({ data, error } = await sb.from('receitas_modelos').select('id, nome, texto, exige_cpf, exige_end, tamanho, vias, vias_layout, chave').order('nome'));
  }
  if (error) throw new Error(error.message);
  const porId = new Map(pastas.map(p => [p.id, p]));
  const ms = (data || []).map(m => {
    const pasta = m.pasta_id ? porId.get(m.pasta_id) : null;
    return {
      id: m.id, nome: m.nome, texto: m.texto, exigeCPF: m.exige_cpf, exigeEnd: m.exige_end,
      tamanho: m.tamanho, vias: m.vias || 1, viasLayout: m.vias_layout || 'lado', chave: m.chave || null,
      pastaId: m.pasta_id || null, pasta: pasta ? pasta.nome : null, podeEditar: m.pasta_id ? podeEditarPasta(pasta) : true
    };
  }).filter(m => !m.pastaId || m.pasta); // pasta que não enxergo mais: fora
  ms.sort((a, b) => (!!a.pastaId - !!b.pastaId) || String(a.pasta || '').localeCompare(String(b.pasta || ''), 'pt-BR') || a.nome.localeCompare(b.nome, 'pt-BR'));
  const usados = new Set();
  ms.forEach(m => {
    if (m.chave) return;
    let rot = m.nome;
    if (usados.has(rot) && m.pasta) rot = m.nome + ' · ' + m.pasta;
    m.rotulo = rot;
    usados.add(rot);
  });
  ms.pastas = pastas;
  return ms;
}
const soReceitas = ms => ms.filter(m => !m.chave);

// A imagem do modelo (marcador [[imagem]]) é pesada: só vem quando o texto pede.
const TEM_IMAGEM = /\[\[\s*imagem\s*\]\]/i;
async function comImagens(sb, modelos) {
  const ids = modelos.filter(m => m && m.id && TEM_IMAGEM.test(m.texto || '')).map(m => m.id);
  if (!ids.length) return modelos;
  const { data, error } = await sb.from('receitas_modelos').select('id, imagem').in('id', ids);
  if (error) throw new Error(error.message);
  const mapa = new Map((data || []).map(x => [x.id, x.imagem || null]));
  modelos.forEach(m => { if (m && mapa.has(m.id)) m.imagem = mapa.get(m.id); });
  return modelos;
}
const IMAGEM_OK = /^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=]+$/;
function imagemValida(v) {
  if (v === null || v === '') return null;
  const t = String(v);
  if (!IMAGEM_OK.test(t)) throw erroDeValidacao('Imagem inválida: use PNG ou JPG.');
  if (t.length > 2000000) throw erroDeValidacao('Imagem grande demais (máximo ~1,5 MB).');
  return t;
}
// documento de cada chave: o seu vale mais que o da pasta (a lista já vem com os seus primeiro)
const docsProprios = ms => {
  const mapa = new Map();
  ms.forEach(m => { if (m.chave && !mapa.has(m.chave)) mapa.set(m.chave, m); });
  return mapa;
};
const pessoais = ms => ms.filter(m => !m.pastaId);
// quem marcou "só os meus" ou está numa pasta de especialidade não consulta a planilha do Google
const semPlanilha = (cab, todos) => !!(cab.soMeus || (todos && todos.pastas && todos.pastas.length));

async function meuCabecalho(sb) {
  // o rodapé fica na coluna antiga `linhas`
  const { data, error } = await sb.from('receitas_cabecalho').select('logo1, logo2, linhas, so_meus').maybeSingle();
  if (error) throw new Error(error.message);
  return data
    ? { logo1: data.logo1, logo2: data.logo2, rodape: data.linhas || '', soMeus: !!data.so_meus }
    : { logo1: null, logo2: null, rodape: '', soMeus: false };
}
// sem as colunas novas (SQL ainda não rodado), segue como antes
const cabecalhoOuPadrao = sb => meuCabecalho(sb).catch(e => { console.error('receitas cabecalho', e.message); return { soMeus: false }; });

function normNome(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase(); }

async function salvarModelo(sb, usuario, m) {
  m = m || {};
  const doc = m.chave ? DOC_POR_CHAVE.get(String(m.chave)) : null;
  if (m.chave && !doc) throw erroDeValidacao('Documento desconhecido.');
  const nome = doc ? doc.nome : String(m.nome || '').replace(/\s+/g, ' ').trim();
  const texto = String(m.texto || '').replace(/\r\n?/g, '\n').trim();
  if (!nome) throw erroDeValidacao('Dê um nome ao modelo.');
  if (nome.length > 120) throw erroDeValidacao('Nome longo demais (máximo 120 caracteres).');
  if (!texto) throw erroDeValidacao('Escreva o texto do modelo.');
  if (texto.length > 20000) throw erroDeValidacao('Texto longo demais.');
  // onde salvar: na conta (null) ou numa pasta em que a pessoa é editora
  const pastaId = m.pastaId ? String(m.pastaId) : null;
  let pasta = null;
  if (pastaId) {
    pasta = (await minhasPastas(sb)).find(p => p.id === pastaId);
    if (!podeEditarPasta(pasta)) throw erroDeValidacao('Você não tem permissão para salvar nessa pasta.');
  }
  if (!m.id && !doc && !pastaId) {
    // modelo novo: o nome não pode repetir o de uma receita da planilha (a lista é uma só)
    const cab = await cabecalhoOuPadrao(sb);
    if (!cab.soMeus) {
      const planilha = await chamarAppsScript('listarReceitas', []).catch(() => []);
      if ((planilha || []).some(r => normNome(r.nome) === normNome(nome))) {
        throw erroDeValidacao('Já existe uma receita com esse nome na lista. Use outro nome.');
      }
    }
  }
  const linha = {
    nome, texto, exige_cpf: !!m.exigeCPF, exige_end: !!m.exigeEnd,
    tamanho: m.tamanho === 'A5' ? 'A5' : 'A4',
    vias: Number(m.vias) === 2 ? 2 : 1, vias_layout: m.viasLayout === 'separadas' ? 'separadas' : 'lado',
    atualizado_em: new Date().toISOString()
  };
  if (doc) linha.chave = doc.chave;
  if (Object.prototype.hasOwnProperty.call(m, 'imagem')) linha.imagem = imagemValida(m.imagem);
  // mexer em modelo de pasta só quem é editor (o banco também confere)
  linha.pasta_id = pastaId;
  if (!pastaId) linha.user_id = usuario.id; // voltando para a conta: fica de quem moveu
  const q = m.id
    ? sb.from('receitas_modelos').update(linha).eq('id', m.id)
    : sb.from('receitas_modelos').insert(Object.assign({ user_id: usuario.id }, linha));
  const { data, error } = await q.select('id').maybeSingle();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) {
      if (pasta) throw erroDeValidacao(doc ? 'A pasta ' + pasta.nome + ' já tem esse documento.' : 'A pasta ' + pasta.nome + ' já tem um modelo com esse nome.');
      throw erroDeValidacao(doc ? 'Você já tem esse documento.' : 'Você já tem um modelo com esse nome.');
    }
    if (/row-level security/i.test(error.message)) throw erroDeValidacao('Você não tem permissão para mudar esse modelo.');
    throw new Error(error.message);
  }
  if (!data) throw erroDeValidacao('Modelo não encontrado ou sem permissão para mudar.');
  return { id: data.id };
}

async function apagarModelo(sb, usuario, id) {
  // o banco só deixa apagar o que é seu ou de pasta em que você é editor
  const { data, error } = await sb.from('receitas_modelos').delete().eq('id', String(id || '')).select('id');
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw erroDeValidacao('Você não tem permissão para apagar esse modelo.');
  return { ok: true };
}

// Passa todos os modelos da conta para a pasta (os de nome repetido ficam e são avisados).
async function moverParaPasta(sb, usuario, pastaId) {
  const pasta = (await minhasPastas(sb)).find(p => p.id === String(pastaId || ''));
  if (!podeEditarPasta(pasta)) throw erroDeValidacao('Você não tem permissão para salvar nessa pasta.');
  const meus = pessoais(await meusModelos(sb, [pasta]));
  const movidos = [], ficaram = [];
  for (let i = 0; i < meus.length; i += 8) {
    await Promise.all(meus.slice(i, i + 8).map(async m => {
      const { error } = await sb.from('receitas_modelos').update({ pasta_id: pasta.id, atualizado_em: new Date().toISOString() })
        .eq('id', m.id).eq('user_id', usuario.id).is('pasta_id', null);
      if (error) ficaram.push({ nome: m.nome, motivo: /duplicate|unique/i.test(error.message) ? 'a pasta já tem um com esse nome' : error.message });
      else movidos.push(m.nome);
    }));
  }
  return { movidos: movidos.length, ficaram };
}

// ---- pessoas da pasta (só quem é admin da pasta vê e muda) ----
const PAPEIS = ['membro', 'editor', 'admin'];
async function pastaQueAdministro(sb, pastaId) {
  const pasta = (await minhasPastas(sb)).find(p => p.id === String(pastaId || ''));
  if (!pasta || pasta.papel !== 'admin') throw erroDeValidacao('Só quem administra a pasta pode mexer nas pessoas.');
  return pasta;
}
async function listarMembros(sb, pastaId) {
  const pasta = await pastaQueAdministro(sb, pastaId);
  const { data, error } = await sb.from('receitas_membros').select('email, papel').eq('pasta_id', pasta.id).order('email');
  if (error) throw new Error(error.message);
  return { pasta: pasta.nome, membros: data || [] };
}
async function salvarMembro(sb, usuario, o) {
  o = o || {};
  const pasta = await pastaQueAdministro(sb, o.pastaId);
  const email = String(o.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw erroDeValidacao('E-mail inválido.');
  const papel = PAPEIS.includes(o.papel) ? o.papel : 'membro';
  if (email === String(usuario.email || '').toLowerCase() && papel !== 'admin') {
    throw erroDeValidacao('Você não pode tirar o seu próprio papel de admin. Peça a outro admin da pasta.');
  }
  const { error } = await sb.from('receitas_membros').upsert({ pasta_id: pasta.id, email, papel }, { onConflict: 'pasta_id,email' });
  if (error) throw new Error(error.message);
  return { ok: true };
}
async function tirarMembro(sb, usuario, o) {
  o = o || {};
  const pasta = await pastaQueAdministro(sb, o.pastaId);
  const email = String(o.email || '').trim().toLowerCase();
  if (email === String(usuario.email || '').toLowerCase()) throw erroDeValidacao('Você não pode se tirar da pasta. Peça a outro admin.');
  const { error } = await sb.from('receitas_membros').delete().eq('pasta_id', pasta.id).eq('email', email);
  if (error) throw new Error(error.message);
  return { ok: true };
}
// nova pasta de especialidade: só quem administra a Sina (o banco confere)
async function criarPasta(sb, usuario, nome) {
  nome = String(nome || '').replace(/\s+/g, ' ').trim();
  if (!nome || nome.length > 60) throw erroDeValidacao('Dê um nome à pasta (até 60 caracteres).');
  const { data, error } = await sb.from('receitas_pastas').insert({ nome }).select('id').maybeSingle();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw erroDeValidacao('Já existe uma pasta com esse nome.');
    if (/row-level security/i.test(error.message)) throw erroDeValidacao('Só quem administra a Sina cria pastas.');
    throw new Error(error.message);
  }
  const { error: e2 } = await sb.from('receitas_membros').insert({ pasta_id: data.id, email: String(usuario.email || '').toLowerCase(), papel: 'admin' });
  if (e2 && !/duplicate|unique/i.test(e2.message)) throw new Error(e2.message);
  return { id: data.id };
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
  // logo 1 = esquerda, logo 2 = direita (uma só pode ficar em qualquer lado)
  const linha = {
    user_id: usuario.id, logo1: logoValida(c.logo1), logo2: logoValida(c.logo2),
    linhas: String(c.rodape || '').replace(/\r\n?/g, '\n').trim().slice(0, 1000),
    atualizado_em: new Date().toISOString()
  };
  const { error } = await sb.from('receitas_cabecalho').upsert(linha, { onConflict: 'user_id' });
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function salvarSoMeus(sb, usuario, valor) {
  const { error } = await sb.from('receitas_cabecalho')
    .upsert({ user_id: usuario.id, so_meus: !!valor, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw new Error(error.message);
  return { ok: true, soMeus: !!valor };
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
  const nomes = f => proprios.filter(f).map(m => m.rotulo || m.nome);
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

// Data de hoje em Brasília + n dias, em dd/mm/aaaa.
function hojeMais(n) {
  const [d, m, a] = dataHoje().split('/').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d + n));
  const z = x => String(x).padStart(2, '0');
  return z(t.getUTCDate()) + '/' + z(t.getUTCMonth() + 1) + '/' + t.getUTCFullYear();
}

// Quais documentos opcionais estão ativos e os campos de cada um (mesmas regras do app).
function docsAtivos(p) {
  const inteiro = v => /^\d+$/.test(String(v == null ? '' : v).trim()) ? parseInt(v, 10) : NaN;
  const ativos = [];
  const dAt = inteiro(p.diasAtestado);
  if (dAt >= 1) ativos.push({ chave: 'atestado', extras: { DIAS_ATESTADO: String(dAt), DATA_FIM_ATESTADO: hojeMais(dAt - 1), CID: String(p.cid || '').trim() } });
  const esp = String(p.ambEspecialidade || '').trim();
  if (esp) {
    const sRaw = String(p.ambSemanas == null ? '' : p.ambSemanas).trim();
    const s = /^-?\d+$/.test(sRaw) ? parseInt(sRaw, 10) : NaN;
    if (!(s >= 0)) throw erroDeValidacao('Informe as semanas do retorno (use 0 se for na vaga).');
    ativos.push({ chave: 'amb', extras: { ESPECIALIDADE: esp, RETORNO_SEMANAS: s === 0 ? 'na vaga.' : (s === 1 ? 'em 1 semana' : 'em ' + s + ' semanas') } });
  }
  const dSut = inteiro(p.diasRetiradaPontos);
  if (dSut >= 1) ativos.push({ chave: 'sutura', extras: { DIAS_RETIRADA_PONTOS: String(dSut), DATA_RETIRADA_PONTOS: hojeMais(dSut) } });
  const psEsp = String(p.psEspecialidade || '').trim();
  if (psEsp) {
    const dt = String(p.psData || '').trim(), hr = String(p.psHora || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dt) || !/^\d{2}:\d{2}$/.test(hr)) throw erroDeValidacao('Informe a data e a hora do retorno ao PS.');
    const [a, m, d] = dt.split('-');
    const dataF = d + '/' + m + '/' + a;
    ativos.push({ chave: 'ps', extras: { PS_DATA: dataF, PS_HORA: hr, PS_ESPECIALIDADE: psEsp, PS_RETORNO_TEXTO: 'no dia ' + dataF + ' às ' + hr + ' na ' + psEsp } });
  }
  const motivo = String(p.motivoUBS || '').trim();
  if (motivo) ativos.push({ chave: 'ubs', extras: { MOTIVO_UBS: motivo } });
  return ativos;
}

function nomeDoArquivo(nome) {
  const agora = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date());
  return 'Documentos - ' + nome + ' - ' + agora.replace(':', '') + '.pdf';
}

async function emitir(sb, p) {
  p = p || {};
  const selecionadas = Array.isArray(p.receitas) ? p.receitas.map(String) : [];
  const [todos, cab] = await Promise.all([meusModelos(sb), cabecalhoOuPadrao(sb)]);
  const porNome = new Map(soReceitas(todos).map(m => [m.rotulo, m]));
  const docs = docsProprios(todos);
  const proprias = selecionadas.filter(n => porNome.has(n));
  const daPlanilha = selecionadas.filter(n => !porNome.has(n));
  const ativos = docsAtivos(p);
  const docsMeus = ativos.filter(a => docs.has(a.chave));
  const docsGoogle = ativos.filter(a => !docs.has(a.chave));
  if (semPlanilha(cab, todos)) {
    if (daPlanilha.length) throw erroDeValidacao('Modelo não encontrado: ' + daPlanilha.join(', ') + '. Recarregue a página.');
    if (docsGoogle.length) throw erroDeValidacao('Você ainda não tem modelo de ' + docsGoogle.map(a => DOC_POR_CHAVE.get(a.chave).nome).join(', ') + '. Crie ou importe em Meus modelos.');
  }
  if (!String(p.nome || '').trim()) throw erroDeValidacao('Informe o nome do paciente.');
  if (!selecionadas.length && !ativos.length) {
    throw erroDeValidacao('Selecione ao menos um documento: receita(s), atestado, encaminhamento, cuidados pós sutura, retorno ao PS ou carta à UBS.');
  }
  const usados = proprias.map(n => porNome.get(n)).concat(docsMeus.map(a => docs.get(a.chave)));
  validarProprios(p, usados);
  const imagens = comImagens(sb, usados).then(() => null, e => e); // em paralelo com o Apps Script

  // o que ainda é da planilha vai para o Apps Script (documentos próprios saem do pedido)
  let gas = { pdfs: [], receitasGeradas: [] };
  if (daPlanilha.length || docsGoogle.length) {
    const pedido = Object.assign({}, p, { receitas: daPlanilha });
    const limpar = { atestado: ['diasAtestado'], amb: ['ambEspecialidade'], sutura: ['diasRetiradaPontos'], ps: ['psEspecialidade'], ubs: ['motivoUBS'] };
    docsMeus.forEach(a => limpar[a.chave].forEach(k => { pedido[k] = ''; }));
    gas = await chamarAppsScript('gerarPdfs', [pedido]);
  }
  const geradas = Array.isArray(gas.receitasGeradas) ? gas.receitasGeradas : daPlanilha;
  const pdfPlanilha = new Map(geradas.map((n, i) => [n, gas.pdfs[i]]));
  const pdfDocGoogle = new Map(docsGoogle.map((a, i) => [a.chave, (gas.pdfs || [])[geradas.length + i]]));

  // receitas na ordem em que foram escolhidas, depois os documentos na ordem fixa
  const erroImagens = await imagens;
  if (erroImagens) throw erroImagens;
  const campos = camposDoPaciente(p);
  const b64 = async (modelo, extras) => Buffer.from(await pdfDoModeloComVias(modelo, cab, Object.assign({}, campos, extras || {}))).toString('base64');
  const lista = [];
  for (const n of selecionadas) {
    if (porNome.has(n)) lista.push(await b64(porNome.get(n)));
    else if (pdfPlanilha.has(n)) lista.push(pdfPlanilha.get(n));
  }
  for (const a of ativos) {
    if (docs.has(a.chave)) lista.push(await b64(docs.get(a.chave), a.extras));
    else if (pdfDocGoogle.get(a.chave)) lista.push(pdfDocGoogle.get(a.chave));
  }
  if (!lista.length) throw erroDeValidacao('Nenhum documento pôde ser gerado. Verifique seus modelos.');
  return { pdfBase64: await juntarPdfs(lista), nomeArquivo: nomeDoArquivo(campos.NOME) };
}

const EXEMPLO_DOCS = {
  DIAS_ATESTADO: '3', DATA_FIM_ATESTADO: hojeMais(2), CID: 'NC32 - Fratura do rádio', ESPECIALIDADE: 'Cirurgia Geral',
  RETORNO_SEMANAS: 'em 2 semanas', DIAS_RETIRADA_PONTOS: '10', DATA_RETIRADA_PONTOS: hojeMais(10), PS_DATA: hojeMais(7),
  PS_HORA: '14:00', PS_ESPECIALIDADE: 'Cirurgia Geral', PS_RETORNO_TEXTO: 'no dia ' + hojeMais(7) + ' às 14:00 na Cirurgia Geral',
  MOTIVO_UBS: 'acompanhamento de ferida operatória'
};

async function previa(sb, m) {
  const exemplo = Object.assign({}, EXEMPLO_DOCS, {
    NOME: 'Maria da Silva', DATA: dataHoje(), CPF: '000.000.000-00',
    END: 'Rua Exemplo, 123 - Centro, Curitiba/PR - CEP 80000-000', SEXO: 'Feminino', nomeComSexo: 'Maria da Silva (Feminino)'
  });
  m = m || {};
  const modelo = {
    nome: String(m.nome || 'Prévia'), texto: String(m.texto || ''), exigeCPF: !!m.exigeCPF, exigeEnd: !!m.exigeEnd,
    tamanho: m.tamanho === 'A5' ? 'A5' : 'A4', vias: Number(m.vias) === 2 ? 2 : 1, viasLayout: m.viasLayout === 'separadas' ? 'separadas' : 'lado',
    imagem: m.imagem ? imagemValida(m.imagem) : null
  };
  const cab = await meuCabecalho(sb);
  return { pdfBase64: Buffer.from(await pdfDoModeloComVias(modelo, cab, exemplo)).toString('base64'), nomeArquivo: 'Previa - ' + modelo.nome + '.pdf' };
}

// Prévia da Carta à UBS a partir do próprio modelo (mesma lógica do Apps Script).
function contextoUBSDoTexto(texto) {
  const t = String(texto || '').replace(/\*\*/g, '');
  const m = /<<\s*MOTIVO_UBS\s*>>/.exec(t);
  if (!m) return { ok: false, erro: 'Seu modelo de Carta à UBS não tem o campo <<MOTIVO_UBS>>.' };
  let antes = t.substring(Math.max(0, m.index - 250), m.index);
  let depois = t.substring(m.index + m[0].length, m.index + m[0].length + 250);
  const cA = Math.max(antes.lastIndexOf('.'), antes.lastIndexOf('\n'));
  if (cA !== -1) antes = antes.substring(cA + 1);
  antes = antes.replace(/^\s+/, '');
  const cands = [depois.indexOf('.'), depois.indexOf('\n')].filter(i => i !== -1);
  depois = depois.substring(0, cands.length ? Math.min(...cands) + 1 : depois.length);
  const hoje = dataHoje();
  return { ok: true, antes: antes.replace(/<<\s*DATA\s*>>/g, hoje), depois: depois.replace(/<<\s*DATA\s*>>/g, hoje) };
}

// ---------------------------------------------------------------------------
// Importar da planilha: o Apps Script devolve o texto de cada Doc, em lotes
// ---------------------------------------------------------------------------
const CAMPO_PACIENTE = /<<\s*(NOME|DATA|CPF|END|SEXO)\s*>>/i;

// Tira do texto de uma receita o que a Sina já põe sozinha (paciente, data,
// assinatura). Devolve { texto, tiradas }.
function limparTextoImportado(texto, ehDocumento, manterVias) {
  const tiradas = [];
  let rotuloVia = false;
  let linhas = String(texto || '').replace(/\r\n?/g, '\n').split('\n');
  linhas = linhas.filter(l => {
    const s = l.replace(/\*\*/g, '').trim();
    if (!s) return true;
    const assinatura = /^[_.\-–—\s]{5,}$/.test(s) || /^(assinatura|carimbo)(\s+(e|do|da)\s+(carimbo|assinatura|m[eé]dic[oa]|prescritor|profissional))*\s*:?[\s_.]*$/i.test(s);
    const resto = s.replace(/<<[^>]*>>/g, '').replace(/\b(paciente|nome|data|cpf|endere[çc]o|sexo)\b/gi, '').replace(/[\s:,.\-–_()|/]/g, '');
    // em documento, só tira a linha de rótulo ("Paciente: <<NOME>>"), não frases com o nome
    const soPaciente = CAMPO_PACIENTE.test(s) && resto.length < 15 && (!ehDocumento || /^(paciente|nome|data|cpf|endere[çc]o)\s*:/i.test(s));
    const via = !manterVias && /^\d\s*[ªa°º.]?\s*via\b/i.test(s) && s.length < 40;
    if (via) rotuloVia = true;
    if (assinatura || soPaciente || via) { tiradas.push(s); return false; }
    return true;
  });
  const out = [];
  linhas.forEach(l => { if (l.trim() || (out.length && out[out.length - 1].trim())) out.push(l); });
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return { texto: out.join('\n'), tiradas, rotuloVia };
}

// Doc deitado com o mesmo texto duas vezes = receita de duas vias lado a lado.
function detectarDuasVias(texto) {
  const l = texto.split('\n');
  for (const meio of [Math.floor(l.length / 2), Math.ceil(l.length / 2)]) {
    const a = l.slice(0, meio).join('\n').trim(), b = l.slice(meio).join('\n').trim();
    if (a && a === b) return a;
  }
  return null;
}

// Monta o texto do modelo a partir do Docs. Com várias folhas, cada folha ganha o
// seu layout: [[duas vias]] (mesmo texto duas vezes na A4 deitada) ou
// [[folha deitada]] (imagem à esquerda, texto à direita).
const RE_QUEBRA = /^[ \t]*\[\[\s*nova\s+p[aá]gina\s*\]\][ \t]*$/gim;
const RE_DUAS = /^[ \t]*\[\[\s*duas\s+vias\s*\]\][ \t]*\n?/gim;
const RE_IMG = /^[ \t]*\[\[\s*imagem\s*\]\][ \t]*$/im;
function montarFolhas(it, ehDocumento) {
  const bruto = String(it.texto || '').replace(/\r\n?/g, '\n');
  const partes = bruto.split(RE_QUEBRA).filter(t => t.trim());
  const tiradas = [], avisos = [];
  const marcouDuas = t => { RE_DUAS.lastIndex = 0; const r = RE_DUAS.test(t); RE_DUAS.lastIndex = 0; return r; };
  if (partes.length <= 1) {
    let { texto, tiradas: tr, rotuloVia } = limparTextoImportado(bruto.replace(RE_DUAS, ''), ehDocumento, false);
    tiradas.push(...tr);
    let vias = 1, layout = 'lado';
    if (marcouDuas(bruto) || it.duasVias) vias = 2;
    else if (it.deitado && RE_IMG.test(texto)) texto = '[[folha deitada]]\n' + texto;
    else if (it.deitado) {
      const unica = detectarDuasVias(texto);
      if (unica) { texto = unica; vias = 2; } else avisos.push('era uma folha deitada: confira o texto');
    }
    if (vias === 1 && rotuloVia && !/\[\[\s*folha/i.test(texto)) { vias = 2; layout = it.deitado ? 'lado' : 'separadas'; }
    return { texto, vias, layout, tiradas, avisos };
  }
  const folhas = partes.map((parte, i) => {
    const duas = marcouDuas(parte);
    const limpo = limparTextoImportado(parte.replace(RE_DUAS, ''), ehDocumento, false);
    tiradas.push(...limpo.tiradas);
    let t = limpo.texto;
    if (duas) return '[[duas vias]]\n' + t;
    const unica = detectarDuasVias(t);
    if (unica) return '[[duas vias]]\n' + unica;
    if (it.deitado && RE_IMG.test(t)) return '[[folha deitada]]\n' + t;
    if (it.deitado) avisos.push('folha ' + (i + 1) + ' era deitada: confira o layout');
    return t;
  });
  return { texto: folhas.join('\n[[nova página]]\n'), vias: 1, layout: 'lado', tiradas, avisos };
}

async function importarLote(sb, usuario, o) {
  const inicio = Math.max(0, parseInt((o && o.inicio) || 0, 10));
  const r = await chamarAppsScript('exportarModelos', [{ inicio, qtd: 6 }]);
  // `somente`: chaves de documento ou nomes de receita; atualiza o modelo que já existe
  // (seu ou de pasta em que você é editor). Sem `somente`, só mexe nos da sua conta.
  const somente = Array.isArray(o && o.somente) ? new Set(o.somente.map(String)) : null;
  const todos = await meusModelos(sb);
  const existentes = somente ? todos.filter(m => m.podeEditar) : pessoais(todos);
  const porNome = new Map();
  soReceitas(existentes).forEach(m => { if (!porNome.has(m.nome)) porNome.set(m.nome, m); });
  const docs = docsProprios(existentes);
  const feitos = [], avisos = [];
  for (const it of r.itens || []) {
    if (somente && !somente.has(it.chave || '') && !somente.has(it.nome)) continue;
    if (it.erro || !String(it.texto || '').trim()) { avisos.push({ nome: it.nome, motivo: it.erro ? 'não abriu: ' + it.erro : 'documento vazio' }); continue; }
    const doc = it.chave ? DOC_POR_CHAVE.get(it.chave) : null;
    const f = montarFolhas(it, !!doc);
    let texto = f.texto;
    const vias = f.vias, layout = f.layout;
    const limpo = { tiradas: f.tiradas };
    f.avisos.forEach(m => avisos.push({ nome: it.nome, motivo: m }));
    if (!texto.trim()) { avisos.push({ nome: it.nome, motivo: 'sobrou só cabeçalho: escreva a medicação' }); texto = '(escreva aqui)'; }
    const conhecidos = new Set(['NOME', 'DATA', 'CPF', 'END', 'SEXO'].concat(doc ? doc.campos : []));
    const estranhos = [...new Set((texto.match(/<<\s*([A-Z_]+)\s*>>/g) || []).map(x => x.replace(/[<>\s]/g, '')))].filter(k => !conhecidos.has(k));
    if (estranhos.length) avisos.push({ nome: it.nome, motivo: 'campo que a Sina não preenche: ' + estranhos.map(k => '<<' + k + '>>').join(', ') });
    if (TEM_IMAGEM.test(texto) && !(it.imagem && IMAGEM_OK.test(it.imagem) && it.imagem.length <= 2000000)) avisos.push({ nome: it.nome, motivo: 'a imagem não veio (formato ou tamanho): envie de novo no editor' });
    if (limpo.tiradas.length) avisos.push({ nome: it.nome, motivo: 'tirei linhas que a Sina já põe: ' + limpo.tiradas.slice(0, 3).join(' | ') });
    const linha = {
      nome: doc ? doc.nome : it.nome, texto: texto.slice(0, 20000), exige_cpf: !!it.exigeCPF, exige_end: !!it.exigeEnd,
      tamanho: it.a5 ? 'A5' : 'A4', vias, vias_layout: layout, imagem: it.imagem && IMAGEM_OK.test(it.imagem) && it.imagem.length <= 2000000 ? it.imagem : null, chave: doc ? doc.chave : null, atualizado_em: new Date().toISOString()
    };
    const atual = doc ? docs.get(doc.chave) : porNome.get(it.nome);
    const q = atual
      ? sb.from('receitas_modelos').update(linha).eq('id', atual.id)
      : sb.from('receitas_modelos').insert(Object.assign({ user_id: usuario.id }, linha));
    const { error } = await q;
    if (error) { avisos.push({ nome: it.nome, motivo: error.message }); continue; }
    feitos.push(linha.nome);
  }
  return { total: r.total, proximo: r.proximo, feitos, avisos };
}

async function executar(fn, args, c) {
  const sb = c && c.sb, usuario = c && c.usuario;
  if (fn === 'acesso') return { ok: true };
  if (fn === 'buscarCEP') return buscarCEP(args[0]);
  if (fn === 'buscarCID11') return chamarAppsScript('buscarCID11', args.slice(0, 1));
  if (fn === 'listarReceitas') {
    // se as tabelas de modelos ainda não existirem, a lista da planilha continua funcionando
    const [todos, cab] = await Promise.all([meusModelos(sb).catch(e => { console.error('receitas modelos', e.message); return []; }), cabecalhoOuPadrao(sb)]);
    const meus = soReceitas(todos).map(m => ({ nome: m.rotulo, exigeCPF: m.exigeCPF, exigeEnd: m.exigeEnd, proprio: true, grupo: m.pasta || undefined }));
    if (semPlanilha(cab, todos)) return meus;
    const nomes = new Set(meus.map(m => m.nome));
    const planilha = await chamarAppsScript('listarReceitas', []);
    return (planilha || []).filter(r => !nomes.has(r.nome)).concat(meus);
  }
  if (fn === 'listarExigenciasDocumentos') {
    const [todos, cab] = await Promise.all([meusModelos(sb).catch(() => []), cabecalhoOuPadrao(sb)]);
    const docs = docsProprios(todos);
    const base = (semPlanilha(cab, todos) || docs.size === DOCS.length) ? [] : await chamarAppsScript('listarExigenciasDocumentos', []);
    return DOCS.map(d => {
      const meu = docs.get(d.chave);
      if (meu) return { chave: d.chave, nome: d.nome, exigeCPF: meu.exigeCPF, exigeEnd: meu.exigeEnd };
      return (base || []).find(x => x.chave === d.chave) || { chave: d.chave, nome: d.nome, exigeCPF: false, exigeEnd: false };
    });
  }
  if (fn === 'getContextoUBS') {
    const [todos, cab] = await Promise.all([meusModelos(sb).catch(() => []), cabecalhoOuPadrao(sb)]);
    const meu = docsProprios(todos).get('ubs');
    if (meu) return contextoUBSDoTexto(meu.texto);
    if (semPlanilha(cab, todos)) return { ok: false, erro: 'Você ainda não tem modelo de Carta à UBS.' };
    return chamarAppsScript('getContextoUBS', []);
  }
  if (fn === 'emitirDocumentos') return emitir(sb, args[0]);
  if (fn === 'listarMeusModelos') {
    const [modelos, cabecalho, admin] = await Promise.all([meusModelos(sb).then(ms => comImagens(sb, ms)), meuCabecalho(sb), sb.rpc('eh_admin')]);
    return { modelos, cabecalho, documentos: DOCS, pastas: modelos.pastas || [], adminSina: !!(admin && admin.data === true) };
  }
  if (fn === 'salvarModelo') return salvarModelo(sb, usuario, args[0]);
  if (fn === 'apagarModelo') return apagarModelo(sb, usuario, args[0]);
  if (fn === 'moverParaPasta') return moverParaPasta(sb, usuario, args[0]);
  if (fn === 'listarMembros') return listarMembros(sb, args[0]);
  if (fn === 'salvarMembro') return salvarMembro(sb, usuario, args[0]);
  if (fn === 'tirarMembro') return tirarMembro(sb, usuario, args[0]);
  if (fn === 'criarPasta') return criarPasta(sb, usuario, args[0]);
  if (fn === 'salvarCabecalho') return salvarCabecalho(sb, usuario, args[0]);
  if (fn === 'salvarSoMeus') return salvarSoMeus(sb, usuario, args[0]);
  if (fn === 'importarLote') return importarLote(sb, usuario, args[0]);
  if (fn === 'previaModelo') return previa(sb, args[0]);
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
