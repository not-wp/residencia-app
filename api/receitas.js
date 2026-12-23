// POST /api/receitas  { fn, args }
// Header: Authorization: Bearer <token da sessão do Supabase>
//
// App de receitas e documentos clínicos (página /receitas). Mesma conta da Sina,
// mas só entra quem está em `receitas_acesso` ou numa pasta (tem_acesso_receitas()).
// Os modelos ficam no banco e o PDF é montado aqui (lib/receitas-pdf.js). O Web App
// do Apps Script (receitas/SinaReceitas.gs) só faz a busca de CID-11.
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
// Tudo sai da Sina; o Apps Script só faz a busca de CID-11.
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

// Comunidades (no banco: receitas_pastas) que a pessoa enxerga, com o papel dela
// (membro, editor, admin) e quantas pessoas têm. `abertas` = qualquer um pode criar
// (SQL receitas-comunidades.sql rodado). Sem nada disso no banco, cai no formato antigo.
async function minhasPastas(sb) {
  let { data, error } = await sb.rpc('receitas_minhas_comunidades');
  const abertas = !error;
  if (error) {
    ({ data, error } = await sb.rpc('receitas_minhas_pastas'));
    if (error) { if (!/receitas_minhas_pastas/.test(error.message)) console.error('receitas comunidades', error.message); return []; }
  }
  const lista = (data || []).map(p => ({ id: p.id, nome: p.nome, papel: p.papel, pessoas: p.pessoas == null ? null : Number(p.pessoas), cor: corValida(p.cor) }));
  lista.abertas = abertas;
  return lista;
}
const CORES_COMUNIDADE = ['verde', 'azul', 'roxo', 'rosa', 'vermelho', 'laranja', 'amarelo', 'cinza'];
const corValida = c => CORES_COMUNIDADE.includes(c) ? c : 'verde';
const podeEditarPasta = p => !!p && (p.papel === 'editor' || p.papel === 'admin');

// Em que outras comunidades cada modelo aparece (além da de origem, pasta_id).
// Sem a tabela no banco (SQL ainda não rodado), nenhum compartilhamento.
async function ligacoes(sb) {
  const { data, error } = await sb.from('receitas_modelo_comunidades').select('modelo_id, pasta_id');
  if (error) { if (!/receitas_modelo_comunidades/.test(error.message)) console.error('receitas ligacoes', error.message); return null; }
  const mapa = new Map();
  (data || []).forEach(l => { if (!mapa.has(l.modelo_id)) mapa.set(l.modelo_id, []); mapa.get(l.modelo_id).push(l.pasta_id); });
  return mapa;
}

