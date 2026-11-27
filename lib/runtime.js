// =============================================================================
// Executa uma função do Code.gs para um usuário:
//   1. carrega as tabelas dele do Supabase (com o token dele → RLS garante isolamento)
//   2. roda o Code.gs numa VM com a camada que imita o Apps Script
//   3. grava no banco só as linhas que mudaram
// =============================================================================
process.env.TZ = 'America/Sao_Paulo';

const vm = require('vm');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ABAS } = require('./tabelas');

const PASTA_GAS = path.join(__dirname, '..', 'gas');
let scriptCompilado = null;
function script() {
  if (!scriptCompilado) {
    const partes = ['shim.js', 'Code.gs', 'Calibrador.gs'].map(f => fs.readFileSync(path.join(PASTA_GAS, f), 'utf8'));
    scriptCompilado = new vm.Script(partes.join('\n;\n'), { filename: 'gas.js' });
  }
  return scriptCompilado;
}

// Só funções "de API" podem ser chamadas pelo navegador.
const NOME_PERMITIDO = /^(api|calibrar|diagnosticar)[A-Za-z0-9]*$/;

const TAM_PAGINA = 1000;
const TAM_LOTE = 500;

// Sempre filtra por user_id: com o token do usuário o RLS já isola, mas o
// calibrador semanal roda com a chave de serviço (sem RLS) e precisa do filtro.
async function lerTudo(sb, tabela, userId) {
  const out = [];
  for (let de = 0; ; de += TAM_PAGINA) {
    const { data, error } = await sb.from(tabela).select('*').eq('user_id', userId).order('ordem', { ascending: true }).range(de, de + TAM_PAGINA - 1);
    if (error) throw new Error(`Lendo ${tabela}: ${error.message}`);
    out.push(...data);
    if (data.length < TAM_PAGINA) break;
  }
  return out;
}

async function carregar(sb, userId) {
  const nomes = Object.keys(ABAS);
  const resultados = await Promise.all(nomes.map(n => lerTudo(sb, ABAS[n].tabela, userId)));
  const abas = {};
  nomes.forEach((n, i) => {
    const def = ABAS[n];
    abas[n] = {
      cabecalho: def.colunas.map(c => c[0]),
      colunas: def.colunas.map(c => c[1]),
      tipos: def.colunas.map(c => c[2]),
      linhas: resultados[i].map(row => ({ id: row.id, v: def.colunas.map(c => row[c[1]]) }))
    };
  });

  const [settings, calib, props] = await Promise.all([
    sb.from('settings').select('valores').eq('user_id', userId).maybeSingle(),
    sb.from('calibracao_relatorio').select('conteudo').eq('user_id', userId).maybeSingle(),
    sb.from('props').select('chave, valor').eq('user_id', userId)
  ]);
  if (settings.error) throw new Error('Lendo settings: ' + settings.error.message);
  if (calib.error) throw new Error('Lendo calibracao_relatorio: ' + calib.error.message);
  if (props.error) throw new Error('Lendo props: ' + props.error.message);

  const mapaProps = {};
  (props.data || []).forEach(p => { mapaProps[p.chave] = p.valor; });

  return {
    abas,
    especiais: {
      SETTINGS: (settings.data && settings.data.valores) || {},
      CALIBRACAO: (calib.data && calib.data.conteudo) || null
    },
    props: mapaProps
  };
}

function executar(entrada, nomeFn, args, importacao) {
  const ctx = vm.createContext({
    console,
    __ENTRADA: JSON.stringify(entrada),
    __uuid: () => crypto.randomUUID()
  });
  script().runInContext(ctx, { timeout: 25000 });
  vm.runInContext('__SHIM.iniciar()', ctx, { timeout: 5000 });

  let resultado = null;
  let erro = null;
  try {
    if (importacao) {
      ctx.__DADOS = JSON.stringify(importacao);
      resultado = JSON.parse(vm.runInContext('__SHIM.importar(__DADOS)', ctx, { timeout: 25000 }));
    } else {
      ctx.__NOME = nomeFn;
      ctx.__ARGS = JSON.stringify(args || []);
      resultado = JSON.parse(vm.runInContext('__SHIM.chamar(__NOME, __ARGS)', ctx, { timeout: 25000 }));
    }
  } catch (e) {
    erro = e && e.message ? e.message : String(e);
  }
  const estado = JSON.parse(vm.runInContext('__SHIM.exportar()', ctx, { timeout: 5000 }));
  return { resultado, erro, estado };
}

function linhaParaBanco(def, userId, id, valores) {
  const row = { id, user_id: userId };
  def.colunas.forEach((c, j) => {
    let v = valores[j];
    if ((v === null || v === undefined) && def.padroes && c[1] in def.padroes) {
      v = def.padroes[c[1]] === '__agora__' ? new Date().toISOString() : def.padroes[c[1]];
    }
    row[c[1]] = v === undefined ? null : v;
  });
  return row;
}

