/**
 * ============================================================================
 * CALIBRADOR — análise independente dos seus dados de revisão
 * ============================================================================
 * Arquivo autônomo: só LÊ as abas REVISAO_LOG, SPACED e SETTINGS e ESCREVE nas
 * abas CALIBRACAO (relatório) e CALIBRACAO_HIST (histórico). Não chama nenhuma
 * função do Code.gs e não altera nada do app, a não ser que você marque "SIM"
 * numa sugestão e rode calibrarAplicarMarcadas().
 *
 * COMO USAR (no editor do Apps Script):
 *   1. calibrarAgora()            → roda a análise e monta a aba CALIBRACAO.
 *   2. (opcional) escreva SIM na coluna "Aplicar?" das sugestões que aceitar
 *      e rode calibrarAplicarMarcadas() → grava em SETTINGS (com limites).
 *   3. (opcional) calibrarInstalarSemanal() → roda sozinho toda segunda 7h.
 *      calibrarRemoverSemanal() desfaz.
 *
 * NA PLATAFORMA (Sina): roda sozinho toda segunda (api/calibrar-semanal.js),
 * guarda um resumo em PropertiesService ('CALIB_ULTIMO') e o app mostra as
 * sugestões em Ajustes → Avançado, com botão "Aplicar" (calibrarAplicar).
 *
 * REGRAS DE CONVIVÊNCIA com o Code.gs (mesmo escopo global):
 *   - nenhum const/let/var no topo do arquivo;
 *   - funções internas terminam com "_" (ficam privadas: não aparecem no menu
 *     "Executar" nem no google.script.run) e começam com "calib".
 *
 * COMO LER AS SUGESTÕES:
 *   A unidade estatística é a REVISÃO (bloco de questões), não a questão:
 *   questões do mesmo bloco não são independentes. Os intervalos de confiança
 *   (IC 95%) usam o estimador de razão com erro-padrão por agrupamento. Uma
 *   sugestão só sai com confiança "média" ou "alta" quando o IC exclui a meta;
 *   caso contrário a recomendação é manter e coletar mais dados.
 * ============================================================================
 */

// ---------------------------------------------------------------------------
// PONTOS DE ENTRADA (aparecem no menu Executar)
// ---------------------------------------------------------------------------

function calibrarAgora() {
  const cfg = calibConfig_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const settings = calibLerSettings_(ss);
  const revisoes = calibLerRevisoes_(ss, cfg);
  const spaced = calibLerSpaced_(ss);

  const ctx = { cfg: cfg, settings: settings, revisoes: revisoes, spaced: spaced, hoje: calibHoje_() };
  const resultado = {
    geral: calibAnaliseGeral_(ctx),
    faixas: calibAnaliseFaixas_(ctx),
    areas: calibAnaliseAreas_(ctx),
    carga: calibAnaliseCarga_(ctx),
    calibracao: calibAnaliseModelo_(ctx)
  };
  const sugestoes = [];
  if (revisoes.length < cfg.minRevisoesTotal) {
    sugestoes.push(calibSugestao_('—', '—', '—', 'baixa',
      'Só ' + revisoes.length + ' revisões com questões na janela de ' + cfg.janelaDias +
      ' dias. Abaixo de ' + cfg.minRevisoesTotal + ' qualquer ajuste seria chute. Continue estudando e rode de novo.', false));
  } else {
    calibSugerirImin_(ctx, sugestoes);
    calibSugerirCrescimento_(ctx, resultado.geral, sugestoes);
    calibSugerirImax_(ctx, sugestoes);
    calibSugerirMeta_(ctx, resultado.carga, resultado.geral, sugestoes);
    calibSugerirModelo_(ctx, resultado.calibracao, resultado.geral, sugestoes);
  }

  calibEscreverRelatorio_(ss, ctx, resultado, sugestoes);
  calibRegistrarHistorico_(ss, ctx, sugestoes);
  calibSalvarResumo_(ctx, resultado, sugestoes);

  const acionaveis = sugestoes.filter(function (s) { return s.acionavel; }).length;
  const msg = acionaveis
    ? acionaveis + ' sugestão(ões) de ajuste. Veja a aba CALIBRACAO.'
    : 'Nenhum ajuste recomendado agora. Detalhes na aba CALIBRACAO.';
  try { ss.toast(msg, 'Calibrador', 8); } catch (e) { /* execução sem UI (gatilho) */ }
  Logger.log(msg);
  sugestoes.forEach(function (s) { Logger.log('[' + s.confianca + '] ' + s.parametro + ': ' + s.atual + ' → ' + s.sugerido + ' | ' + s.porque); });
  return { ok: true, sugestoes: sugestoes, resultado: resultado };
}

function calibrarAplicarMarcadas() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rel = ss.getSheetByName('CALIBRACAO');
  const set = ss.getSheetByName('SETTINGS');
  if (!rel || !set) throw new Error('Rode calibrarAgora() primeiro (abas CALIBRACAO/SETTINGS não encontradas).');

  const dados = rel.getDataRange().getValues();
  let inicio = -1;
  for (let i = 0; i < dados.length; i++) {
    if (String(dados[i][0]) === 'Parâmetro' && String(dados[i][5]) === 'Aplicar?') { inicio = i + 1; break; }
  }
  if (inicio < 0) throw new Error('Tabela de sugestões não encontrada na aba CALIBRACAO.');

  const cab = set.getRange(1, 1, 1, set.getLastColumn()).getValues()[0].map(String);
  const vals = set.getRange(2, 1, 1, cab.length).getValues()[0];
  const limites = calibLimites_();
  const aplicadas = [];

  for (let i = inicio; i < dados.length; i++) {
    const linha = dados[i];
    if (!linha[0]) break;                                    // fim da tabela
    if (String(linha[5]).trim().toUpperCase() !== 'SIM') continue;
    const chave = String(linha[0]).trim();
    const lim = limites[chave];
    if (!lim) { Logger.log('Ignorado (não é um parâmetro aplicável): ' + chave); continue; }
    let novo = parseFloat(String(linha[2]).replace(',', '.'));
    if (!isFinite(novo)) { Logger.log('Ignorado (valor sugerido inválido): ' + chave); continue; }
    novo = Math.max(lim.min, Math.min(lim.max, novo));
    if (lim.inteiro) novo = Math.round(novo);
    const col = cab.indexOf(chave);
    if (col < 0) { Logger.log('Coluna não existe em SETTINGS: ' + chave); continue; }
    const antigo = vals[col];
    set.getRange(2, col + 1).setValue(novo);
    rel.getRange(i + 1, 6).setValue('aplicado ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM HH:mm'));
    aplicadas.push({ chave: chave, antigo: antigo, novo: novo });
  }

  const hist = calibAba_(ss, 'CALIBRACAO_HIST', ['data', 'tipo', 'parametro', 'atual', 'sugerido', 'confianca', 'porque']);
  aplicadas.forEach(function (a) {
    hist.appendRow([new Date(), 'APLICADO', a.chave, a.antigo, a.novo, '', 'aplicado manualmente via calibrarAplicarMarcadas']);
  });
  const msg = aplicadas.length
    ? 'Aplicado: ' + aplicadas.map(function (a) { return a.chave + ' ' + a.antigo + '→' + a.novo; }).join(', ') +
      '. Rode apiRecompute() para reagendar com os novos valores.'
    : 'Nenhuma linha com SIM na coluna "Aplicar?".';
  try { ss.toast(msg, 'Calibrador', 10); } catch (e) { }
  Logger.log(msg);
  return aplicadas;
}