// Todos os modelos visíveis (os seus e os das comunidades), cada um UMA vez, mesmo
// que esteja em várias comunidades. `rotulo` é o nome na lista: os seus primeiro;
// um de comunidade com nome repetido ganha " · Comunidade" no fim.
// `pastaId` = comunidade de origem (quem é editor lá muda o texto);
// `comunidadeIds` = as comunidades da pessoa em que o modelo aparece;
// `tambemEm` = as outras comunidades (além da origem) em que ele está.
async function meusModelos(sb, pastasJa) {
  const [res, pastas, ligas] = await Promise.all([
    sb.from('receitas_modelos').select('id, nome, texto, exige_cpf, exige_end, tamanho, vias, vias_layout, chave, pasta_id').order('nome'),
    pastasJa ? Promise.resolve(pastasJa) : minhasPastas(sb),
    ligacoes(sb)
  ]);
  let { data, error } = res;
  if (error && /pasta_id/.test(error.message)) {
    // banco ainda sem a coluna das pastas
    ({ data, error } = await sb.from('receitas_modelos').select('id, nome, texto, exige_cpf, exige_end, tamanho, vias, vias_layout, chave').order('nome'));
  }
  if (error) throw new Error(error.message);
  const porId = new Map(pastas.map(p => [p.id, p]));
  const ordem = new Map(pastas.map((p, i) => [p.id, i]));
  const ms = (data || []).map(m => {
    const origem = m.pasta_id ? porId.get(m.pasta_id) : null;
    const tambemEm = ((ligas && ligas.get(m.id)) || []).filter(id => id !== m.pasta_id);
    const ids = (origem ? [origem.id] : []).concat(tambemEm.filter(id => porId.has(id)).sort((a, b) => ordem.get(a) - ordem.get(b)));
    const primeira = ids.length ? porId.get(ids[0]) : null;
    return {
      id: m.id, nome: m.nome, texto: m.texto, exigeCPF: m.exige_cpf, exigeEnd: m.exige_end,
      tamanho: m.tamanho, vias: m.vias || 1, viasLayout: m.vias_layout || 'lado', chave: m.chave || null,
      pastaId: m.pasta_id || null, pasta: primeira ? primeira.nome : null, cor: primeira ? primeira.cor : null,
      comunidadeIds: ids, comunidades: ids.map(id => porId.get(id).nome), cores: ids.map(id => porId.get(id).cor), tambemEm,
      podeEditar: m.pasta_id ? podeEditarPasta(origem) : true
    };
  }).filter(m => !m.pastaId || m.comunidadeIds.length); // comunidade que não enxergo mais: fora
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
  ms.compartilha = !!ligas;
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
// Documento de cada chave. Com mais de um (o seu e o de comunidades, ou de duas
// comunidades), vale o que a pessoa escolheu na tela (`escolhas` = {chave: id});
// sem escolha, o seu vale mais que o de comunidade (a lista já vem com os seus primeiro).
const docsProprios = (ms, escolhas) => {
  const mapa = new Map();
  const esc = escolhas && typeof escolhas === 'object' ? escolhas : {};
  ms.forEach(m => { if (m.chave && !mapa.has(m.chave)) mapa.set(m.chave, m); });
  ms.forEach(m => { if (m.chave && esc[m.chave] && String(esc[m.chave]) === m.id) mapa.set(m.chave, m); });
  return mapa;
};
// as opções de cada documento, para a pessoa escolher quando há mais de uma
const opcoesDeDoc = ms => {
  const mapa = new Map();
  ms.forEach(m => { if (m.chave) { if (!mapa.has(m.chave)) mapa.set(m.chave, []); mapa.get(m.chave).push({ id: m.id, rotulo: m.pasta || 'Meu modelo' }); } });
  return mapa;
};
const pessoais = ms => ms.filter(m => !m.pastaId);

async function meuCabecalho(sb) {
  // o rodapé fica na coluna antiga `linhas`
  const { data, error } = await sb.from('receitas_cabecalho').select('logo1, logo2, linhas').maybeSingle();
  if (error) throw new Error(error.message);
  return data
    ? { logo1: data.logo1, logo2: data.logo2, rodape: data.linhas || '' }
    : { logo1: null, logo2: null, rodape: '' };
}
// sem as colunas novas (SQL ainda não rodado), segue como antes
const cabecalhoOuPadrao = sb => meuCabecalho(sb).catch(e => { console.error('receitas cabecalho', e.message); return {}; });

// Logos e rodapé de cada comunidade (id -> {logo1, logo2, rodape}). Só entra a que
// tem algo configurado; sem as colunas no banco (SQL não rodado), nenhuma.
async function cabecalhosDasComunidades(sb, ids) {
  const mapa = new Map();
  ids = [...new Set((ids || []).filter(Boolean))];
  if (!ids.length) return mapa;
  const { data, error } = await sb.from('receitas_pastas').select('id, logo1, logo2, rodape').in('id', ids);
  if (error) { if (!/logo1|rodape/.test(error.message)) console.error('receitas cabecalho comunidade', error.message); return mapa; }
  (data || []).forEach(c => {
    if (c.logo1 || c.logo2 || String(c.rodape || '').trim()) mapa.set(c.id, { logo1: c.logo1 || null, logo2: c.logo2 || null, rodape: c.rodape || '' });
  });
  return mapa;
}
// De qual comunidade sai o cabeçalho do modelo: a que a pessoa está usando (filtro
// da tela), se o modelo estiver nela; senão a de origem ou a primeira dela.
function comunidadeDoModelo(m, preferida) {
  if (!m || !m.pastaId) return null;
  const ids = m.comunidadeIds || [m.pastaId];
  if (preferida && ids.includes(preferida)) return preferida;
  return ids[0] || null;
}
function cabecalhoDoModelo(m, preferida, cabsCom, pessoal) {
  const cid = comunidadeDoModelo(m, preferida);
  return (cid && cabsCom.get(cid)) || pessoal;
}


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
    if (!podeEditarPasta(pasta)) throw erroDeValidacao('Você não tem permissão para salvar nessa comunidade.');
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
  if (m.id && !pastaId) {
    // voltando para a conta: sai das outras comunidades antes (o banco só deixa enquanto há origem)
    const { error: eL } = await sb.from('receitas_modelo_comunidades').delete().eq('modelo_id', String(m.id));
    if (eL && !/receitas_modelo_comunidades/.test(eL.message)) throw new Error(eL.message);
  }
  const q = m.id
    ? sb.from('receitas_modelos').update(linha).eq('id', m.id)
    : sb.from('receitas_modelos').insert(Object.assign({ user_id: usuario.id }, linha));
  const { data, error } = await q.select('id').maybeSingle();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) {
      if (pasta) throw erroDeValidacao(doc ? 'A comunidade ' + pasta.nome + ' já tem esse documento.' : 'A comunidade ' + pasta.nome + ' já tem um modelo com esse nome.');
      throw erroDeValidacao(doc ? 'Você já tem esse documento.' : 'Você já tem um modelo com esse nome.');
    }
    if (/row-level security/i.test(error.message)) throw erroDeValidacao('Você não tem permissão para mudar esse modelo.');
    throw new Error(error.message);
  }
  if (!data) throw erroDeValidacao('Modelo não encontrado ou sem permissão para mudar.');
  const avisos = Array.isArray(m.tambemEm) ? await acertarComunidades(sb, data.id, pastaId, m.tambemEm) : [];
  return { id: data.id, avisos };
}