function calcularMudancas(estado, userId) {
  const mudancas = [];
  Object.keys(ABAS).forEach(nome => {
    const def = ABAS[nome];
    const antes = (estado.original.abas[nome] || []);
    const depois = (estado.atual.abas[nome] || []);
    const mapaAntes = new Map(antes.map(l => [l.id, JSON.stringify(l.v)]));
    const invalida = row => def.obrigatorias.some(c => row[c] === null || row[c] === '');
    const mantidos = new Set();
    const upserts = [];
    depois.forEach(l => {
      // Linha nova, ou id repetido (o código copiou a linha): ganha id novo.
      const nova = !l.id || mantidos.has(l.id) || !mapaAntes.has(l.id);
      const id = nova ? crypto.randomUUID() : l.id;
      const row = linhaParaBanco(def, userId, id, l.v);
      if (invalida(row)) return;            // sem campo obrigatório: não grava (e apaga se existia)
      if (!nova) mantidos.add(l.id);
      if (nova || mapaAntes.get(l.id) !== JSON.stringify(l.v)) upserts.push(row);
    });
    const deletes = antes.map(l => l.id).filter(id => id && !mantidos.has(id));
    if (upserts.length || deletes.length) mudancas.push({ tabela: def.tabela, upserts, deletes });
  });

  const settingsAntes = JSON.stringify(estado.original.settings || {});
  const settingsDepois = JSON.stringify(estado.atual.settings || {});
  const calibAntes = JSON.stringify(estado.original.calibracao || null);
  const calibDepois = JSON.stringify(estado.atual.calibracao || null);

  const pa = estado.original.props || {};
  const pd = estado.atual.props || {};
  const propsUpsert = Object.keys(pd).filter(k => pa[k] !== pd[k]).map(k => ({ user_id: userId, chave: k, valor: pd[k] }));
  const propsDelete = Object.keys(pa).filter(k => !(k in pd));

  return {
    tabelas: mudancas,
    settings: settingsAntes !== settingsDepois ? estado.atual.settings : undefined,
    calibracao: calibAntes !== calibDepois ? estado.atual.calibracao : undefined,
    propsUpsert,
    propsDelete
  };
}

async function gravar(sb, userId, m) {
  // Apagar antes de inserir: evita conflito em tabelas com unique (frases, rest_days).
  for (const t of m.tabelas) {
    for (let i = 0; i < t.deletes.length; i += TAM_LOTE) {
      const { error } = await sb.from(t.tabela).delete().eq('user_id', userId).in('id', t.deletes.slice(i, i + TAM_LOTE));
      if (error) throw new Error(`Apagando em ${t.tabela}: ${error.message}`);
    }
  }
  for (const t of m.tabelas) {
    for (let i = 0; i < t.upserts.length; i += TAM_LOTE) {
      const { error } = await sb.from(t.tabela).upsert(t.upserts.slice(i, i + TAM_LOTE), { onConflict: 'id' });
      if (error) throw new Error(`Gravando em ${t.tabela}: ${error.message}`);
    }
  }
  if (m.settings !== undefined) {
    const { error } = await sb.from('settings').upsert({ user_id: userId, valores: m.settings || {}, atualizado: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) throw new Error('Gravando settings: ' + error.message);
  }
  if (m.calibracao !== undefined) {
    const { error } = await sb.from('calibracao_relatorio').upsert({ user_id: userId, conteudo: m.calibracao || [], gerado_em: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) throw new Error('Gravando calibração: ' + error.message);
  }
  if (m.propsDelete.length) {
    const { error } = await sb.from('props').delete().eq('user_id', userId).in('chave', m.propsDelete);
    if (error) throw new Error('Apagando props: ' + error.message);
  }
  for (let i = 0; i < m.propsUpsert.length; i += TAM_LOTE) {
    const { error } = await sb.from('props').upsert(m.propsUpsert.slice(i, i + TAM_LOTE), { onConflict: 'user_id,chave' });
    if (error) throw new Error('Gravando props: ' + error.message);
  }
}

async function rodar(sb, usuario, nomeFn, args) {
  if (!NOME_PERMITIDO.test(String(nomeFn || ''))) {
    return { erro: 'Função não permitida: ' + nomeFn, status: 400 };
  }
  const entrada = await carregar(sb, usuario.id);
  entrada.userId = usuario.id;
  entrada.email = usuario.email || '';
  const { resultado, erro, estado } = executar(entrada, nomeFn, args);
  const mudancas = calcularMudancas(estado, usuario.id);
  await gravar(sb, usuario.id, mudancas);
  if (erro) return { erro, status: 500 };
  return { resultado, logs: estado.logs };
}

// Substitui os dados do usuário pelo conteúdo exportado da planilha antiga e,
// em seguida, reprocessa tudo (STATS/SPACED/MODEL) com o próprio Code.gs.
async function importar(sb, usuario, dados) {
  const entrada = await carregar(sb, usuario.id);
  entrada.userId = usuario.id;
  entrada.email = usuario.email || '';
  const imp = executar(entrada, null, null, dados);
  if (imp.erro) return { erro: imp.erro, status: 400 };
  await gravar(sb, usuario.id, calcularMudancas(imp.estado, usuario.id));
  return { resultado: { ok: true, importado: imp.resultado } };
}

module.exports = { rodar, importar, carregar, executar, calcularMudancas, gravar, NOME_PERMITIDO };