/** Último resumo salvo por calibrarAgora() (para o app). null se nunca rodou. */
function calibrarRelatorio() {
  const raw = PropertiesService.getScriptProperties().getProperty('CALIB_ULTIMO');
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

/**
 * Aplica UMA sugestão (chamado pelo botão "Aplicar" do app). Passa pelos mesmos
 * limites do calibrador e pela validação do apiSaveSettings, registra no
 * histórico e reagenda tudo com os valores novos (apiRecompute).
 */
function calibrarAplicar(parametro, valor) {
  const chave = String(parametro || '').trim();
  const lim = calibLimites_()[chave];
  if (!lim) throw new Error('Esse parâmetro não é ajustável pelo calibrador: ' + chave);
  let novo = calibNum_(valor);
  if (!isFinite(novo)) throw new Error('Valor inválido para ' + chave + ': ' + valor);
  novo = Math.max(lim.min, Math.min(lim.max, novo));
  if (lim.inteiro) novo = Math.round(novo);

  const settings = apiGetSettings();
  const antigo = settings[chave];
  settings[chave] = novo;
  const salvo = apiSaveSettings(settings);
  if (salvo && salvo.ok === false) throw new Error(salvo.error || 'Não consegui salvar o ajuste.');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hist = calibAba_(ss, 'CALIBRACAO_HIST', ['data', 'tipo', 'parametro', 'atual', 'sugerido', 'confianca', 'porque']);
  hist.appendRow([new Date(), 'APLICADO', chave, antigo, novo, '', 'aplicado pelo app']);

  const props = PropertiesService.getScriptProperties();
  const resumo = calibrarRelatorio();
  if (resumo && Array.isArray(resumo.sugestoes)) {
    resumo.sugestoes.forEach(function (x) {
      if (x.parametro !== chave) return;
      if (x.acionavel && String(x.sugerido) === String(novo)) { x.aplicada = true; x.aplicadaEm = new Date().toISOString(); }
      else if (!x.acionavel) { x.atual = novo; x.sugerido = novo; }
    });
    if (resumo.atuais) resumo.atuais[chave] = novo;
    props.setProperty('CALIB_ULTIMO', JSON.stringify(resumo));
  }

  let reagendado = false;
  if (typeof apiRecompute === 'function') {
    const r = apiRecompute();
    reagendado = !(r && r.ok === false);
  }
  return { ok: true, parametro: chave, antigo: antigo, novo: novo, reagendado: reagendado };
}

function calibrarInstalarSemanal() {
  calibrarRemoverSemanal();
  ScriptApp.newTrigger('calibrarAgora').timeBased()
    .onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).create();
  Logger.log('Gatilho semanal instalado: calibrarAgora toda segunda ~7h.');
}

function calibrarRemoverSemanal() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'calibrarAgora') ScriptApp.deleteTrigger(t);
  });
}

// ---------------------------------------------------------------------------
// CONFIGURAÇÃO DO PRÓPRIO CALIBRADOR
// ---------------------------------------------------------------------------

function calibConfig_() {
  return {
    janelaDias: 180,          // revisões consideradas
    janelaRecenteDias: 60,    // para "o agendador está atingindo a meta?"
    minRevisoesTotal: 30,     // abaixo disso não sugere nada
    minRevisoesGrupo: 15,     // mínimo num grupo para sugerir algo
    margem: 0.03,             // acima/abaixo da meta só conta se o IC passar da meta ± margem
    passoMaxImin: 3,          // Imin sobe no máximo isso por rodada
    faixas: [[0, 2], [3, 4], [5, 7], [8, 14], [15, 30], [31, 60], [61, 9999]]
  };
}

function calibLimites_() {
  // mesmos limites/validações do apiSaveSettings (e um teto de bom senso)
  return {
    Imin: { min: 1, max: 14, inteiro: true },
    Imax: { min: 14, max: 365, inteiro: true },
    retentionTarget: { min: 0.70, max: 0.95, inteiro: false },
    growthProbeMax: { min: 1.0, max: 2.5, inteiro: false },
    growthProbeRate: { min: 0, max: 0.5, inteiro: false },
    reviewDailyQuestions: { min: 1, max: 500, inteiro: true }
  };
}

function calibDefaults_() {
  return {
    retentionTarget: 0.90, Imin: 2, Imax: 90, Smin: 2, Smax: 120,
    useGrowthProbe: true, growthProbeMinStreak: 3, growthProbeRate: 0.15, growthProbeMax: 1.5,
    mcqGuessFloor: 0.25, reviewDailyQuestions: 50
  };
}

// ---------------------------------------------------------------------------
// LEITURA
// ---------------------------------------------------------------------------