// Deixa o modelo nas comunidades pedidas (além da de origem). Só mexe nas comunidades
// em que a pessoa é editora; as outras ficam como estão. Não põe numa comunidade que já
// tem modelo com o mesmo nome (ou o mesmo documento): avisa e segue.
async function acertarComunidades(sb, modeloId, origemId, pedidas) {
  const todos = await meusModelos(sb);
  const minhas = todos.pastas || [];
  if (!todos.compartilha) return pedidas.length ? ['Para pôr um modelo em mais de uma comunidade, rode antes o SQL novo no Supabase.'] : [];
  const editaveis = new Set(minhas.filter(podeEditarPasta).map(p => p.id));
  const eu = todos.find(x => x.id === modeloId);
  const atuais = new Set(eu ? eu.tambemEm : []);
  const querer = new Set((origemId ? pedidas : []).map(String).filter(id => id !== origemId && editaveis.has(id)));
  const nomeDe = id => (minhas.find(p => p.id === id) || {}).nome || 'comunidade';
  const avisos = [];
  const tirar = [...atuais].filter(id => editaveis.has(id) && !querer.has(id) || id === origemId);
  const por = [];
  for (const id of querer) {
    if (atuais.has(id)) continue;
    const choca = todos.find(x => x.id !== modeloId && x.comunidadeIds.includes(id) &&
      (eu && eu.chave ? x.chave === eu.chave : (!x.chave && eu && x.nome === eu.nome)));
    if (choca) { avisos.push(nomeDe(id) + ' já tem ' + (eu.chave ? 'esse documento' : 'um modelo com esse nome') + ', ficou de fora.'); continue; }
    por.push({ modelo_id: modeloId, pasta_id: id });
  }
  if (tirar.length) {
    const { error } = await sb.from('receitas_modelo_comunidades').delete().eq('modelo_id', modeloId).in('pasta_id', tirar);
    if (error) throw new Error(error.message);
  }
  if (por.length) {
    const { error } = await sb.from('receitas_modelo_comunidades').insert(por);
    if (error) {
      if (/row-level security/i.test(error.message)) throw erroDeValidacao('Só quem é editor na comunidade de origem do modelo e na comunidade de destino pode compartilhar.');
      if (!/duplicate|unique/i.test(error.message)) throw new Error(error.message);
    }
  }
  return avisos;
}

// Só ajustar em quais comunidades o modelo aparece (para quem não muda o texto, mas é
// editor numa das comunidades em que ele está e quer tirá-lo de lá).
async function comunidadesDoModelo(sb, o) {
  o = o || {};
  const todos = await meusModelos(sb);
  const m = todos.find(x => x.id === String(o.id || ''));
  if (!m || !m.pastaId) throw erroDeValidacao('Modelo não encontrado.');
  const avisos = await acertarComunidades(sb, m.id, m.pastaId, Array.isArray(o.tambemEm) ? o.tambemEm : []);
  return { ok: true, avisos };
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
  if (!podeEditarPasta(pasta)) throw erroDeValidacao('Você não tem permissão para salvar nessa comunidade.');
  const meus = pessoais(await meusModelos(sb, [pasta]));
  const movidos = [], ficaram = [];
  for (let i = 0; i < meus.length; i += 8) {
    await Promise.all(meus.slice(i, i + 8).map(async m => {
      const { error } = await sb.from('receitas_modelos').update({ pasta_id: pasta.id, atualizado_em: new Date().toISOString() })
        .eq('id', m.id).eq('user_id', usuario.id).is('pasta_id', null);
      if (error) ficaram.push({ nome: m.nome, motivo: /duplicate|unique/i.test(error.message) ? 'a comunidade já tem um com esse nome' : error.message });
      else movidos.push(m.nome);
    }));
  }
  return { movidos: movidos.length, ficaram };
}

// ---- pessoas da pasta (só quem é admin da pasta vê e muda) ----
const PAPEIS = ['membro', 'editor', 'admin'];
async function pastaQueAdministro(sb, pastaId) {
  const pasta = (await minhasPastas(sb)).find(p => p.id === String(pastaId || ''));
  if (!pasta || pasta.papel !== 'admin') throw erroDeValidacao('Só quem administra a comunidade pode mexer nas pessoas.');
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
    throw erroDeValidacao('Você não pode tirar o seu próprio papel de admin. Peça a outro admin da comunidade.');
  }
  const { error } = await sb.from('receitas_membros').upsert({ pasta_id: pasta.id, email, papel }, { onConflict: 'pasta_id,email' });
  if (error) throw new Error(error.message);
  return { ok: true };
}
async function tirarMembro(sb, usuario, o) {
  o = o || {};
  const pasta = await pastaQueAdministro(sb, o.pastaId);
  const email = String(o.email || '').trim().toLowerCase();
  if (email === String(usuario.email || '').toLowerCase()) throw erroDeValidacao('Você não pode se tirar da comunidade. Peça a outro admin.');
  const { error } = await sb.from('receitas_membros').delete().eq('pasta_id', pasta.id).eq('email', email);
  if (error) throw new Error(error.message);
  return { ok: true };
}
// nova comunidade: quem criou vira admin. Com o SQL das comunidades, qualquer pessoa
// com acesso cria (função no banco); sem ele, só quem administra a Sina.
async function criarPasta(sb, usuario, nome) {
  nome = String(nome || '').replace(/\s+/g, ' ').trim();
  if (!nome || nome.length > 60) throw erroDeValidacao('Dê um nome à comunidade (até 60 caracteres).');
  const r = await sb.rpc('receitas_criar_comunidade', { p_nome: nome });
  if (!r.error) return { id: r.data };
  if (!/receitas_criar_comunidade/.test(r.error.message)) {
    const m = r.error.message;
    if (/já está numa comunidade|limite de 20|sem acesso/.test(m)) throw erroDeValidacao(m.charAt(0).toUpperCase() + m.slice(1) + '.');
    throw new Error(m);
  }
  const { data, error } = await sb.from('receitas_pastas').insert({ nome }).select('id').maybeSingle();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw erroDeValidacao('Já existe uma comunidade com esse nome.');
    if (/row-level security/i.test(error.message)) throw erroDeValidacao('Só quem administra a Sina cria comunidades.');
    throw new Error(error.message);
  }
  const { error: e2 } = await sb.from('receitas_membros').insert({ pasta_id: data.id, email: String(usuario.email || '').toLowerCase(), papel: 'admin' });
  if (e2 && !/duplicate|unique/i.test(e2.message)) throw new Error(e2.message);
  return { id: data.id };
}