function calibHoje_() {
  // mesmo "hoje" do app: o dia de estudo vira às 4h (agoraEstudo_ no Code.gs)
  const d = typeof agoraEstudo_ === 'function' ? agoraEstudo_() : new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function calibData_(v) {
  if (v instanceof Date && !isNaN(v)) return v;
  if (typeof v === 'number' && isFinite(v)) return new Date(Math.round((v - 25569) * 86400000));
  const s = String(v || '').trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  return null;
}

function calibNum_(v) {
  if (v === '' || v === null || v === undefined) return NaN;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
  return isFinite(n) ? n : NaN;
}

function calibBool_(v) {
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'sim' || s === 'verdadeiro';
}

function calibLerSettings_(ss) {
  const out = calibDefaults_();
  const sh = ss.getSheetByName('SETTINGS');
  if (!sh || sh.getLastRow() < 2) return out;
  const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const vals = sh.getRange(2, 1, 1, cab.length).getValues()[0];
  cab.forEach(function (h, i) {
    const k = String(h || '').trim();
    if (!k || vals[i] === '' || vals[i] === null) return;
    out[k] = vals[i];
  });
  ['retentionTarget', 'Imin', 'Imax', 'Smin', 'Smax', 'growthProbeRate', 'growthProbeMax', 'mcqGuessFloor', 'reviewDailyQuestions', 'growthProbeMinStreak']
    .forEach(function (k) { const n = calibNum_(out[k]); out[k] = isFinite(n) ? n : calibDefaults_()[k]; });
  out.useGrowthProbe = calibBool_(out.useGrowthProbe);
  return out;
}

function calibLerRevisoes_(ss, cfg) {
  const sh = ss.getSheetByName('REVISAO_LOG');
  if (!sh || sh.getLastRow() < 2) return [];
  const nc = sh.getLastColumn();
  const cab = sh.getRange(1, 1, 1, nc).getValues()[0].map(function (h) { return String(h || '').trim(); });
  const dados = sh.getRange(2, 1, sh.getLastRow() - 1, nc).getValues();
  const col = function (nome) { return cab.indexOf(nome); };
  const iData = col('data'), iAlvo = col('alvo'), iT = col('tDias'), iMeta = col('metaUsada'), iP = col('p_prev'),
    iTempo = col('tempoSeg'), iTot = col('total'), iAc = col('acertos');
  // "tipo" às vezes está numa 13ª coluna sem cabeçalho
  let iTipo = col('tipo');
  if (iTipo < 0 && nc >= 13 && !cab[12]) iTipo = 12;

  const limite = calibHoje_();
  limite.setDate(limite.getDate() - cfg.janelaDias);
  const out = [];
  // ordem cronológica estável, para saber o que veio antes em cada alvo
  const ordenados = dados.map(function (l, i) { return { l: l, i: i, d: calibData_(l[iData]) }; })
    .filter(function (x) { return x.d; })
    .sort(function (a, b) { return (a.d - b.d) || (a.i - b.i); });
  const ultimoFoiRem = {};
  ordenados.forEach(function (x) {
    const l = x.l, data = x.d;
    const alvo = String(l[iAlvo] || '');
    const total = calibNum_(l[iTot]), acertos = calibNum_(l[iAc]), t = calibNum_(l[iT]);
    const tipo = iTipo >= 0 ? String(l[iTipo] || '').trim() : '';
    const tempo = calibNum_(l[iTempo]);
    // rememoração: ou marcada, ou o padrão sintético antigo (10 questões, 9/6/2 acertos, 300 s)
    const ehRem = tipo === 'rememoracao_ativa' ||
      (!tipo && total === 10 && tempo === 300 && (acertos === 9 || acertos === 6 || acertos === 2));
    const aposRememoracao = !!ultimoFoiRem[alvo];
    ultimoFoiRem[alvo] = ehRem;
    if (ehRem || data < limite) return;
    if (!(total > 0) || !isFinite(acertos) || !isFinite(t) || t < 0) return;
    const meta = calibNum_(l[iMeta]);
    const p = iP >= 0 ? calibNum_(l[iP]) : NaN;
    out.push({
      data: data, alvo: alvo, area: alvo.split('::')[0] || '—', t: t,
      meta: isFinite(meta) && meta > 0 && meta < 1 ? meta : NaN,
      p: isFinite(p) && p >= 0 && p <= 1 ? p : NaN,
      total: total, acertos: Math.max(0, Math.min(total, acertos)),
      aposRememoracao: aposRememoracao
    });
  });
  return out;
}

function calibLerSpaced_(ss) {
  const sh = ss.getSheetByName('SPACED');
  if (!sh || sh.getLastRow() < 2) return [];
  const nc = sh.getLastColumn();
  const cab = sh.getRange(1, 1, 1, nc).getValues()[0].map(function (h) { return String(h || '').trim(); });
  const dados = sh.getRange(2, 1, sh.getLastRow() - 1, nc).getValues();
  const iA = cab.indexOf('alvo'), iU = cab.indexOf('ultimaRevisao'), iP = cab.indexOf('proximaRevisao'),
    iS = cab.indexOf('estabilidade'), iH = cab.indexOf('hidden');
  return dados.map(function (l) {
    return {
      alvo: String(l[iA] || ''), ultima: calibData_(l[iU]), proxima: calibData_(l[iP]),
      S: calibNum_(l[iS]), hidden: iH >= 0 ? calibBool_(l[iH]) : false
    };
  }).filter(function (r) { return r.alvo && r.proxima && !r.hidden; });
}

// ---------------------------------------------------------------------------
// ESTATÍSTICA
// ---------------------------------------------------------------------------

/** Acerto agregado de um grupo de revisões + IC 95% por agrupamento (estimador de razão). */
function calibAgregar_(rows, metaPadrao) {
  const n = rows.length;
  let q = 0, a = 0, mq = 0, qMeta = 0;
  rows.forEach(function (r) {
    q += r.total; a += r.acertos;
    if (isFinite(r.meta)) { mq += r.meta * r.total; qMeta += r.total; }
  });
  const acc = q > 0 ? a / q : NaN;
  let se = NaN;
  if (n >= 2 && q > 0) {
    let ss = 0;
    rows.forEach(function (r) { const d = r.acertos - acc * r.total; ss += d * d; });
    se = Math.sqrt(ss * n / (n - 1)) / q;
  }
  const meta = qMeta > 0 ? mq / qMeta : metaPadrao;
  return {
    n: n, q: q, a: a, acc: acc, se: se,
    lo: isFinite(se) ? Math.max(0, acc - 1.96 * se) : NaN,
    hi: isFinite(se) ? Math.min(1, acc + 1.96 * se) : NaN,
    meta: meta
  };
}

/** 'acima' | 'abaixo' | 'na meta' | 'pouco dado' */
function calibVeredito_(g, cfg) {
  if (g.n < cfg.minRevisoesGrupo || !isFinite(g.lo)) return 'pouco dado';
  if (g.lo > g.meta + cfg.margem) return 'acima';
  if (g.hi < g.meta - cfg.margem) return 'abaixo';
  return 'na meta';
}

function calibConfianca_(g, cfg) {
  if (g.n >= 2 * cfg.minRevisoesGrupo && Math.abs(g.acc - g.meta) > 2.5 * g.se) return 'alta';
  if (g.n >= cfg.minRevisoesGrupo) return 'média';
  return 'baixa';
}

/**
 * Intervalo que teria levado ESTA revisão exatamente à meta, pelo modelo
 * acerto = g + (1-g)·exp(-t/S). Com R_obs observado no tempo t:
 *   I* = t · ln(R_meta) / ln(R_obs)
 * O acerto do bloco é encolhido para a meta (prior Beta de 2 questões) para
 * um bloco pequeno não gerar intervalos absurdos.
 */
function calibIntervaloIdeal_(r, meta, g) {
  const t = Math.max(1, r.t);
  const aS = (r.acertos + 2 * meta) / (r.total + 2);
  const rObs = Math.max(0.05, Math.min(0.985, (aS - g) / (1 - g)));
  const rMeta = Math.max(0.05, Math.min(0.985, (meta - g) / (1 - g)));
  return t * Math.log(rMeta) / Math.log(rObs);
}

function calibMediana_(xs) {
  const v = xs.filter(isFinite).slice().sort(function (a, b) { return a - b; });
  if (!v.length) return NaN;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function calibPct_(x, casas) {
  return isFinite(x) ? (x * 100).toFixed(casas === undefined ? 0 : casas) + '%' : '—';
}

function calibIC_(g) {
  return isFinite(g.lo) ? calibPct_(g.lo) + '–' + calibPct_(g.hi) : '—';
}

function calibSugestao_(parametro, atual, sugerido, confianca, porque, acionavel) {
  return { parametro: parametro, atual: atual, sugerido: sugerido, confianca: confianca, porque: porque, acionavel: !!acionavel };
}

// ---------------------------------------------------------------------------
// ANÁLISES
// ---------------------------------------------------------------------------

function calibAnaliseGeral_(ctx) {
  const lim = new Date(ctx.hoje);
  lim.setDate(lim.getDate() - ctx.cfg.janelaRecenteDias);
  const recentes = ctx.revisoes.filter(function (r) { return r.data >= lim; });
  // "livres": intervalo não travado pelo Imin atual — mostram o que o modelo escolheu
  const livres = recentes.filter(function (r) { return r.t > ctx.settings.Imin; });
  return {
    tudo: calibAgregar_(ctx.revisoes, ctx.settings.retentionTarget),
    recentes: calibAgregar_(recentes, ctx.settings.retentionTarget),
    livres: calibAgregar_(livres, ctx.settings.retentionTarget),
    livresRows: livres
  };
}

function calibAnaliseFaixas_(ctx) {
  return ctx.cfg.faixas.map(function (f) {
    const rows = ctx.revisoes.filter(function (r) { return r.t >= f[0] && r.t <= f[1]; });
    const g = calibAgregar_(rows, ctx.settings.retentionTarget);
    g.rotulo = f[1] >= 9999 ? f[0] + '+ d' : (f[0] === f[1] ? f[0] + ' d' : f[0] + '–' + f[1] + ' d');
    g.veredito = calibVeredito_(g, ctx.cfg);
    return g;
  }).filter(function (g) { return g.n > 0; });
}

function calibAnaliseAreas_(ctx) {
  const porArea = {};
  ctx.revisoes.forEach(function (r) { (porArea[r.area] = porArea[r.area] || []).push(r); });
  return Object.keys(porArea).map(function (a) {
    const g = calibAgregar_(porArea[a], ctx.settings.retentionTarget);
    g.area = a;
    g.veredito = calibVeredito_(g, ctx.cfg);
    return g;
  }).sort(function (x, y) { return y.n - x.n; });
}

function calibAnaliseCarga_(ctx) {
  const hoje = ctx.hoje;
  const dias = 14;
  let vencidas = 0, noPeriodo = 0;
  ctx.spaced.forEach(function (r) {
    const diff = Math.round((r.proxima - hoje) / 86400000);
    if (diff < 0) vencidas++;
    else if (diff < dias) noPeriodo++;
  });
  const lim = new Date(hoje);
  lim.setDate(lim.getDate() - 28);
  const ult28 = ctx.revisoes.filter(function (r) { return r.data >= lim; });
  const qPorRevisao = calibMediana_(ult28.map(function (r) { return r.total; })) ||
    calibMediana_(ctx.revisoes.map(function (r) { return r.total; })) || 6;
  // demanda = o que vence nos próximos 14 dias + o atraso acumulado, diluído no período
  const revisoesDia = (noPeriodo + vencidas) / dias;
  const questoesDia = revisoesDia * qPorRevisao;
  const diasComEstudo = {};
  ult28.forEach(function (r) { diasComEstudo[r.data.toDateString()] = true; });
  return {
    vencidas: vencidas, noPeriodo: noPeriodo, dias: dias,
    revisoesDia: revisoesDia, qPorRevisao: qPorRevisao, questoesDia: questoesDia,
    orcamento: ctx.settings.reviewDailyQuestions,
    razao: ctx.settings.reviewDailyQuestions > 0 ? questoesDia / ctx.settings.reviewDailyQuestions : NaN,
    feitasDia28: ult28.length / 28,
    diasAtivos28: Object.keys(diasComEstudo).length
  };
}

function calibAnaliseModelo_(ctx) {
  // só a janela recente: previsões antigas vieram de versões anteriores do modelo
  const lim = new Date(ctx.hoje);
  lim.setDate(lim.getDate() - ctx.cfg.janelaRecenteDias);
  const rows = ctx.revisoes.filter(function (r) { return isFinite(r.p) && r.data >= lim; });
  if (rows.length < 10) return { n: rows.length };
  let q = 0, sp = 0, sa = 0, brier = 0;
  rows.forEach(function (r) {
    const a = r.acertos / r.total;
    q += r.total; sp += r.p * r.total; sa += r.acertos;
    brier += r.total * (a - r.p) * (a - r.p);
  });
  const pMed = sp / q, accMed = sa / q;
  let brierBase = 0, sxy = 0, sxx = 0;
  rows.forEach(function (r) {
    const a = r.acertos / r.total;
    brierBase += r.total * (a - accMed) * (a - accMed);
    sxy += r.total * (r.p - pMed) * (a - accMed);
    sxx += r.total * (r.p - pMed) * (r.p - pMed);
  });
  const g = calibAgregar_(rows, ctx.settings.retentionTarget);
  const apos = rows.filter(function (r) { return r.aposRememoracao; });
  let aposRem = null;
  if (apos.length) {
    let qa = 0, pa = 0, aa = 0;
    apos.forEach(function (r) { qa += r.total; pa += r.p * r.total; aa += r.acertos; });
    aposRem = { n: apos.length, pMed: pa / qa, accMed: aa / qa };
  }
  let beta = NaN;
  if (typeof recalibracaoPrevisao_ === 'function') {
    try { beta = recalibracaoPrevisao_(readSheetData(SHEET_NAMES.REVISAO_LOG)).beta; } catch (e) { beta = NaN; }
  }
  return {
    beta: beta,
    aposRem: aposRem,
    n: rows.length, pMed: pMed, accMed: accMed, vies: accMed - pMed, se: g.se,
    brier: brier / q, brierBase: brierBase / q,
    habilidade: brierBase > 0 ? 1 - brier / brierBase : NaN,
    inclinacao: sxx > 0 ? sxy / sxx : NaN
  };
}

// ---------------------------------------------------------------------------
// SUGESTÕES
// ---------------------------------------------------------------------------

/**
 * Imin. Pergunta: revisões feitas nos intervalos mais curtos estão ACIMA da
 * meta (foram cedo demais)? Testa pisos candidatos k = Imin+1 … Imin+passo:
 * o grupo "t < k" são revisões que um Imin = k teria empurrado para depois.
 */
function calibSugerirImin_(ctx, out) {
  const cfg = ctx.cfg, s = ctx.settings, g0 = s.mcqGuessFloor;
  const atual = Math.round(s.Imin);

  // 1) as revisões no próprio piso atual estão abaixo da meta? → piso alto demais
  const noPiso = ctx.revisoes.filter(function (r) { return r.t <= atual; });
  const gPiso = calibAgregar_(noPiso, s.retentionTarget);
  if (calibVeredito_(gPiso, cfg) === 'abaixo') {
    out.push(calibSugestao_('Imin', atual, Math.max(1, atual - 1), calibConfianca_(gPiso, cfg),
      'Revisões com intervalo ≤ ' + atual + ' d acertaram ' + calibPct_(gPiso.acc) + ' (IC ' + calibIC_(gPiso) +
      ', ' + gPiso.n + ' revisões) contra meta de ' + calibPct_(gPiso.meta) +
      '. Mesmo no intervalo mínimo você já está esquecendo: vale deixar o motor marcar mais cedo.', true));
    return;
  }

  // 2) candidatos acima do atual
  let melhor = null;
  for (let k = atual + 1; k <= atual + cfg.passoMaxImin + 3; k++) {
    const grupo = ctx.revisoes.filter(function (r) { return r.t < k; });
    const g = calibAgregar_(grupo, s.retentionTarget);
    if (calibVeredito_(g, cfg) !== 'acima') continue;
    const ideais = grupo.map(function (r) { return calibIntervaloIdeal_(r, isFinite(r.meta) ? r.meta : s.retentionTarget, g0); });
    const iMed = calibMediana_(ideais);
    melhor = { k: k, g: g, iMed: iMed };
  }
  if (melhor) {
    let alvo = Math.min(melhor.k, Math.floor(melhor.iMed), atual + cfg.passoMaxImin);
    alvo = Math.max(atual + 1, alvo);
    out.push(calibSugestao_('Imin', atual, alvo, calibConfianca_(melhor.g, cfg),
      'Revisões com intervalo < ' + melhor.k + ' d acertaram ' + calibPct_(melhor.g.acc) + ' (IC ' + calibIC_(melhor.g) +
      ', ' + melhor.g.n + ' revisões) contra meta de ' + calibPct_(melhor.g.meta) +
      '. Pela curva de esquecimento, o intervalo mediano que levaria essas revisões à meta seria ~' +
      Math.round(melhor.iMed) + ' d. Sobe no máximo ' + cfg.passoMaxImin + ' por rodada.', true));
    return;
  }
  out.push(calibSugestao_('Imin', atual, atual, gPiso.n >= cfg.minRevisoesGrupo ? 'média' : 'baixa',
    gPiso.n >= cfg.minRevisoesGrupo
      ? 'Revisões nos intervalos curtos estão compatíveis com a meta (' + calibPct_(gPiso.acc) + ', IC ' + calibIC_(gPiso) +
        '). Nada indica que o piso esteja segurando você.'
      : 'Poucas revisões com intervalo ≤ ' + atual + ' d (' + gPiso.n + '). Sem evidência para mexer.', false));
}

/**
 * Crescimento dos intervalos. Olha as revisões recentes com intervalo livre
 * (> Imin). Se o acerto fica consistentemente ACIMA da meta, o agendador está
 * conservador → deixar o intervalo crescer mais rápido. Se ABAIXO, o contrário.
 */
function calibSugerirCrescimento_(ctx, geral, out) {
  const cfg = ctx.cfg, s = ctx.settings;
  let g = geral.livres;
  const ideais = geral.livresRows.map(function (r) {
    return calibIntervaloIdeal_(r, isFinite(r.meta) ? r.meta : s.retentionTarget, s.mcqGuessFloor) / Math.max(1, r.t);
  });
  const fator = calibMediana_(ideais);
  const txtFator = isFinite(fator) ? ' Pela curva, o intervalo ideal mediano seria ~' + fator.toFixed(2) + '× o que foi usado.' : '';
  let base = 'Últimos ' + cfg.janelaRecenteDias + ' dias, revisões com intervalo > Imin: ' + calibPct_(g.acc) +
    ' de acerto (IC ' + calibIC_(g) + ', ' + g.n + ' revisões) contra meta de ' + calibPct_(g.meta) + '.';

  // A média geral pode esconder faixas opostas (curtas acima, longas abaixo).
  // Se a média está na meta, decide pelas faixas de intervalo.
  let ver = calibVeredito_(g, cfg);
  if (ver === 'na meta') {
    const faixas = cfg.faixas.map(function (f) {
      const gf = calibAgregar_(geral.livresRows.filter(function (r) { return r.t >= f[0] && r.t <= f[1]; }), s.retentionTarget);
      gf.rotulo = f[0] + '–' + (f[1] >= 9999 ? '∞' : f[1]) + ' d';
      gf.v = calibVeredito_(gf, cfg);
      return gf;
    });
    const abaixo = faixas.filter(function (f) { return f.v === 'abaixo'; });
    const acima = faixas.filter(function (f) { return f.v === 'acima'; });
    const desc = function (lista) { return lista.map(function (f) { return f.rotulo + ': ' + calibPct_(f.acc) + ' (' + f.n + ')'; }).join('; '); };
    if (abaixo.length && !acima.length) { ver = 'abaixo'; g = abaixo[0]; base += ' Mas a faixa ' + desc(abaixo) + ' fica abaixo da meta.'; }
    else if (acima.length && !abaixo.length) { ver = 'acima'; g = acima[0]; base += ' Mas a faixa ' + desc(acima) + ' fica acima da meta.'; }
    else if (acima.length && abaixo.length) {
      base += ' Faixas opostas: acima em ' + desc(acima) + ', abaixo em ' + desc(abaixo) +
        '. Seu esquecimento acelera mais do que o modelo supõe nos intervalos longos; o motor aprende isso por tema com o tempo. Não mexer na sonda por enquanto.';
    }
  }

  if (ver === 'acima') {
    if (!s.useGrowthProbe) {
      out.push(calibSugestao_('useGrowthProbe', 'false', 'true', calibConfianca_(g, cfg),
        base + ' O agendador está conservador; ligue a sonda de crescimento (em Ajustes).' + txtFator, false));
    } else {
      const novo = Math.min(calibLimites_().growthProbeMax.max, Math.round((s.growthProbeMax + 0.25) * 100) / 100);
      out.push(calibSugestao_('growthProbeMax', s.growthProbeMax, novo, calibConfianca_(g, cfg),
        base + ' O agendador está conservador: deixe cada intervalo crescer mais por revisão bem-sucedida.' + txtFator, true));
    }
  } else if (ver === 'abaixo') {
    const novo = Math.max(1.2, Math.round((s.growthProbeMax - 0.2) * 100) / 100);
    out.push(calibSugestao_('growthProbeMax', s.growthProbeMax, novo, calibConfianca_(g, cfg),
      base + ' Os intervalos estão crescendo rápido demais para a sua memória.' + txtFator, novo !== s.growthProbeMax));
  } else {
    out.push(calibSugestao_('growthProbeMax', s.growthProbeMax, s.growthProbeMax, ver === 'pouco dado' ? 'baixa' : 'média',
      ver === 'pouco dado' ? base + ' Pouco dado para concluir.'
        : (base.indexOf('Faixas opostas') >= 0 ? base : base + ' O agendador está atingindo a meta — manter.'), false));
  }
}

function calibSugerirImax_(ctx, out) {
  const cfg = ctx.cfg, s = ctx.settings;
  const imax = Math.round(s.Imax);
  const intervalos = ctx.spaced.filter(function (r) { return r.ultima && r.proxima; })
    .map(function (r) { return Math.round((r.proxima - r.ultima) / 86400000); });
  const noTeto = intervalos.filter(function (d) { return d >= 0.95 * imax; }).length;
  const frac = intervalos.length ? noTeto / intervalos.length : 0;
  const longas = ctx.revisoes.filter(function (r) { return r.t >= 0.6 * imax; });
  const g = calibAgregar_(longas, s.retentionTarget);
  const ver = calibVeredito_(g, cfg);
  const maior = intervalos.length ? Math.max.apply(null, intervalos) : 0;

  if (frac >= 0.15 && ver === 'acima') {
    const novo = Math.min(calibLimites_().Imax.max, Math.round(imax * 1.33));
    out.push(calibSugestao_('Imax', imax, novo, calibConfianca_(g, cfg),
      calibPct_(frac) + ' dos temas estão no teto de ' + imax + ' d e as revisões longas (≥ ' + Math.round(0.6 * imax) +
      ' d) acertam ' + calibPct_(g.acc) + ' (IC ' + calibIC_(g) + '). O teto está segurando temas que aguentariam mais. ' +
      'Atenção: não suba além da distância até a sua prova.', true));
  } else if (ver === 'abaixo') {
    const novo = Math.max(calibLimites_().Imax.min, Math.round(imax * 0.8));
    out.push(calibSugestao_('Imax', imax, novo, calibConfianca_(g, cfg),
      'Revisões longas (≥ ' + Math.round(0.6 * imax) + ' d) acertam só ' + calibPct_(g.acc) + ' (IC ' + calibIC_(g) +
      ') contra meta de ' + calibPct_(g.meta) + '. Teto mais baixo evita esquecer temas "firmes".', true));
  } else {
    out.push(calibSugestao_('Imax', imax, imax, 'média',
      'Maior intervalo agendado hoje: ' + maior + ' d; ' + noTeto + ' tema(s) no teto de ' + imax + ' d. ' +
      (longas.length ? 'Revisões longas: ' + calibPct_(g.acc) + ' (' + g.n + ').' : 'Ainda não há revisões longas o bastante para testar o teto.') +
      ' O teto não está limitando nada — manter.', false));
  }
}

/**
 * Meta de retenção x carga. Não é "certo/errado": é uma troca. Só sugere
 * quando a carga prevista foge muito do orçamento diário de questões.
 * Multiplicador de intervalo para meta nova m2 (com piso de chute g):
 *   I ∝ -ln((m - g)/(1 - g))
 */
function calibSugerirMeta_(ctx, carga, geral, out) {
  const s = ctx.settings, g = s.mcqGuessFloor, m = s.retentionTarget;
  const mult = function (m2) {
    const r1 = (m - g) / (1 - g), r2 = (m2 - g) / (1 - g);
    return Math.log(r2) / Math.log(r1);
  };
  const base = 'Demanda (vencem nos próx. ' + carga.dias + ' d + atrasadas, diluídas): ' + carga.revisoesDia.toFixed(1) + ' revisões/dia × ~' +
    Math.round(carga.qPorRevisao) + ' questões ≈ ' + Math.round(carga.questoesDia) + ' questões/dia, orçamento de ' +
    carga.orcamento + '/dia' + (carga.vencidas ? '; ' + carga.vencidas + ' já vencidas' : '') + '.';

  if (isFinite(carga.razao) && carga.razao > 1.3 && m - 0.05 >= 0.70) {
    const m2 = Math.round((m - 0.05) * 100) / 100;
    const k = mult(m2);
    out.push(calibSugestao_('retentionTarget', m, m2, 'média',
      base + ' A fila não cabe no orçamento. Meta ' + calibPct_(m) + '→' + calibPct_(m2) + ' deixa os intervalos ~' +
      Math.round((k - 1) * 100) + '% maiores (carga ~' + Math.round((1 - 1 / k) * 100) + '% menor). ' +
      'Alternativa sem perder retenção: subir reviewDailyQuestions para ~' + Math.round(carga.questoesDia) + '.', true));
  } else if (isFinite(carga.razao) && carga.razao < 0.6 && carga.vencidas <= 2 && m + 0.05 <= 0.90 && calibVeredito_(geral.recentes, ctx.cfg) !== 'abaixo') {
    const m2 = Math.round((m + 0.05) * 100) / 100;
    const k = mult(m2);
    out.push(calibSugestao_('retentionTarget', m, m2, 'baixa',
      base + ' Sobra orçamento. Meta ' + calibPct_(m) + '→' + calibPct_(m2) + ' encurta os intervalos ~' +
      Math.round((1 - k) * 100) + '% e aumenta a retenção. Só faça se o tempo livre não for para temas novos.', true));
  } else {
    out.push(calibSugestao_('retentionTarget', m, m, 'média', base + ' Carga compatível com o orçamento — manter.', false));
  }
}

function calibSugerirModelo_(ctx, cal, geral, out) {
  if (!cal || cal.n < 30) {
    out.push(calibSugestao_('(modelo)', '—', '—', 'baixa',
      'Só ' + ((cal && cal.n) || 0) + ' revisões com previsão registrada (p_prev). Calibração do modelo ainda não avaliável.', false));
    return;
  }
  const sig = isFinite(cal.se) && Math.abs(cal.vies) > 1.96 * cal.se;
  let txt = 'Últimos ' + ctx.cfg.janelaRecenteDias + ' dias, ' + cal.n + ' revisões com previsão: previsto ' + calibPct_(cal.pMed) + ', real ' + calibPct_(cal.accMed) +
    ' (viés ' + (cal.vies >= 0 ? '+' : '') + (cal.vies * 100).toFixed(1) + ' pp' + (sig ? ', significativo' : ', dentro do ruído') + '). ' +
    'Inclinação ' + (isFinite(cal.inclinacao) ? cal.inclinacao.toFixed(2) : '—') + ' (1 = perfeito, 0 = não discrimina); ' +
    'ganho sobre chutar a média: ' + (isFinite(cal.habilidade) ? (cal.habilidade * 100).toFixed(0) + '%' : '—') + '. ';
  const agendador = calibVeredito_(geral.livres, ctx.cfg);
  if (sig && Math.abs(cal.vies) > 0.05) {
    txt += cal.vies > 0 ? 'A previsão exibida é pessimista (você acerta mais do que ela diz). ' : 'A previsão exibida é otimista (você acerta menos do que ela diz). ';
    if (agendador === 'na meta') txt += 'Mas o agendamento está batendo a meta pelo acerto REAL (sugestão de crescimento acima), então o viés está no número mostrado, não nas datas: nenhuma configuração a mudar.';
    else if (agendador === 'acima') txt += 'Consistente com o agendador conservador apontado acima.';
    else if (agendador === 'abaixo') txt += 'Consistente com os intervalos longos demais apontados acima.';
    else txt += 'Ainda pouco dado no agendador para cruzar as duas leituras.';
  } else {
    txt += 'Sem ajuste recomendado.';
  }
  if (isFinite(cal.habilidade) && cal.habilidade < 0) {
    txt += ' A previsão crua do modelo erra mais do que se dissesse sempre a sua média: ela não separa temas fortes de fracos. ' +
      'Por isso a fila mostra o acerto previsto recalibrado pelo seu acerto recente (β atual ' +
      (isFinite(cal.beta) ? cal.beta.toFixed(2) : '0') + ': quanto da previsão crua ainda entra no número). É um ponto do modelo, não de configuração.';
  } else if (isFinite(cal.inclinacao) && cal.inclinacao < 0.3) {
    txt += ' Inclinação baixa é esperada: com ~5–6 questões por bloco, a maior parte da variação entre blocos é sorte.';
  }
  if (cal.aposRem && cal.aposRem.n >= 3) {
    txt += ' Logo depois de uma rememoração (' + cal.aposRem.n + ' revisões) a previsão foi ' + calibPct_(cal.aposRem.pMed) +
      ' e o acerto real ' + calibPct_(cal.aposRem.accMed) + ': a nota da rememoração está pesando como se fosse acerto em questões.';
  }
  out.push(calibSugestao_('(modelo)', '—', '—', sig ? 'média' : 'baixa', txt, false));
}

// ---------------------------------------------------------------------------
// SAÍDA
// ---------------------------------------------------------------------------

/** Resumo em JSON para o app (Ajustes → Avançado). */
function calibSalvarResumo_(ctx, res, sugestoes) {
  const s = ctx.settings, gt = res.geral.tudo, n4 = function (x) { return isFinite(x) ? Math.round(x * 10000) / 10000 : null; };
  const grupo = function (g, extra) {
    const o = { n: g.n, acc: n4(g.acc), lo: n4(g.lo), hi: n4(g.hi), meta: n4(g.meta), veredito: g.veredito || null };
    Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
    return o;
  };
  const anterior = calibrarRelatorio();
  const resumo = {
    geradoEm: new Date().toISOString(),
    janelaDias: ctx.cfg.janelaDias,
    revisoes: gt.n, questoes: gt.q, acerto: n4(gt.acc), ic: [n4(gt.lo), n4(gt.hi)], meta: n4(gt.meta),
    atuais: {
      retentionTarget: s.retentionTarget, Imin: s.Imin, Imax: s.Imax, useGrowthProbe: s.useGrowthProbe,
      growthProbeMax: s.growthProbeMax, reviewDailyQuestions: s.reviewDailyQuestions
    },
    sugestoes: sugestoes.map(function (x) {
      // continua marcada como aplicada se a mesma sugestão já foi aplicada
      const igual = anterior && Array.isArray(anterior.sugestoes) && anterior.sugestoes.some(function (y) {
        return y.aplicada && y.parametro === x.parametro && String(y.sugerido) === String(x.sugerido);
      });
      return { parametro: x.parametro, atual: x.atual, sugerido: x.sugerido, confianca: x.confianca, porque: x.porque, acionavel: x.acionavel, aplicada: !!igual && x.acionavel };
    }),
    faixas: res.faixas.map(function (f) { return grupo(f, { rotulo: f.rotulo }); }),
    areas: res.areas.map(function (a) { return grupo(a, { area: a.area }); }),
    carga: {
      vencidas: res.carga.vencidas, revisoesDia: n4(res.carga.revisoesDia), questoesDia: n4(res.carga.questoesDia),
      orcamento: res.carga.orcamento, feitasDia28: n4(res.carga.feitasDia28), diasAtivos28: res.carga.diasAtivos28
    },
    modelo: res.calibracao && res.calibracao.n >= 10 ? {
      n: res.calibracao.n, previsto: n4(res.calibracao.pMed), real: n4(res.calibracao.accMed),
      vies: n4(res.calibracao.vies), habilidade: n4(res.calibracao.habilidade), inclinacao: n4(res.calibracao.inclinacao)
    } : null
  };
  PropertiesService.getScriptProperties().setProperty('CALIB_ULTIMO', JSON.stringify(resumo));
  return resumo;
}

function calibAba_(ss, nome, cabecalho) {
  let sh = ss.getSheetByName(nome);
  if (!sh) {
    sh = ss.insertSheet(nome);
    if (cabecalho) {
      sh.getRange(1, 1, 1, cabecalho.length).setValues([cabecalho]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  }
  return sh;
}

function calibEscreverRelatorio_(ss, ctx, res, sugestoes) {
  const sh = calibAba_(ss, 'CALIBRACAO');
  sh.clear();
  const linhas = [];
  const marcas = [];            // [linha, tipo] para formatar depois
  const push = function (row, tipo) {
    const r = row.slice();
    while (r.length < 6) r.push('');
    linhas.push(r);
    if (tipo) marcas.push([linhas.length, tipo]);
  };
  const s = ctx.settings, geral = res.geral;
  const fuso = Session.getScriptTimeZone();

  push(['Calibrador — ' + Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm')], 'titulo');
  push(['Janela: ' + ctx.cfg.janelaDias + ' dias · ' + geral.tudo.n + ' revisões com questões (' + geral.tudo.q +
    ' questões) · acerto ' + calibPct_(geral.tudo.acc) + ' (IC ' + calibIC_(geral.tudo) + ') · meta média ' + calibPct_(geral.tudo.meta)]);
  push(['Atuais: meta ' + calibPct_(s.retentionTarget) + ' · Imin ' + s.Imin + ' · Imax ' + s.Imax +
    ' · sonda ' + (s.useGrowthProbe ? 'ligada (máx ' + s.growthProbeMax + '×)' : 'desligada') +
    ' · piso de chute ' + s.mcqGuessFloor + ' · orçamento ' + s.reviewDailyQuestions + ' q/dia']);
  push(['']);

  push(['SUGESTÕES'], 'secao');
  push(['Parâmetro', 'Atual', 'Sugerido', 'Confiança', 'Por quê', 'Aplicar?'], 'cab');
  sugestoes.forEach(function (x) {
    push([x.parametro, x.atual, x.sugerido, x.confianca, x.porque, x.acionavel ? '' : '—'], x.acionavel ? 'acao' : 'manter');
  });
  push(['Para aplicar: escreva SIM na coluna "Aplicar?" e rode calibrarAplicarMarcadas(). Depois, rode apiRecompute() para reagendar.'], 'nota');
  push(['']);

  push(['ACERTO POR INTERVALO (dias desde a revisão anterior)'], 'secao');
  push(['Faixa', 'Revisões', 'Acerto', 'IC 95%', 'Meta média', 'Leitura'], 'cab');
  res.faixas.forEach(function (f) {
    push([f.rotulo, f.n, calibPct_(f.acc, 1), calibIC_(f), calibPct_(f.meta), f.veredito]);
  });
  push(['Com o agendador funcionando, todas as faixas ficam perto da meta (ele escolhe o intervalo para isso). ' +
    'Faixa curta "acima" = revisões cedo demais; faixa longa "abaixo" = intervalos longos demais.'], 'nota');
  push(['']);

  push(['POR ÁREA'], 'secao');
  push(['Área', 'Revisões', 'Acerto', 'IC 95%', 'Meta média', 'Leitura'], 'cab');
  res.areas.forEach(function (a) {
    push([a.area, a.n, calibPct_(a.acc, 1), calibIC_(a), calibPct_(a.meta), a.veredito]);
  });
  push(['']);

  const c = res.carga;
  push(['CARGA'], 'secao');
  push(['Próximos ' + c.dias + ' dias (+ vencidas)', (c.noPeriodo + c.vencidas) + ' revisões', c.revisoesDia.toFixed(1) + '/dia', '~' + Math.round(c.questoesDia) + ' q/dia', 'orçamento ' + c.orcamento, 'razão ' + (isFinite(c.razao) ? c.razao.toFixed(2) : '—')]);
  push(['Vencidas agora', c.vencidas, '', '', '', '']);
  push(['Últimos 28 dias', c.feitasDia28.toFixed(1) + ' revisões/dia', c.diasAtivos28 + ' dias com revisão', '', '', '']);
  push(['Efeito da meta nos intervalos (piso de chute ' + s.mcqGuessFloor + '):'], 'nota');
  [0.70, 0.75, 0.80, 0.85, 0.90].forEach(function (m2) {
    const g = s.mcqGuessFloor, m = s.retentionTarget;
    const k = Math.log((m2 - g) / (1 - g)) / Math.log((m - g) / (1 - g));
    push(['meta ' + calibPct_(m2), 'intervalos ×' + k.toFixed(2), 'carga ×' + (1 / k).toFixed(2), m2 === Math.round(m * 100) / 100 ? '← atual' : '', '', '']);
  });

  const w = 6;
  sh.getRange(1, 1, linhas.length, w).setValues(linhas);
  marcas.forEach(function (mk) {
    const r = sh.getRange(mk[0], 1, 1, w);
    if (mk[1] === 'titulo') r.setFontWeight('bold').setFontSize(14);
    if (mk[1] === 'secao') r.setFontWeight('bold').setFontColor('#4F46E5');
    if (mk[1] === 'cab') r.setFontWeight('bold').setBackground('#EEF0FB');
    if (mk[1] === 'acao') r.setBackground('#FFF6DB');
    if (mk[1] === 'manter') r.setFontColor('#4A4F63');
    if (mk[1] === 'nota') r.setFontStyle('italic').setFontColor('#6B7085');
  });
  sh.getRange(1, 5, linhas.length, 1).setWrap(true);
  sh.setColumnWidth(1, 170);
  sh.setColumnWidths(2, 4, 110);
  sh.setColumnWidth(5, 620);
  sh.setColumnWidth(6, 90);
}

function calibRegistrarHistorico_(ss, ctx, sugestoes) {
  const sh = calibAba_(ss, 'CALIBRACAO_HIST', ['data', 'tipo', 'parametro', 'atual', 'sugerido', 'confianca', 'porque']);
  const agora = new Date();
  const linhas = sugestoes.filter(function (x) { return x.acionavel; }).map(function (x) {
    return [agora, 'SUGERIDO', x.parametro, x.atual, x.sugerido, x.confianca, x.porque];
  });
  if (!linhas.length) linhas.push([agora, 'SEM AJUSTE', '', '', '', '', ctx.revisoes.length + ' revisões analisadas']);
  sh.getRange(sh.getLastRow() + 1, 1, linhas.length, 7).setValues(linhas);
}