// cor da tag e exclusão da comunidade: só quem administra (o banco confere)
const SQL_NOVO = 'Para isso, rode antes no Supabase o SQL receitas-comunidade-cor-excluir.sql.';
function erroDaComunidade(error, fnBanco) {
  const m = String(error.message || '');
  if (new RegExp(fnBanco).test(m)) return erroDeValidacao(SQL_NOVO);
  if (/só quem administra|não encontrada/.test(m)) return erroDeValidacao(m.charAt(0).toUpperCase() + m.slice(1) + '.');
  return new Error(m);
}
async function corComunidade(sb, o) {
  o = o || {};
  if (!CORES_COMUNIDADE.includes(o.cor)) throw erroDeValidacao('Cor inválida.');
  const { error } = await sb.rpc('receitas_cor_comunidade', { p_pasta: String(o.pastaId || ''), p_cor: o.cor });
  if (error) throw erroDaComunidade(error, 'receitas_cor_comunidade');
  return { ok: true };
}
async function salvarCabecalhoComunidade(sb, c) {
  c = c || {};
  const { error } = await sb.rpc('receitas_salvar_cabecalho_comunidade', {
    p_pasta: String(c.pastaId || ''), p_logo1: logoValida(c.logo1), p_logo2: logoValida(c.logo2),
    p_rodape: String(c.rodape || '').replace(/\r\n?/g, '\n').trim().slice(0, 1000)
  });
  if (error) {
    if (/receitas_salvar_cabecalho_comunidade/.test(error.message)) throw erroDeValidacao('Para isso, rode antes no Supabase o SQL receitas-comunidade-cabecalho.sql.');
    throw erroDaComunidade(error, 'receitas_salvar_cabecalho_comunidade');
  }
  return { ok: true };
}
async function excluirComunidade(sb, o) {
  o = o || {};
  const { data, error } = await sb.rpc('receitas_excluir_comunidade', { p_pasta: String(o.pastaId || ''), p_guardar: o.guardar !== false });
  if (error) throw erroDaComunidade(error, 'receitas_excluir_comunidade');
  return data || {};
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
  // a comunidade escolhida no filtro da tela (vem pelo nome)
  const preferida = p.comunidade ? ((todos.pastas || []).find(x => x.nome === String(p.comunidade)) || {}).id || null : null;
  const porNome = new Map(soReceitas(todos).map(m => [m.rotulo, m]));
  const docs = docsProprios(todos, p.docEscolhas);
  const proprias = selecionadas.filter(n => porNome.has(n));
  const faltam = selecionadas.filter(n => !porNome.has(n));
  const ativos = docsAtivos(p);
  const docsMeus = ativos.filter(a => docs.has(a.chave));
  const docsSem = ativos.filter(a => !docs.has(a.chave));
  if (faltam.length) throw erroDeValidacao('Modelo não encontrado: ' + faltam.join(', ') + '. Recarregue a página.');
  if (docsSem.length) throw erroDeValidacao('Você ainda não tem modelo de ' + docsSem.map(a => DOC_POR_CHAVE.get(a.chave).nome).join(', ') + '. Crie em Meus modelos.');
  if (!String(p.nome || '').trim()) throw erroDeValidacao('Informe o nome do paciente.');
  if (!selecionadas.length && !ativos.length) {
    throw erroDeValidacao('Selecione ao menos um documento: receita(s), atestado, encaminhamento, cuidados pós sutura, retorno ao PS ou carta à UBS.');
  }
  const usados = proprias.map(n => porNome.get(n)).concat(docsMeus.map(a => docs.get(a.chave)));
  validarProprios(p, usados);
  await comImagens(sb, usados);
  const cabsCom = await cabecalhosDasComunidades(sb, usados.map(m => comunidadeDoModelo(m, preferida)));

  // receitas na ordem em que foram escolhidas, depois os documentos na ordem fixa
  const campos = camposDoPaciente(p);
  const b64 = async (modelo, extras) => Buffer.from(await pdfDoModeloComVias(modelo, cabecalhoDoModelo(modelo, preferida, cabsCom, cab), Object.assign({}, campos, extras || {}))).toString('base64');
  const lista = [];
  for (const n of selecionadas) {
    lista.push(await b64(porNome.get(n)));
  }
  for (const a of ativos) lista.push(await b64(docs.get(a.chave), a.extras));
  if (!lista.length) throw erroDeValidacao('Nenhum documento pôde ser gerado. Verifique seus modelos.');
  return { pdfBase64: await juntarPdfs(lista), nomeArquivo: nomeDoArquivo(campos.NOME) };
}

const EXEMPLO_DOCS = {
  DIAS_ATESTADO: '3', DATA_FIM_ATESTADO: hojeMais(2), CID: 'NC32 - Fratura do rádio', ESPECIALIDADE: 'Clínica Médica',
  RETORNO_SEMANAS: 'em 2 semanas', DIAS_RETIRADA_PONTOS: '10', DATA_RETIRADA_PONTOS: hojeMais(10), PS_DATA: hojeMais(7),
  PS_HORA: '14:00', PS_ESPECIALIDADE: 'Clínica Médica', PS_RETORNO_TEXTO: 'no dia ' + hojeMais(7) + ' às 14:00 na Clínica Médica',
  MOTIVO_UBS: 'acompanhamento de ferida operatória'
};

async function previa(sb, m) {
  const exemplo = Object.assign({}, EXEMPLO_DOCS, {
    NOME: 'Maria da Silva', DATA: dataHoje(), CPF: '000.000.000-00',
    END: 'Rua Exemplo, 123 - Centro, Cidade/UF - CEP 00000-000', SEXO: 'Feminino', nomeComSexo: 'Maria da Silva (Feminino)'
  });
  m = m || {};
  const modelo = {
    nome: String(m.nome || 'Prévia'), texto: String(m.texto || ''), exigeCPF: !!m.exigeCPF, exigeEnd: !!m.exigeEnd,
    tamanho: m.tamanho === 'A5' ? 'A5' : 'A4', vias: Number(m.vias) === 2 ? 2 : 1, viasLayout: m.viasLayout === 'separadas' ? 'separadas' : 'lado',
    imagem: m.imagem ? imagemValida(m.imagem) : null
  };
  // prévia de modelo de comunidade sai com o cabeçalho dela (se tiver)
  const pid = m.pastaId ? String(m.pastaId) : null;
  const [pessoal, cabsCom] = await Promise.all([meuCabecalho(sb), cabecalhosDasComunidades(sb, [pid])]);
  const cab = (pid && cabsCom.get(pid)) || pessoal;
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

async function executar(fn, args, c) {
  const sb = c && c.sb, usuario = c && c.usuario;
  if (fn === 'acesso') return { ok: true };
  if (fn === 'buscarCEP') return buscarCEP(args[0]);
  if (fn === 'buscarCID11') return chamarAppsScript('buscarCID11', args.slice(0, 1));
  if (fn === 'listarReceitas') {
    const todos = await meusModelos(sb);
    return soReceitas(todos).map(m => ({ nome: m.rotulo, exigeCPF: m.exigeCPF, exigeEnd: m.exigeEnd, proprio: true, grupo: m.pasta || undefined, cor: m.cor || undefined,
      comunidades: m.comunidades || [], cores: m.cores || [] }));
  }
  if (fn === 'listarExigenciasDocumentos') {
    const todos = await meusModelos(sb).catch(() => []);
    const docs = docsProprios(todos, args[0]);
    const opcoes = opcoesDeDoc(todos);
    return DOCS.map(d => {
      const meu = docs.get(d.chave);
      const ops = opcoes.get(d.chave) || [];
      return { chave: d.chave, nome: d.nome, exigeCPF: !!(meu && meu.exigeCPF), exigeEnd: !!(meu && meu.exigeEnd), temModelo: !!meu,
        escolhido: meu ? meu.id : null, opcoes: ops.length > 1 ? ops : [] };
    });
  }
  if (fn === 'getContextoUBS') {
    const meu = docsProprios(await meusModelos(sb).catch(() => []), args[0] ? { ubs: args[0] } : null).get('ubs');
    if (meu) return contextoUBSDoTexto(meu.texto);
    return { ok: false, erro: 'Você ainda não tem modelo de Carta à UBS.' };
  }
  if (fn === 'emitirDocumentos') return emitir(sb, args[0]);
  if (fn === 'listarMeusModelos') {
    const [modelos, cabecalho, admin] = await Promise.all([meusModelos(sb).then(ms => comImagens(sb, ms)), meuCabecalho(sb), sb.rpc('eh_admin')]);
    const cabsCom = await cabecalhosDasComunidades(sb, (modelos.pastas || []).filter(x => x.papel === 'admin').map(x => x.id));
    return { modelos, cabecalho, documentos: DOCS, pastas: modelos.pastas || [], adminSina: !!(admin && admin.data === true),
      cabecalhosComunidades: Object.fromEntries(cabsCom),
      podeCriar: !!(admin && admin.data === true) || !!(modelos.pastas && modelos.pastas.abertas),
      compartilha: !!modelos.compartilha,
      eu: String(usuario.email || '').toLowerCase() };
  }
  if (fn === 'salvarModelo') return salvarModelo(sb, usuario, args[0]);
  if (fn === 'comunidadesDoModelo') return comunidadesDoModelo(sb, args[0]);
  if (fn === 'corComunidade') return corComunidade(sb, args[0]);
  if (fn === 'salvarCabecalhoComunidade') return salvarCabecalhoComunidade(sb, args[0]);
  if (fn === 'excluirComunidade') return excluirComunidade(sb, args[0]);
  if (fn === 'apagarModelo') return apagarModelo(sb, usuario, args[0]);
  if (fn === 'moverParaPasta') return moverParaPasta(sb, usuario, args[0]);
  if (fn === 'listarMembros') return listarMembros(sb, args[0]);
  if (fn === 'salvarMembro') return salvarMembro(sb, usuario, args[0]);
  if (fn === 'tirarMembro') return tirarMembro(sb, usuario, args[0]);
  if (fn === 'criarPasta') return criarPasta(sb, usuario, args[0]);
  if (fn === 'salvarCabecalho') return salvarCabecalho(sb, usuario, args[0]);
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
