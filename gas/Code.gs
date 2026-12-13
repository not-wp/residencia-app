/**
 * Sistema de Revisão Espaçada para Residência Médica
 * Backend em Google Apps Script
 */

// ============================================================================
// CONFIGURAÇÃO E CONSTANTES
// ============================================================================

const SHEET_NAMES = {
  LOG: 'LOG',
  STATS: 'STATS',
  SPACED: 'SPACED',
  REVER_HOJE: 'REVER_HOJE',
  MODEL: 'MODEL',
  REVISAO_LOG: 'REVISAO_LOG',
  SETTINGS: 'SETTINGS',
  EXAM_CONFIG: 'EXAM_CONFIG',
  REST_DAYS: 'REST_DAYS',
  FRASES: 'FRASES',
  SIMULADOS: 'SIMULADOS'
};

const HEADERS = {
  LOG: ['data', 'area', 'subarea', 'total', 'acertos', 'tempoMedioSeg', 'difPercebida', 'flags', 'obs', 'uid'],
  STATS: ['area', 'subarea', 'total_blocos', 'questoes', 'acertos', 'acerto_vida', 'acerto_28d', 'acerto_7d', 'tempo_medio', 'flags_28d', 'dif_media', 'ultimaData'],
  SPACED: ['alvo', 'ultimaRevisao', 'estabilidade', 'dificuldade_media', 'proximaRevisao', 'lapses', 'prioridade', 'hidden', 'hidden_since'],
  REVER_HOJE: ['alvo', 'prioridade', 'proximaRevisao', 'estabilidade', 'feito'],
  MODEL: ['alvo', 'theta0', 'theta1', 'theta2', 'S_atual', 'ultima_atualizacao', 'sigma', 'n_eff', 'weibull_k', 'hidden', 'hidden_since'],
  REVISAO_LOG: ['data', 'alvo', 'tDias', 'metaUsada', 'p_prev', 'acertou', 'tempoSeg', 'difPercebida', 'flags', 'obs', 'total', 'acertos', 'tipo'],
  // Mesmas colunas da aba que já existia na planilha (vazia e sem uso até aqui).
  REST_DAYS: ['date', 'note'],
  // Frases de revisão antes de dormir, lançadas depois das questões (uma linha por dia + tema).
  FRASES: ['data', 'alvo', 'texto', 'atualizadoEm'],
  // Simulados: uma linha por (simulado, grande área). Fora do LOG de propósito —
  // não alimenta revisão espaçada, STATS nem modelo; só as estatísticas de questões.
  SIMULADOS: ['id', 'data', 'nome', 'banca', 'area', 'questoes', 'acertos', 'tempoMin', 'obs', 'criadoEm'],
  SETTINGS: ['retentionTarget', 'wPeg', 'wTempo', 'wDif', 'alpha', 'overdueMode', 'lrEta', 'regLambda', 'halfLifeDecayDays', 'reviewOutcomeWeight', 'Smin', 'Smax', 'Imin', 'Imax', 'betaUncertainty', 'shrinkageC', 'lambdaDiversity', 'planGainMix', 'flashcardsPerMinBase', 'reviewDailyQuestions', 'minD1ReadMin', 'banditEnabledForGuide', 'kappaPriToDelta', 'fatigueFactor', 'lambdaSurprise', 'coverageTarget7d', 'powerAlphaScale', 'powerBetaScale', 'powerDiversityScale', 'maintAlphaScale', 'maintBetaScale', 'maintDiversityScale', 'useAdvancedPriority', 'useGainLCB', 'useRLSKalman', 'useDiversityReg', 'useWeibull', 'useBanditPlanner', 'desiredDifficultyIntensity', 'useGrowthProbe', 'growthProbeMinStreak', 'growthProbeRate', 'growthProbeMax', 'mcqGuessFloor'],
  EXAM_CONFIG: ['area', 'peso', 'dataProva']
};

const DEFAULT_SETTINGS = {
  retentionTarget: 0.90,
  wPeg: 0.20,
  wTempo: 0.10,
  wDif: 0.20,
  alpha: 0.35,
  overdueMode: 'linear',
  lrEta: 0.08,
  regLambda: 0.02,
  halfLifeDecayDays: 56,
  reviewOutcomeWeight: 3.0,
  Smin: 2,
  Smax: 120,
  Imin: 2,
  Imax: 90,
  betaUncertainty: 0.50,
  shrinkageC: 8.0,
  lambdaDiversity: 0.25,
  planGainMix: 0.5,
  flashcardsPerMinBase: 2.0,
  reviewDailyQuestions: 50,
  minD1ReadMin: 15,
  banditEnabledForGuide: true,
  kappaPriToDelta: 0.2,
  fatigueFactor: 0.3,
  lambdaSurprise: 0.4,
  coverageTarget7d: 0.25,
  powerAlphaScale: 0.9,
  powerBetaScale: 0.8,
  powerDiversityScale: 0.7,
  maintAlphaScale: 1.2,
  maintBetaScale: 1.2,
  maintDiversityScale: 1.3,
  useAdvancedPriority: false,
  useGainLCB: true,
  useRLSKalman: true,
  useDiversityReg: false,
  useWeibull: false,
  useBanditPlanner: false,
  desiredDifficultyIntensity: 0.6,
  useGrowthProbe: true,
  growthProbeMinStreak: 3,
  growthProbeRate: 0.15,
  growthProbeMax: 1.5,
  // Piso de chute em múltipla escolha (1/nº de alternativas). 0.25 = 4 alternativas.
  // Usado só para converter recall latente em acerto esperado. 0 desliga.
  mcqGuessFloor: 0.25
};

const WEIBULL_STATE_PREFIX = 'WEIBULL_SHAPE_';
const weibullShapeCache = {};

// ============================================================================
// SERVIDOR WEB
// ============================================================================

function doGet(e) {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('Sistema de Revisão Espaçada')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// ============================================================================
// UTILITÁRIOS DE PLANILHA
// ============================================================================

function getOrCreateSheet(sheetName, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  if (headers && headers.length > 0) {
    const lastColumn = sheet.getLastColumn();
    const isNewSheet = lastColumn === 0;
    if (lastColumn < headers.length) {
      sheet.insertColumnsAfter(Math.max(1, lastColumn), headers.length - lastColumn);
    }

    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    const existingHeaders = isNewSheet ? [] : headerRange.getValues()[0];
    let needsUpdate = isNewSheet;
    for (let i = 0; i < headers.length && !needsUpdate; i++) {
      if (existingHeaders[i] !== headers[i]) {
        needsUpdate = true;
      }
    }
    if (needsUpdate) {
      headerRange.setValues([headers]);
      headerRange.setFontWeight('bold');
    }

    if (lastColumn > headers.length) {
      sheet.getRange(1, headers.length + 1, 1, lastColumn - headers.length).clearContent();
    }
    // Sem setFontWeight incondicional aqui: numa aba já criada e com headers
    // corretos (o caso comum, toda chamada) isso era uma escrita desnecessária
    // repetida em praticamente toda função da API.
  }

  return sheet;
}

function readSheetData(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return [];
  
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  
  const data = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  // Na aba MODEL, colunas numéricas herdaram formato de data em algumas linhas
  // (a planilha mostra sigma = "1900-01-01"). getValues() devolve Date nesses
  // casos e o parseFloat virava NaN. Converte de volta para o número de série.
  const numericas = sheetName === SHEET_NAMES.MODEL ? MODEL_COLUNAS_NUMERICAS() : null;

  return data.map(row => {
    const obj = {};
    headers.forEach((header, idx) => {
      let v = row[idx];
      if (numericas && numericas[header] && v instanceof Date) v = dataParaSerial(v);
      obj[header] = v;
    });
    return obj;
  });
}

function MODEL_COLUNAS_NUMERICAS() {
  return { theta0: true, theta1: true, theta2: true, S_atual: true, sigma: true, n_eff: true, weibull_k: true };
}

function dataParaSerial(d) {
  const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  return (utc - Date.UTC(1899, 11, 30)) / 86400000;
}

// Força formato numérico nas colunas numéricas da MODEL (linhas 2..fim).
function formatarColunasModel(sheet) {
  try {
    const n = sheet.getLastRow() - 1;
    if (n < 1) return;
    sheet.getRange(2, 2, n, 4).setNumberFormat('0.000000');   // theta0..S_atual
    sheet.getRange(2, 7, n, 3).setNumberFormat('0.000000');   // sigma, n_eff, weibull_k
  } catch (e) {
    Logger.log('formatarColunasModel: ' + errorToString(e));
  }
}

function writeSheetRow(sheetName, rowData) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error(`Sheet ${sheetName} não encontrada`);

  const lastRow = sheet.getLastRow();
  const targetRow = lastRow + 1;

  const sanitized = rowData.map(value => {
    if (value instanceof Date && !isNaN(value)) {
      const copy = new Date(value.getTime());
      copy.setHours(0, 0, 0, 0);
      return copy;
    }
    return value;
  });

  sheet.getRange(targetRow, 1, 1, sanitized.length).setValues([sanitized]);

  sanitized.forEach((value, idx) => {
    if (value instanceof Date && !isNaN(value)) {
      sheet.getRange(targetRow, idx + 1).setNumberFormat('dd/mm/yyyy');
    }
  });
  // Sem flush() aqui: cada writeSheetRow forçava um round-trip síncrono ao
  // Sheets. As funções que chamam isto já fazem um único flush() no final
  // (normalmente no finally), depois de todas as escritas da requisição.
}

function updateSheetRow(sheetName, rowIndex, rowData) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error(`Sheet ${sheetName} não encontrada`);

  const sanitized = rowData.map(value => {
    if (value instanceof Date && !isNaN(value)) {
      const copy = new Date(value.getTime());
      copy.setHours(0, 0, 0, 0);
      return copy;
    }
    return value;
  });

  // rowIndex é baseado em 0, então +2 (1 para header, 1 para converter de 0-based)
  sheet.getRange(rowIndex + 2, 1, 1, sanitized.length).setValues([sanitized]);

  sanitized.forEach((value, idx) => {
    if (value instanceof Date && !isNaN(value)) {
      sheet.getRange(rowIndex + 2, idx + 1).setNumberFormat('dd/mm/yyyy');
    }
  });
  // Sem flush() aqui — ver comentário em writeSheetRow.
}

function clearSheetData(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) return;

  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).clear();
  }
  SpreadsheetApp.flush();
}

// Converte qualquer erro capturado em string segura para evitar que o catch dispare outro erro.
function errorToString(err) {
  try {
    if (err === null || err === undefined) {
      return 'Erro desconhecido.';
    }
    if (typeof err === 'string') {
      return err;
    }
    if (err.stack) {
      return String(err.stack);
    }
    if (err.message) {
      return String(err.message);
    }
    return JSON.stringify(err);
  } catch (stringifyErr) {
    return 'Erro desconhecido.';
  }
}

// Normaliza valores numéricos enviados à UI evitando NaN/Infinity.
function toFiniteOrNull(value, fallback = null) {
  if (value === null || value === undefined) {
    return fallback;
  }
  const num = Number(value);
  return isFinite(num) ? num : fallback;
}

function clearWeibullCache(area) {
  if (area) {
    delete weibullShapeCache[area];
  } else {
    Object.keys(weibullShapeCache).forEach(key => delete weibullShapeCache[key]);
  }
}

function loadWeibullState(area) {
  if (!area) return { sum: 0, count: 0 };
  const props = PropertiesService.getDocumentProperties();
  const raw = props.getProperty(WEIBULL_STATE_PREFIX + area);
  if (!raw) {
    return { sum: 0, count: 0 };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        sum: isFinite(parsed.sum) ? parsed.sum : 0,
        count: isFinite(parsed.count) ? parsed.count : 0
      };
    }
  } catch (e) {
    // se falhar, ignora e retorna estado vazio
  }
  return { sum: 0, count: 0 };
}

function saveWeibullState(area, state) {
  if (!area) return;
  const props = PropertiesService.getDocumentProperties();
  const payload = {
    sum: isFinite(state.sum) ? state.sum : 0,
    count: isFinite(state.count) ? state.count : 0
  };
  props.setProperty(WEIBULL_STATE_PREFIX + area, JSON.stringify(payload));
}

function computeWeibullShapeFromState(state, settings) {
  const shrink = Math.max(1, parseFloat(settings.shrinkageC) || DEFAULT_SETTINGS.shrinkageC);
  const sum = isFinite(state.sum) ? state.sum : 0;
  const count = isFinite(state.count) ? state.count : 0;
  const mean = (sum + shrink * 1) / (count + shrink);
  return clamp(mean, 0.5, 3.0);
}

function getWeibullShape(area, settings) {
  if (!area) return 1;
  if (weibullShapeCache.hasOwnProperty(area)) {
    return weibullShapeCache[area];
  }
  const state = loadWeibullState(area);
  const shape = computeWeibullShapeFromState(state, settings || DEFAULT_SETTINGS);
  weibullShapeCache[area] = shape;
  return shape;
}

function updateWeibullShape(area, sampleK, settings) {
  if (!area || !isFinite(sampleK)) {
    return;
  }
  const boundedSample = clamp(sampleK, 0.5, 3.0);
  const state = loadWeibullState(area);
  state.sum = (isFinite(state.sum) ? state.sum : 0) + boundedSample;
  state.count = (isFinite(state.count) ? state.count : 0) + 1;
  saveWeibullState(area, state);
  const updatedShape = computeWeibullShapeFromState(state, settings || DEFAULT_SETTINGS);
  weibullShapeCache[area] = updatedShape;
}

function estimateWeibullSample(tDias, meta, lambda) {
  if (!isFinite(tDias) || tDias <= 0) return null;
  if (!isFinite(lambda) || lambda <= 0) return null;
  const clampedMeta = clamp(meta, 0.01, 0.99);
  const numerator = Math.log(-Math.log(clampedMeta));
  const ratio = tDias / lambda;
  if (!isFinite(ratio) || ratio <= 0) return null;
  const denominator = Math.log(ratio);
  if (!isFinite(denominator) || Math.abs(denominator) < 1e-6) return null;
  const sample = numerator / denominator;
  if (!isFinite(sample) || sample <= 0) return null;
  return sample;
}

function parseIsoDateToLocal(dateInput) {
  if (dateInput === null || dateInput === undefined || dateInput === '') {
    return null;
  }

  if (dateInput instanceof Date && !isNaN(dateInput)) {
    const copy = new Date(dateInput.getTime());
    copy.setHours(0, 0, 0, 0);
    return copy;
  }

  if (typeof dateInput === 'number' && isFinite(dateInput)) {
    const fromNumber = new Date(dateInput);
    if (!isNaN(fromNumber)) {
      fromNumber.setHours(0, 0, 0, 0);
      return fromNumber;
    }
  }

  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (!trimmed) return null;

    // dd/mm/yyyy
    const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (brMatch) {
      const day = Number(brMatch[1]);
      const month = Number(brMatch[2]) - 1;
      const year = Number(brMatch[3]);
      const parsed = new Date(year, month, day);
      if (!isNaN(parsed)) {
        parsed.setHours(0, 0, 0, 0);
        return parsed;
      }
    }

    // yyyy-MM-dd or yyyy-MM-ddTHH:MM:SS
    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]) - 1;
      const day = Number(isoMatch[3]);
      const parsed = new Date(year, month, day);
      if (!isNaN(parsed)) {
        parsed.setHours(0, 0, 0, 0);
        return parsed;
      }
    }

    const fallback = new Date(trimmed);
    if (!isNaN(fallback)) {
      fallback.setHours(0, 0, 0, 0);
      return fallback;
    }
  }

  return null;
}

function parseSheetDate(value) {
  const parsed = parseIsoDateToLocal(value);
  if (parsed) return parsed;
  return null;
}

function formatDateDDMMYYYY(date) {
  const parsed = parseSheetDate(date);
  if (!parsed) return '';
  const day = String(parsed.getDate()).padStart(2, '0');
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const year = parsed.getFullYear();
  return `${day}/${month}/${year}`;
}

function formatDateISO(date) {
  const parsed = parseSheetDate(date) || (date instanceof Date ? new Date(date.getTime()) : null);
  if (!parsed || isNaN(parsed)) return '';
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// ============================================================================
// API: INICIALIZAÇÃO
// ============================================================================

function apiInit() {
  let lock = null;
  try {
    lock = LockService.getScriptLock();
    lock.tryLock(10000);
    
    // Criar todas as abas com headers
    Object.keys(SHEET_NAMES).forEach(key => {
      const sheetName = SHEET_NAMES[key];
      const headers = HEADERS[key];
      getOrCreateSheet(sheetName, headers);
    });
    
    // Garantir defaults em SETTINGS
    const settingsSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.SETTINGS);
    if (settingsSheet.getLastRow() <= 1) {
      const values = HEADERS.SETTINGS.map(key => DEFAULT_SETTINGS[key]);
      settingsSheet.appendRow(values);
      SpreadsheetApp.flush();
    }
    
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) {
      try {
        lock.releaseLock();
      } catch (err) {
        // ignore release errors
      }
    }
  }
}

function apiWhereAmI() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    name: ss.getName(),
    url: ss.getUrl(),
    id: ss.getId()
  };
}

// ============================================================================
// API: SETTINGS
// ============================================================================

// NOTA: apiGetUserDisplayName / apiSaveUserDisplayName NÃO ficam aqui.
// Elas já existem em outro arquivo .gs do projeto (é de lá que a saudação da
// sidebar sempre funcionou). Como todos os .gs compartilham um único escopo
// global, duplicá-las aqui — junto com um `const` de mesmo nome — derrubava o
// projeto inteiro no carregamento ("Identifier has already been declared"),
// fazendo apiInit() falhar e, em cascata, a fila do dia, o "De relance" e a
// revisão relâmpago pararem de carregar.

function apiGetSettings() {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.SETTINGS);
    if (!sheet || sheet.getLastRow() <= 1) {
      return Object.assign({}, DEFAULT_SETTINGS);
    }

    const headers = sheet.getRange(1, 1, 1, HEADERS.SETTINGS.length).getValues()[0];
    const values = sheet.getRange(2, 1, 1, HEADERS.SETTINGS.length).getValues()[0];

    const settings = Object.assign({}, DEFAULT_SETTINGS);
    headers.forEach((header, idx) => {
      settings[header] = values[idx];
    });

    return settings;
  } catch (e) {
    return Object.assign({}, DEFAULT_SETTINGS);
  }
}

// Valores padrão do algoritmo, para o botão "Restaurar padrões" dos Ajustes.
function apiGetDefaultSettings() {
  return { ok: true, settings: Object.assign({}, DEFAULT_SETTINGS) };
}

function apiSaveSettings(obj) {
  let lock = null;
  try {
    lock = LockService.getScriptLock();
    lock.tryLock(10000);
    
    const sheet = getOrCreateSheet(SHEET_NAMES.SETTINGS, HEADERS.SETTINGS);
    
    // Validações básicas
    obj.retentionTarget = Math.max(0.70, Math.min(0.98, parseFloat(obj.retentionTarget)));
    obj.Smin = Math.max(1, parseFloat(obj.Smin));
    obj.Smax = Math.max(obj.Smin, parseFloat(obj.Smax));
    obj.Imin = Math.max(1, parseFloat(obj.Imin));
    obj.Imax = Math.max(obj.Imin, parseFloat(obj.Imax));
    obj.halfLifeDecayDays = Math.max(1, parseFloat(obj.halfLifeDecayDays) || DEFAULT_SETTINGS.halfLifeDecayDays);
    obj.reviewOutcomeWeight = Math.max(0, parseFloat(obj.reviewOutcomeWeight) || DEFAULT_SETTINGS.reviewOutcomeWeight);
    obj.betaUncertainty = parseFloat(obj.betaUncertainty);
    if (!isFinite(obj.betaUncertainty)) obj.betaUncertainty = DEFAULT_SETTINGS.betaUncertainty;
    obj.shrinkageC = parseFloat(obj.shrinkageC);
    if (!isFinite(obj.shrinkageC)) obj.shrinkageC = DEFAULT_SETTINGS.shrinkageC;
    obj.lambdaDiversity = parseFloat(obj.lambdaDiversity);
    if (!isFinite(obj.lambdaDiversity)) obj.lambdaDiversity = DEFAULT_SETTINGS.lambdaDiversity;
    obj.planGainMix = clamp(parseFloat(obj.planGainMix), 0, 1);
    if (!isFinite(obj.planGainMix)) obj.planGainMix = DEFAULT_SETTINGS.planGainMix;
    obj.reviewDailyQuestions = Math.max(1, Math.round(parseFloat(obj.reviewDailyQuestions) || DEFAULT_SETTINGS.reviewDailyQuestions));
    obj.kappaPriToDelta = parseFloat(obj.kappaPriToDelta);
    if (!isFinite(obj.kappaPriToDelta)) obj.kappaPriToDelta = DEFAULT_SETTINGS.kappaPriToDelta;
    obj.kappaPriToDelta = Math.max(0, obj.kappaPriToDelta);
    obj.fatigueFactor = parseFloat(obj.fatigueFactor);
    if (!isFinite(obj.fatigueFactor)) obj.fatigueFactor = DEFAULT_SETTINGS.fatigueFactor;
    obj.fatigueFactor = clamp(obj.fatigueFactor, 0, 1);
    obj.lambdaSurprise = parseFloat(obj.lambdaSurprise);
    if (!isFinite(obj.lambdaSurprise) || obj.lambdaSurprise < 0) obj.lambdaSurprise = DEFAULT_SETTINGS.lambdaSurprise;
    obj.coverageTarget7d = parseFloat(obj.coverageTarget7d);
    if (!isFinite(obj.coverageTarget7d)) obj.coverageTarget7d = DEFAULT_SETTINGS.coverageTarget7d;
    obj.coverageTarget7d = clamp(obj.coverageTarget7d, 0, 1);
    obj.powerAlphaScale = parseFloat(obj.powerAlphaScale);
    if (!isFinite(obj.powerAlphaScale) || obj.powerAlphaScale <= 0) obj.powerAlphaScale = DEFAULT_SETTINGS.powerAlphaScale;
    obj.powerBetaScale = parseFloat(obj.powerBetaScale);
    if (!isFinite(obj.powerBetaScale) || obj.powerBetaScale <= 0) obj.powerBetaScale = DEFAULT_SETTINGS.powerBetaScale;
    obj.powerDiversityScale = parseFloat(obj.powerDiversityScale);
    if (!isFinite(obj.powerDiversityScale) || obj.powerDiversityScale <= 0) obj.powerDiversityScale = DEFAULT_SETTINGS.powerDiversityScale;
    obj.maintAlphaScale = parseFloat(obj.maintAlphaScale);
    if (!isFinite(obj.maintAlphaScale) || obj.maintAlphaScale <= 0) obj.maintAlphaScale = DEFAULT_SETTINGS.maintAlphaScale;
    obj.maintBetaScale = parseFloat(obj.maintBetaScale);
    if (!isFinite(obj.maintBetaScale) || obj.maintBetaScale <= 0) obj.maintBetaScale = DEFAULT_SETTINGS.maintBetaScale;
    obj.maintDiversityScale = parseFloat(obj.maintDiversityScale);
    if (!isFinite(obj.maintDiversityScale) || obj.maintDiversityScale <= 0) obj.maintDiversityScale = DEFAULT_SETTINGS.maintDiversityScale;
    obj.useAdvancedPriority = asBoolean(obj.useAdvancedPriority);
    obj.useGainLCB = asBoolean(obj.useGainLCB);
    obj.useRLSKalman = asBoolean(obj.useRLSKalman);
    obj.useDiversityReg = asBoolean(obj.useDiversityReg);
    obj.useWeibull = asBoolean(obj.useWeibull);
    obj.useBanditPlanner = asBoolean(obj.useBanditPlanner);
    obj.desiredDifficultyIntensity = parseFloat(obj.desiredDifficultyIntensity);
    if (!isFinite(obj.desiredDifficultyIntensity)) obj.desiredDifficultyIntensity = DEFAULT_SETTINGS.desiredDifficultyIntensity;
    obj.desiredDifficultyIntensity = clamp(obj.desiredDifficultyIntensity, 0, 1);
    obj.useGrowthProbe = asBoolean(obj.useGrowthProbe !== undefined ? obj.useGrowthProbe : DEFAULT_SETTINGS.useGrowthProbe);
    obj.growthProbeMinStreak = parseInt(obj.growthProbeMinStreak, 10);
    if (!isFinite(obj.growthProbeMinStreak) || obj.growthProbeMinStreak < 1) obj.growthProbeMinStreak = DEFAULT_SETTINGS.growthProbeMinStreak;
    obj.growthProbeRate = parseFloat(obj.growthProbeRate);
    if (!isFinite(obj.growthProbeRate) || obj.growthProbeRate < 0) obj.growthProbeRate = DEFAULT_SETTINGS.growthProbeRate;
    obj.growthProbeMax = parseFloat(obj.growthProbeMax);
    if (!isFinite(obj.growthProbeMax) || obj.growthProbeMax < 1) obj.growthProbeMax = DEFAULT_SETTINGS.growthProbeMax;

    obj.mcqGuessFloor = parseFloat(obj.mcqGuessFloor);
    if (!isFinite(obj.mcqGuessFloor) || obj.mcqGuessFloor < 0 || obj.mcqGuessFloor > 0.9) {
      obj.mcqGuessFloor = DEFAULT_SETTINGS.mcqGuessFloor;
    }

    const values = HEADERS.SETTINGS.map(key => obj[key] !== undefined ? obj[key] : DEFAULT_SETTINGS[key]);
    
    if (sheet.getLastRow() <= 1) {
      sheet.appendRow(values);
    } else {
      sheet.getRange(2, 1, 1, values.length).setValues([values]);
    }
    
    SpreadsheetApp.flush();

    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) {
      try {
        lock.releaseLock();
      } catch (err) {
        // ignore release errors
      }
    }
  }
}

// ============================================================================
// API: VISIBILIDADE DE ALVOS (CONGELAR/DESCONGELAR)
// ============================================================================

function apiListTargetsForVisibility(params) {
  try {
    getOrCreateSheet(SHEET_NAMES.SPACED, HEADERS.SPACED);
    getOrCreateSheet(SHEET_NAMES.MODEL, HEADERS.MODEL);

    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const modelData = readSheetData(SHEET_NAMES.MODEL);
    const statsData = readSheetData(SHEET_NAMES.STATS);

    const modelMap = {};
    modelData.forEach(row => {
      if (row && row.alvo) {
        modelMap[row.alvo] = row;
      }
    });

    const targetsMap = {};
    const areaMap = {};

    function ensureEntry(alvo) {
      if (!alvo) return null;
      const key = `${alvo}`.trim();
      if (!key) return null;
      if (!targetsMap[key]) {
        const parts = parseAlvoParts(key);
        const area = parts.area || '—';
        const subarea = parts.subarea || '';
        targetsMap[key] = {
          alvo: key,
          area,
          subarea,
          hidden: false,
          hidden_since: ''
        };
        if (!areaMap[area]) {
          areaMap[area] = new Set();
        }
        if (subarea) {
          areaMap[area].add(subarea);
        }
      }
      return targetsMap[key];
    }

    spacedData.forEach(row => {
      if (!row || !row.alvo) return;
      const entry = ensureEntry(row.alvo);
      if (!entry) return;
      const info = resolveHiddenState(row, modelMap[row.alvo]);
      if (info.hidden) {
        entry.hidden = true;
        entry.hidden_since = info.hiddenSince;
      } else if (!entry.hidden_since && info.hiddenSince) {
        entry.hidden_since = info.hiddenSince;
      }
    });

    modelData.forEach(row => {
      if (!row || !row.alvo) return;
      const entry = ensureEntry(row.alvo);
      if (!entry) return;
      const info = resolveHiddenState(null, row);
      if (info.hidden) {
        entry.hidden = true;
        entry.hidden_since = info.hiddenSince;
      } else if (!entry.hidden_since && info.hiddenSince) {
        entry.hidden_since = info.hiddenSince;
      }
    });

    statsData.forEach(row => {
      if (!row || !row.area) return;
      const alvo = `${row.area}::${row.subarea || ''}`;
      const entry = ensureEntry(alvo);
      if (entry && row.subarea) {
        areaMap[entry.area].add(row.subarea);
      }
    });

    const areas = Object.keys(areaMap)
      .filter(area => area && area !== '—')
      .sort();

    const targets = Object.values(targetsMap).sort((a, b) => {
      if (a.area === b.area) {
        return a.subarea.localeCompare(b.subarea);
      }
      return a.area.localeCompare(b.area);
    });

    const map = {};
    areas.forEach(area => {
      map[area] = Array.from(areaMap[area] || []).sort();
    });

    return { ok: true, areas, targets, map };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function apiHideTargets(payload) {
  try {
    const targets = normalizeTargetList((payload && payload.targets) || []);
    if (targets.length === 0) {
      return { ok: true, updated: 0 };
    }

    const todayISO = getTodayISO();
    const stateMap = {};
    targets.forEach(alvo => {
      stateMap[alvo] = { hidden: true, hiddenSince: todayISO };
    });

    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const modelData = readSheetData(SHEET_NAMES.MODEL);

    // Marca hidden=TRUE nas abas SPACED e MODEL.
    const touchedSpaced = updateHiddenStateForSheet(SHEET_NAMES.SPACED, 'SPACED', stateMap, spacedData);
    const touchedModel = updateHiddenStateForSheet(SHEET_NAMES.MODEL, 'MODEL', stateMap, modelData);

    const updatedSet = new Set();
    touchedSpaced.forEach(alvo => updatedSet.add(alvo));
    touchedModel.forEach(alvo => updatedSet.add(alvo));

    return { ok: true, updated: updatedSet.size, date: todayISO };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function apiUnhideTargets(payload) {
  try {
    const targets = normalizeTargetList((payload && payload.targets) || []);
    if (targets.length === 0) {
      return { ok: true, updated: 0 };
    }

    const settings = apiGetSettings();
    const metaRaw = parseFloat(settings.retentionTarget);
    const retentionTarget = isFinite(metaRaw) && metaRaw > 0 && metaRaw < 1
      ? metaRaw
      : DEFAULT_SETTINGS.retentionTarget;
    const Smin = toFiniteOrNull(settings.Smin, DEFAULT_SETTINGS.Smin) || DEFAULT_SETTINGS.Smin;
    const Smax = toFiniteOrNull(settings.Smax, DEFAULT_SETTINGS.Smax) || DEFAULT_SETTINGS.Smax;
    const Imin = toFiniteOrNull(settings.Imin, DEFAULT_SETTINGS.Imin) || DEFAULT_SETTINGS.Imin;
    const Imax = toFiniteOrNull(settings.Imax, DEFAULT_SETTINGS.Imax) || DEFAULT_SETTINGS.Imax;
    const useWeibull = asBoolean(settings.useWeibull);

    const today = agoraEstudo_();
    today.setHours(0, 0, 0, 0);
    const todayISO = formatDateISO(today);

    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const modelData = readSheetData(SHEET_NAMES.MODEL);
    const modelMap = {};
    modelData.forEach(row => {
      if (row && row.alvo) {
        modelMap[row.alvo] = row;
      }
    });

    const clearMap = {};
    targets.forEach(alvo => {
      clearMap[alvo] = { hidden: false, hiddenSince: '' };
    });

    // Marca hidden=FALSE nas abas SPACED e MODEL.
    const touchedSpaced = updateHiddenStateForSheet(SHEET_NAMES.SPACED, 'SPACED', clearMap, spacedData);
    const touchedModel = updateHiddenStateForSheet(SHEET_NAMES.MODEL, 'MODEL', clearMap, modelData);

    // Ao descongelar, recalculamos a próxima revisão a partir de hoje.
    const spacedSheet = getOrCreateSheet(SHEET_NAMES.SPACED, HEADERS.SPACED);
    const proxIdx = HEADERS.SPACED.indexOf('proximaRevisao');
    const estIdx = HEADERS.SPACED.indexOf('estabilidade');
    if (proxIdx >= 0 && spacedData.length > 0) {
      spacedData.forEach((row, idx) => {
        if (!row || !row.alvo) return;
        const alvo = `${row.alvo}`.trim();
        if (!alvo || !clearMap[alvo]) return;
        const parts = parseAlvoParts(alvo);
        const modelRow = modelMap[alvo];
        let S = toFiniteOrNull(row.estabilidade, null);
        if (!isFinite(S) || S === null || S <= 0) {
          const modelS = modelRow ? toFiniteOrNull(modelRow.S_atual, null) : null;
          S = isFinite(modelS) && modelS > 0 ? modelS : Smin;
        }
        S = clamp(S, Smin, Smax);
        const shape = useWeibull ? getWeibullShape(parts.area, settings) : 1;
        let interval = calcOptimalInterval(S, retentionTarget, shape);
        interval = applyCapI(interval, Imin, Imax);
        const dias = Math.max(1, Math.ceil(interval));
        const nextDate = new Date(today);
        nextDate.setDate(today.getDate() + dias);
        spacedSheet.getRange(idx + 2, proxIdx + 1).setValue(proximoDiaDeEstudo(nextDate, folgasDaExecucao()));
        if (estIdx >= 0) {
          spacedSheet.getRange(idx + 2, estIdx + 1).setValue(S);
        }
        row.hidden = false;
        row.hidden_since = '';
      });
    }

    const updatedSet = new Set();
    touchedSpaced.forEach(alvo => updatedSet.add(alvo));
    touchedModel.forEach(alvo => updatedSet.add(alvo));

    return { ok: true, updated: updatedSet.size, date: todayISO };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}



// ============================================================================
// API: LANÇAR BLOCO
// ============================================================================


function apiLogBlock(payload) {
  try {
    Logger.log('Iniciando apiLogBlock...');
    Logger.log('Payload recebido: ' + JSON.stringify(payload));
    
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const logSheet = ss.getSheetByName('LOG');
    
    if (!logSheet) {
      Logger.log('ERRO: Aba LOG não encontrada');
      return { ok: false, error: 'Aba LOG não encontrada' };
    }
    
    const areaBloco = String((payload && payload.area) || '').trim();
    const subareaBloco = String((payload && payload.subarea) || '').trim();
    if (!areaBloco || !subareaBloco) {
      return { ok: false, error: 'Área e subárea são obrigatórias.' };
    }

    // Converter data (dd/mm/yyyy)
    let dataObj = parseSheetDate(payload.data);
    if (!dataObj) {
      dataObj = agoraEstudo_();
    }
    dataObj.setHours(0, 0, 0, 0);
    
    const uid = Utilities.getUuid();
    
    // Dados da linha
    const rowData = [
      dataObj,
      areaBloco,
      subareaBloco,
      parseInt(payload.total) || 0,
      parseInt(payload.acertos) || 0,
      parseFloat(payload.tempoMedioSeg) || 0,
      parseInt(payload.difPercebida) || 3,
      payload.flags || '',
      payload.obs || '',
      uid
    ];
    
    Logger.log('Dados a gravar: ' + JSON.stringify(rowData));
    
    // Escrever diretamente com formatação de data
    writeSheetRow(SHEET_NAMES.LOG, rowData);

    Logger.log('Bloco salvo com sucesso! UID: ' + uid);
    
    return { ok: true, uid: uid };
    
  } catch (e) {
    Logger.log('ERRO em apiLogBlock: ' + errorToString(e));
    Logger.log('Stack: ' + e.stack);
    return { ok: false, error: errorToString(e) };
  }
}

// ============================================================================
// PROCESSAMENTO: ATUALIZAR STATS A PARTIR DO LOG
// ============================================================================

function apiProcessLogInternal() {
  let lock = null;
  try {
    lock = LockService.getScriptLock();
    lock.tryLock(30000);
    
    let espelhosRemovidos = 0;
    try { espelhosRemovidos = removerEspelhosDeRememoracao(); } catch (eEsp) { Logger.log('espelhos: ' + errorToString(eEsp)); }
    const logData = readSheetData(SHEET_NAMES.LOG);
    const settings = apiGetSettings();
    
    if (logData.length === 0) {
      return { ok: true, message: 'Nenhum dado no LOG para processar' };
    }
    
    // Agrupar por área::subárea
    const statsMap = {};
    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);
    
    let linhasSemAlvo = 0;
    logData.forEach(row => {
      const area = String(row.area || '').trim();
      const subarea = String(row.subarea || '').trim();
      // Linha sem área ou subárea não identifica tema nenhum. Antes ela virava
      // um alvo fantasma "Sem área::Sem subárea" (com os números de outro bloco).
      if (!area || !subarea) {
        linhasSemAlvo++;
        return;
      }
      const alvo = `${area}::${subarea}`;
      
      let dataBloco = parseSheetDate(row.data);
      if (!dataBloco) {
        dataBloco = agoraEstudo_();
      }
      const diasAtras = Math.floor((hoje - dataBloco) / (1000 * 60 * 60 * 24));
      
      if (!statsMap[alvo]) {
        statsMap[alvo] = {
          area: area,
          subarea: subarea,
          total_blocos: 0,
          questoes: 0,
          acertos: 0,
          questoes_28d: 0,
          acertos_28d: 0,
          questoes_7d: 0,
          acertos_7d: 0,
          tempos: [],
          flags_28d: 0,
          dificuldades: [],
          ultimaData: dataBloco
        };
      }
      
      const stat = statsMap[alvo];
      stat.total_blocos++;
      
      const total = parseInt(row.total) || 0;
      const acertos = parseInt(row.acertos) || 0;
      const tempo = parseFloat(row.tempoMedioSeg) || 0;
      const dif = parseInt(row.difPercebida) || 3;
      
      // Totais gerais
      stat.questoes += total;
      stat.acertos += acertos;
      
      // Últimos 28 dias
      if (diasAtras <= 28) {
        stat.questoes_28d += total;
        stat.acertos_28d += acertos;
        if (row.flags) stat.flags_28d++;
      }
      
      // Últimos 7 dias
      if (diasAtras <= 7) {
        stat.questoes_7d += total;
        stat.acertos_7d += acertos;
      }
      
      // Tempo e dificuldade
      if (tempo > 0) stat.tempos.push(tempo);
      stat.dificuldades.push(dif);
      
      // Data mais recente
      if (dataBloco && dataBloco > stat.ultimaData) {
        stat.ultimaData = dataBloco;
      }
    });
    
    // Atualizar aba STATS
    clearSheetData(SHEET_NAMES.STATS);
    
    Object.keys(statsMap).forEach(alvo => {
      const s = statsMap[alvo];
      
      const acerto_vida = s.questoes > 0 ? s.acertos / s.questoes : 0;
      const acerto_28d = s.questoes_28d > 0 ? s.acertos_28d / s.questoes_28d : acerto_vida;
      const acerto_7d = s.questoes_7d > 0 ? s.acertos_7d / s.questoes_7d : acerto_28d;
      
      const tempo_medio = s.tempos.length > 0 
        ? s.tempos.reduce((a, b) => a + b, 0) / s.tempos.length 
        : 60;
      
      const dif_media = s.dificuldades.length > 0
        ? s.dificuldades.reduce((a, b) => a + b, 0) / s.dificuldades.length
        : 3;
      
      const rowData = [
        s.area,
        s.subarea,
        s.total_blocos,
        s.questoes,
        s.acertos,
        acerto_vida,
        acerto_28d,
        acerto_7d,
        tempo_medio,
        s.flags_28d,
        dif_media,
        s.ultimaData
      ];
      
      writeSheetRow(SHEET_NAMES.STATS, rowData);
    });
    
    // Criar/atualizar alvos em SPACED
    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    
    Object.keys(statsMap).forEach(alvo => {
      const existeSpaced = spacedData.find(s => s.alvo === alvo);
      
      if (!existeSpaced) {
        // Criar novo alvo em SPACED
        const s = statsMap[alvo];
        const acerto_28d = s.questoes_28d > 0 ? s.acertos_28d / s.questoes_28d : 0.5;
        const dif_media = s.dificuldades.length > 0
          ? s.dificuldades.reduce((a, b) => a + b, 0) / s.dificuldades.length
          : 3;
        
        // Estabilidade inicial baseada na competência
        let S_inicial = settings.Smin;
        if (acerto_28d > 0.8) {
          S_inicial = settings.Smin * 2;
        } else if (acerto_28d > 0.6) {
          S_inicial = settings.Smin * 1.5;
        }
        S_inicial = Math.min(S_inicial, settings.Smax);
        
        // Primeira revisão: logo após estudar
        const proximaRevisaoBase = parseSheetDate(s.ultimaData) || agoraEstudo_();
        const proximaRevisao = new Date(proximaRevisaoBase.getTime());
        proximaRevisao.setDate(proximaRevisao.getDate() + Math.round(S_inicial * 0.3));
        proximaRevisao.setTime(proximoDiaDeEstudo(proximaRevisao, folgasDaExecucao()).getTime());
        
        const newSpacedRow = [
          alvo,
          s.ultimaData,
          S_inicial,
          dif_media,
          proximaRevisao,
          0, // lapses
          0, // prioridade
          false, // hidden
          '' // hidden_since
        ];
        
        writeSheetRow(SHEET_NAMES.SPACED, newSpacedRow);
        
        // Criar modelo inicial
        const modelData = readSheetData(SHEET_NAMES.MODEL);
        const existeModel = modelData.find(m => m.alvo === alvo);
        
        if (!existeModel) {
          const newModelRow = [
            alvo,
            Math.log(S_inicial), // theta0
            0, // theta1
            0, // theta2
            S_inicial, // S_atual
            hoje,
            0.2,
            0,
            1,
            false,
            ''
          ];
          writeSheetRow(SHEET_NAMES.MODEL, newModelRow);
        }
      }
    });
    
    // Remove alvos fantasmas criados por versões anteriores
    const fantasmasRemovidos = removerAlvosFantasmas();
    if (linhasSemAlvo || fantasmasRemovidos) {
      Logger.log('apiProcessLog: ' + linhasSemAlvo + ' linha(s) do LOG sem área/subárea ignorada(s); ' +
        fantasmasRemovidos + ' linha(s) de alvo fantasma removida(s).');
    }

    SpreadsheetApp.flush();

    return {
      ok: true,
      linhasSemAlvo,
      fantasmasRemovidos,
      espelhosRemovidos,
      alvosProcessados: Object.keys(statsMap).length,
      message: `${Object.keys(statsMap).length} alvos processados com sucesso`
    };
  } catch (e) {
    Logger.log('Erro em apiProcessLog: ' + errorToString(e));
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) {
      try {
        lock.releaseLock();
      } catch (err) {
        // ignore release errors
      }
    }
  }
}

function apiProcessLog() {
  return apiProcessLogInternal();
}

// A coluna 13 do REVISAO_LOG (tipo: questoes | rememoracao_ativa) existia sem
// cabeçalho em planilhas antigas, então readSheetData a lia com a chave ''.
// Garante o nome 'tipo' para replay/estatísticas enxergarem a rememoração.
function garantirColunaTipoRevisaoLog() {
  const sheet = getOrCreateSheet(SHEET_NAMES.REVISAO_LOG, HEADERS.REVISAO_LOG);
  const col = HEADERS.REVISAO_LOG.indexOf('tipo') + 1;
  const cel = sheet.getRange(1, col);
  if (String(cel.getValue() || '').trim() !== 'tipo') cel.setValue('tipo');
  return sheet;
}

// Alvo fantasma = nome gerado pelo antigo fallback de linha sem área/subárea.
function ehAlvoFantasma(alvo) {
  const partes = parseAlvoParts(String(alvo || ''));
  // Só o padrão exato do fallback antigo — nunca apaga um alvo real mal formatado.
  return partes.area === 'Sem área' || partes.subarea === 'Sem subárea';
}

// Apaga de SPACED, MODEL e REVER_HOJE as linhas de alvos fantasmas.
// Não toca em LOG/REVISAO_LOG (histórico): a linha sem área continua lá,
// só passa a ser ignorada. Retorna quantas linhas foram removidas.
function removerAlvosFantasmas() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let removidas = 0;
  [SHEET_NAMES.SPACED, SHEET_NAMES.MODEL, SHEET_NAMES.REVER_HOJE].forEach(nome => {
    const sheet = ss.getSheetByName(nome);
    if (!sheet || sheet.getLastRow() < 2) return;
    const cab = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h || '').trim());
    const col = cab.indexOf('alvo');
    if (col < 0) return;
    const valores = sheet.getRange(2, col + 1, sheet.getLastRow() - 1, 1).getValues();
    const apagar = [];
    valores.forEach((v, i) => {
      const alvo = String(v[0] || '').trim();
      if (alvo && ehAlvoFantasma(alvo)) apagar.push(i + 2);
    });
    apagar.sort((a, b) => b - a).forEach(n => { sheet.deleteRow(n); removidas++; });
  });
  return removidas;
}

// Rode no editor para ver de onde vieram linhas do LOG sem área/subárea.
// Linha COM uid foi gravada pelo app; SEM uid veio de fora (edição manual,
// formulário, outro script ou gatilho).
function diagnosticarLinhasSemArea() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.LOG);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const cab = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h || '').trim());
  const dados = sheet.getRange(2, 1, sheet.getLastRow() - 1, cab.length).getValues();
  const iA = cab.indexOf('area'), iS = cab.indexOf('subarea');
  const achadas = [];
  dados.forEach((linha, i) => {
    if (String(linha[iA] || '').trim() && String(linha[iS] || '').trim()) return;
    const obj = { linha: i + 2 };
    cab.forEach((h, j) => { if (h) obj[h] = linha[j]; });
    achadas.push(obj);
  });
  Logger.log(achadas.length + ' linha(s) do LOG sem área/subárea:');
  achadas.forEach(a => Logger.log(JSON.stringify(a)));
  return achadas;
}


// ============================================================================
// API: PROCESSAR TUDO (LOG → STATS → SPACED → FILA)
// ============================================================================

function apiProcessAll() {
  try {
    // Validar que as abas existem
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss.getSheetByName(SHEET_NAMES.LOG)) {
      return { ok: false, error: 'Aba LOG não encontrada' };
    }
    
    // 1. Processar LOG → STATS + SPACED
    Logger.log('Iniciando processamento...');
    const processResult = apiProcessLog();
    
    if (!processResult || !processResult.ok) {
      Logger.log('Erro no processamento: ' + JSON.stringify(processResult));
      return { ok: false, error: processResult ? processResult.error : 'Erro desconhecido' };
    }
    
    Logger.log('Processamento OK, gerando fila...');
    
    // 2. Gerar fila de revisões (com timeout protection)
    let reviewResult;
    try {
      reviewResult = apiMakeReviewToday();
    } catch (e) {
      Logger.log('Erro ao gerar fila: ' + errorToString(e));
      reviewResult = { ok: true, count: 0 }; // Continuar mesmo sem fila
    }
    
    return {
      ok: true,
      alvosProcessados: processResult.alvosProcessados || 0,
      revisoesHoje: reviewResult.count || 0,
      message: `✓ ${processResult.alvosProcessados || 0} alvos processados, ${reviewResult.count || 0} revisões hoje`
    };
  } catch (e) {
    Logger.log('Erro em apiProcessAll: ' + errorToString(e));
    return { ok: false, error: errorToString(e) };
  }
}
// ============================================================================
// API: ESTATÍSTICAS E GRÁFICOS
// ============================================================================


function apiGetStats() {
  try {
    const stats = readSheetData(SHEET_NAMES.STATS);
    return { ok: true, data: stats };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function apiDashboardTotals() {
  try {
    const stats = readSheetData(SHEET_NAMES.STATS);
    let totalQuestoes = 0;
    let totalAcertos = 0;

    stats.forEach(row => {
      if (!row) return;
      const questoes = Math.max(0, safeNumber(row.questoes));
      const acertos = Math.max(0, Math.min(safeNumber(row.acertos), questoes));
      totalQuestoes += questoes;
      totalAcertos += acertos;
    });

    // Fallback para LOG quando STATS estiver vazio/desatualizado.
    if (totalQuestoes <= 0 && totalAcertos <= 0) {
      const logData = readSheetData(SHEET_NAMES.LOG);
      logData.forEach(row => {
        if (!row) return;
        const questoes = Math.max(0, safeNumber(row.total));
        const acertos = Math.max(0, Math.min(safeNumber(row.acertos), questoes));
        totalQuestoes += questoes;
        totalAcertos += acertos;
      });
    }

    lerSimuladosLinhas_().forEach(l => {
      totalQuestoes += l.questoes;
      totalAcertos += l.acertos;
    });

    return {
      ok: true,
      totalQuestoes,
      totalAcertos
    };
  } catch (e) {
    return { ok: false, error: errorToString(e), totalQuestoes: 0, totalAcertos: 0 };
  }
}

function apiDashboardAreas() {
  try {
    const hierarchy = buildAreaHierarchy();
    return {
      ok: true,
      areas: hierarchy.areas,
      map: hierarchy.map
    };
  } catch (e) {
    return { ok: false, error: errorToString(e), areas: [], map: {} };
  }
}

/**
 * Junta STATS + SPACED (e MODEL) por alvo, pra alimentar a tabela analítica
 * de "Progresso por Conteúdo" do Dashboard: uma linha por subárea, com
 * desempenho, estabilidade atual e quando vence a próxima revisão.
 * Leitura só (não recalcula nada) — barata mesmo com o board crescendo,
 * já que SPACED/STATS/MODEL têm uma linha por alvo (hoje ~86), não por
 * revisão individual.
 */
/**
 * Recheca o tier de atenção de UM alvo (usado pelo frontend depois de uma
 * revisão, pra saber se o sinal amarelo/vermelho normalizou — popup de
 * "sinal normalizado").
 */
function apiGetAttentionTier(alvo) {
  try {
    const alvoLimpo = (alvo || '').toString().trim();
    if (!alvoLimpo) return { ok: false, error: 'Alvo obrigatório.' };
    const residualStats = computeResidualStats(readSheetData(SHEET_NAMES.REVISAO_LOG));
    const info = computeAttentionTier(alvoLimpo, residualStats);
    return { ok: true, alvo: alvoLimpo, tier: info.tier, z: info.z };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

/**
 * Compara o dia de hoje (total de questões e taxa de acerto) contra o
 * melhor dia anterior, pra disparar a celebração de "recorde pessoal" que o
 * frontend já sabe mostrar mas nunca tinha dados vindo do backend.
 */
function apiGetDailyRecords() {
  try {
    const revisaoLog = readSheetData(SHEET_NAMES.REVISAO_LOG);
    const porDia = {}; // 'yyyy-mm-dd' -> {total, acertos}

    revisaoLog.forEach(row => {
      if (!row || !row.data || ehRememoracaoRow(row)) return;
      const data = parseSheetDate(row.data);
      if (!data) return;
      const key = formatDateISO(data);
      const total = Math.max(0, parseFloat(row.total) || 0);
      const acertos = clamp(parseFloat(row.acertos) || 0, 0, total);
      if (!porDia[key]) porDia[key] = { total: 0, acertos: 0 };
      porDia[key].total += total;
      porDia[key].acertos += acertos;
    });

    lerSimuladosLinhas_().forEach(l => {
      if (!porDia[l.dateISO]) porDia[l.dateISO] = { total: 0, acertos: 0 };
      porDia[l.dateISO].total += l.questoes;
      porDia[l.dateISO].acertos += l.acertos;
    });

    const hojeKey = formatDateISO(agoraEstudo_());
    const hojeInfo = porDia[hojeKey] || { total: 0, acertos: 0 };
    const hojeAcc = hojeInfo.total > 0 ? hojeInfo.acertos / hojeInfo.total : 0;

    let melhorTotalAnterior = 0;
    let melhorAccAnterior = 0;
    Object.keys(porDia).forEach(key => {
      if (key === hojeKey) return;
      const info = porDia[key];
      if (info.total > melhorTotalAnterior) melhorTotalAnterior = info.total;
      // Só considera a taxa de acerto de dias com volume mínimo, senão um
      // dia de 1 questão certa (100%) vira "recorde" e polui o sinal.
      if (info.total >= 5) {
        const acc = info.acertos / info.total;
        if (acc > melhorAccAnterior) melhorAccAnterior = acc;
      }
    });

    return {
      ok: true,
      today: { total: hojeInfo.total, acc: hojeAcc },
      isNewRecordTotal: hojeInfo.total > melhorTotalAnterior,
      isNewRecordAcc: hojeInfo.total >= 5 && hojeAcc > melhorAccAnterior
    };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

// ============================================================================
// DIAGNÓSTICO: EVOLUÇÃO, DIAS, CARGA, ÁREAS E RETENÇÃO
// Complementa o "Gerar meu diagnóstico" (Ajustes). Só leitura.
//
// "Seu normal": o acerto de cada bloco é comparado com o acerto da pessoa
// NAQUELE tema (média do tema sem o próprio bloco, encolhida para o acerto
// geral com 20 questões de peso). Assim, um dia em que caíram temas difíceis
// não parece um dia ruim. A previsão do modelo (p_prev) não serve para isso:
// o backtest de 27/11/2026 mostrou que ela quase não separa temas.
//
// Cada bloco só vira frase quando a diferença passa do ruído (teste de duas
// proporções, z ≥ 1,96) e há volume mínimo. Sem isso, a seção não aparece.
// ============================================================================
function apiDiagnosticoEvolucao() {
  try {
    return { ok: true, dados: calcularDiagnosticoEvolucao_(readSheetData(SHEET_NAMES.LOG), readSheetData(SHEET_NAMES.REVISAO_LOG), agoraEstudo_()) };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function calcularDiagnosticoEvolucao_(logRows, revisaoRows, agora) {
  const DIA_MS = 86400000;
  const hoje = new Date(agora.getTime());
  hoje.setHours(0, 0, 0, 0);
  const diasAtras = d => Math.round((hoje.getTime() - d.getTime()) / DIA_MS);

  // ---- blocos do LOG (questões) --------------------------------------------
  const blocos = [];
  (logRows || []).forEach(row => {
    if (!row) return;
    const d = parseSheetDate(row.data);
    const total = Math.max(0, Math.round(safeNumber(row.total)));
    if (!d || total <= 0) return;
    d.setHours(0, 0, 0, 0);
    const area = String(row.area || '').trim();
    const subarea = String(row.subarea || '').trim();
    if (!area) return;
    blocos.push({
      d, iso: formatDateISO(d), atras: diasAtras(d), area,
      alvo: area + '::' + subarea,
      total, acertos: clamp(Math.round(safeNumber(row.acertos)), 0, total)
    });
  });

  let somaT = 0, somaA = 0;
  const porTema = {};
  blocos.forEach(b => {
    somaT += b.total; somaA += b.acertos;
    const t = porTema[b.alvo] || (porTema[b.alvo] = { t: 0, a: 0 });
    t.t += b.total; t.a += b.acertos;
  });
  const geral = somaT > 0 ? somaA / somaT : 0;
  const K = 20;
  blocos.forEach(b => {
    const t = porTema[b.alvo];
    b.esperado = (t.a - b.acertos + K * geral) / (t.t - b.total + K);
  });

  // Acumulador: questões, acertos e acertos "esperados" pelo seu normal.
  const novo = () => ({ q: 0, a: 0, e: 0 });
  const somar = (acc, b) => { acc.q += b.total; acc.a += b.acertos; acc.e += b.esperado * b.total; };
  const taxa = acc => acc.q > 0 ? acc.a / acc.q : null;
  const desvio = acc => acc.q > 0 ? (acc.a - acc.e) / acc.q : null;
  // z de duas proporções (aproximação; questões de um mesmo bloco não são
  // independentes, então o volume mínimo de cada seção é conservador).
  const zDif = (p1, n1, p2, n2) => {
    if (!(n1 > 0 && n2 > 0)) return 0;
    const p = (p1 * n1 + p2 * n2) / (n1 + n2);
    const se = Math.sqrt(Math.max(1e-9, p * (1 - p) * (1 / n1 + 1 / n2)));
    return (p1 - p2) / se;
  };
  const pp = x => x === null ? null : Math.round(x * 1000) / 10;

  // ---- 1. evolução semanal (12 semanas, começando na segunda) ---------------
  const inicioSemanaAtual = getIsoWeekStart(hoje);
  const semanas = [];
  for (let i = 11; i >= 0; i--) {
    const ini = new Date(inicioSemanaAtual.getTime());
    ini.setDate(ini.getDate() - 7 * i);
    semanas.push({ ini, iso: formatDateISO(ini), acc: novo() });
  }
  const primeiraSemana = semanas[0].ini.getTime();
  blocos.forEach(b => {
    if (b.d.getTime() < primeiraSemana) return;
    const idx = Math.floor((b.d.getTime() - primeiraSemana) / (7 * DIA_MS) + 1e-6);
    if (idx >= 0 && idx < semanas.length) somar(semanas[idx].acc, b);
  });
  const MIN_SEMANA = 20;
  const pontos = [];
  semanas.forEach((s, i) => { if (s.acc.q >= MIN_SEMANA) pontos.push({ x: i, y: taxa(s.acc), yd: desvio(s.acc), w: s.acc.q }); });
  // Inclinação por mínimos quadrados ponderados pelo volume.
  const inclinacao = campo => {
    if (pontos.length < 4) return null;
    let sw = 0, sx = 0, sy = 0;
    pontos.forEach(p => { sw += p.w; sx += p.w * p.x; sy += p.w * p[campo]; });
    const mx = sx / sw, my = sy / sw;
    let num = 0, den = 0;
    pontos.forEach(p => { num += p.w * (p.x - mx) * (p[campo] - my); den += p.w * (p.x - mx) * (p.x - mx); });
    return den > 0 ? num / den : null;
  };
  const metade = Math.floor(pontos.length / 2);
  let tendencia = null;
  if (pontos.length >= 4) {
    const ant = novo(), rec = novo();
    semanas.forEach((s, i) => {
      if (s.acc.q < MIN_SEMANA) return;
      const alvoAcc = pontos.findIndex(p => p.x === i) < metade ? ant : rec;
      alvoAcc.q += s.acc.q; alvoAcc.a += s.acc.a; alvoAcc.e += s.acc.e;
    });
    const sAcc = inclinacao('y'), sDes = inclinacao('yd');
    tendencia = {
      semanasComDados: pontos.length,
      ppPorMes: sAcc === null ? null : pp(sAcc * 4.345),
      ppPorMesNormal: sDes === null ? null : pp(sDes * 4.345),
      accAntes: pp(taxa(ant)), accDepois: pp(taxa(rec)),
      desvioAntes: pp(desvio(ant)), desvioDepois: pp(desvio(rec)),
      z: zDif(taxa(rec), rec.q, taxa(ant), ant.q),
      zNormal: zDif(geral + desvio(rec), rec.q, geral + desvio(ant), ant.q)
    };
  }

  // ---- 2. dias da semana e 3. carga do dia (últimas 12 semanas) ------------
  const JANELA = 84;
  const recentes = blocos.filter(b => b.atras >= 0 && b.atras < JANELA);
  const porData = {};
  recentes.forEach(b => {
    const dia = porData[b.iso] || (porData[b.iso] = { d: b.d, acc: novo() });
    somar(dia.acc, b);
  });
  const NOMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  // Conta só os dias desde o primeiro bloco: quem começou há 2 semanas não
  // "faltou" em 10 das 12 segundas.
  let primeiroAtras = 0;
  blocos.forEach(b => { if (b.atras > primeiroAtras) primeiroAtras = b.atras; });
  const ocorrencias = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < Math.min(JANELA, primeiroAtras + 1); i++) {
    const d = new Date(hoje.getTime());
    d.setDate(d.getDate() - i);
    ocorrencias[d.getDay()]++;
  }
  const semana = NOMES.map((nome, i) => ({ dia: i, nome, diasAtivos: 0, ocorrencias: ocorrencias[i], acc: novo() }));
  Object.keys(porData).forEach(k => {
    const info = porData[k];
    const s = semana[info.d.getDay()];
    s.diasAtivos++;
    s.acc.q += info.acc.q; s.acc.a += info.acc.a; s.acc.e += info.acc.e;
  });
  const totalJanela = novo();
  semana.forEach(s => { totalJanela.q += s.acc.q; totalJanela.a += s.acc.a; totalJanela.e += s.acc.e; });
  const MIN_DIA = 40, MIN_DIAS_ATIVOS = 3;
  const diasSemana = semana.map(s => {
    const resto = { q: totalJanela.q - s.acc.q, a: totalJanela.a - s.acc.a, e: totalJanela.e - s.acc.e };
    // Compara o desvio do dia com o desvio do resto da semana.
    const dDia = desvio(s.acc), dResto = desvio(resto);
    const volumeOk = s.acc.q >= MIN_DIA && s.diasAtivos >= MIN_DIAS_ATIVOS;
    const z = (volumeOk && resto.q >= MIN_DIA && dDia !== null && dResto !== null)
      ? zDif(geral + dDia, s.acc.q, geral + dResto, resto.q) : 0;
    return {
      dia: s.dia, nome: s.nome,
      diasAtivos: s.diasAtivos, ocorrencias: s.ocorrencias,
      questoes: s.acc.q,
      mediaPorDiaAtivo: s.diasAtivos > 0 ? Math.round(s.acc.q / s.diasAtivos) : 0,
      acerto: pp(taxa(s.acc)), desvio: pp(dDia), desvioVsResto: (dDia !== null && dResto !== null) ? pp(dDia - dResto) : null,
      z, volumeOk
    };
  });

  const diasComDados = Object.keys(porData).map(k => porData[k]).filter(x => x.acc.q > 0);
  let carga = null;
  if (diasComDados.length >= 12) {
    const ordenados = diasComDados.slice().sort((x, y) => x.acc.q - y.acc.q);
    const corte = ordenados[Math.floor(ordenados.length * 2 / 3)].acc.q; // terço mais pesado
    const leves = novo(), pesados = novo();
    let nLeves = 0, nPesados = 0;
    ordenados.forEach(x => {
      const alvoAcc = x.acc.q >= corte ? pesados : leves;
      if (x.acc.q >= corte) nPesados++; else nLeves++;
      alvoAcc.q += x.acc.q; alvoAcc.a += x.acc.a; alvoAcc.e += x.acc.e;
    });
    if (nLeves >= 4 && nPesados >= 4) {
      const dl = desvio(leves), dp = desvio(pesados);
      carga = {
        corte, diasLeves: nLeves, diasPesados: nPesados,
        questoesLeves: leves.q, questoesPesados: pesados.q,
        mediaLeves: Math.round(leves.q / nLeves), mediaPesados: Math.round(pesados.q / nPesados),
        desvioLeves: pp(dl), desvioPesados: pp(dp), diferenca: pp(dp - dl),
        z: zDif(geral + dp, pesados.q, geral + dl, leves.q)
      };
    }
  }

  // ---- 4. áreas: últimas 4 semanas x as 8 anteriores ------------------------
  const porArea = {};
  recentes.forEach(b => {
    const a = porArea[b.area] || (porArea[b.area] = { rec: novo(), ant: novo() });
    somar(b.atras < 28 ? a.rec : a.ant, b);
  });
  const MIN_AREA = 25;
  const areas = Object.keys(porArea).map(nome => {
    const a = porArea[nome];
    if (a.rec.q < MIN_AREA || a.ant.q < MIN_AREA) return null;
    const pr = taxa(a.rec), pa = taxa(a.ant);
    return {
      area: nome, accRecente: pp(pr), accAntes: pp(pa), qRecente: a.rec.q, qAntes: a.ant.q,
      delta: pp(pr - pa), z: zDif(pr, a.rec.q, pa, a.ant.q)
    };
  }).filter(Boolean).sort((x, y) => y.delta - x.delta);

  // ---- 5. retenção: acerto por tempo desde a última revisão -----------------
  const FAIXAS = [
    { rotulo: 'até 7 dias', min: 0, max: 7 },
    { rotulo: '8 a 21 dias', min: 8, max: 21 },
    { rotulo: '22 a 45 dias', min: 22, max: 45 },
    { rotulo: 'mais de 45 dias', min: 46, max: Infinity }
  ].map(f => Object.assign(f, { q: 0, a: 0, revisoes: 0 }));
  (revisaoRows || []).forEach(row => {
    if (!row || ehRememoracaoRow(row)) return;
    const d = parseSheetDate(row.data);
    if (!d || diasAtras(d) > 365) return;
    const t = safeNumber(row.tDias);
    const total = Math.max(0, Math.round(safeNumber(row.total)));
    if (!(t > 0) || total <= 0) return;
    const f = FAIXAS.find(x => t >= x.min && t <= x.max + 0.999);
    if (!f) return;
    f.q += total; f.a += clamp(Math.round(safeNumber(row.acertos)), 0, total); f.revisoes++;
  });
  const MIN_FAIXA = 60;
  const retencao = FAIXAS.map(f => ({
    rotulo: f.rotulo, revisoes: f.revisoes, questoes: f.q,
    acerto: f.q > 0 ? pp(f.a / f.q) : null, volumeOk: f.q >= MIN_FAIXA
  }));
  const comVolume = FAIXAS.filter(f => f.q >= MIN_FAIXA);
  let retencaoQueda = null;
  if (comVolume.length >= 2) {
    const primeira = comVolume[0], ultima = comVolume[comVolume.length - 1];
    retencaoQueda = {
      de: primeira.rotulo, ate: ultima.rotulo,
      diferenca: pp(ultima.a / ultima.q - primeira.a / primeira.q),
      z: zDif(ultima.a / ultima.q, ultima.q, primeira.a / primeira.q, primeira.q)
    };
  }

  return {
    acertoGeral: pp(geral),
    diasDeHistorico: blocos.length ? primeiroAtras + 1 : 0,
    semanas: semanas.map(s => ({ inicio: s.iso, questoes: s.acc.q, acerto: s.acc.q >= MIN_SEMANA ? pp(taxa(s.acc)) : null, desvio: s.acc.q >= MIN_SEMANA ? pp(desvio(s.acc)) : null })),
    tendencia,
    diasSemana,
    carga,
    areas,
    retencao,
    retencaoQueda
  };
}

// ============================================================================
// PRÉVIA DO DIA E REVISÃO RELÂMPAGO
// O frontend chamava apiGetTemasHoje e apiGetRevisaoRelampago desde sempre, mas
// elas não existiam em nenhum arquivo do projeto — daí o erro
// "google.script.run[...] is not a function" e os cards travados em
// "Carregando temas de hoje..." / "Carregando o que você estudou hoje...".
//
// apiGetTemasHoje é de LEITURA PURA de propósito: roda a cada abertura do app,
// então não pode recalcular nem gravar nada (quem faz isso é apiMakeReviewToday,
// acionada pelo botão "Gerar lista ponderada").
// ============================================================================

function apiGetTemasHoje() {
  try {
    const msPerDay = 24 * 60 * 60 * 1000;
    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);

    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const statsData = readSheetData(SHEET_NAMES.STATS);
    const revisaoLog = readSheetData(SHEET_NAMES.REVISAO_LOG);
    const reverHoje = readSheetData(SHEET_NAMES.REVER_HOJE);

    // Quantas revisões cada alvo já teve: zero = primeira revisão, que por
    // padrão entra como rememoração ativa (sem questões).
    const revisoesPorAlvo = {};
    revisaoLog.forEach(row => {
      if (!row || !row.alvo) return;
      revisoesPorAlvo[row.alvo] = (revisoesPorAlvo[row.alvo] || 0) + 1;
    });

    const feitoPorAlvo = {};
    reverHoje.forEach(row => {
      if (!row || !row.alvo) return;
      feitoPorAlvo[row.alvo] = asBoolean(row.feito);
    });

    const statsMap = {};
    statsData.forEach(row => {
      if (!row || !row.area) return;
      statsMap[`${row.area}::${row.subarea}`] = row;
    });

    const residualStats = computeResidualStats(revisaoLog);

    const items = [];
    spacedData.forEach(row => {
      if (!row || !row.alvo || asBoolean(row.hidden)) return;
      const prox = parseSheetDate(row.proximaRevisao);
      if (!prox) return;
      prox.setHours(0, 0, 0, 0);
      if (prox.getTime() > hoje.getTime()) return; // ainda não venceu

      const alvo = row.alvo;
      const parts = parseAlvoParts(alvo);
      const atrasoDias = Math.max(0, Math.round((hoje - prox) / msPerDay));
      const nRevisoes = revisoesPorAlvo[alvo] || 0;
      const isPrimeiraRevisao = nRevisoes === 0;
      const attentionInfo = computeAttentionTier(alvo, residualStats);
      const statsRow = statsMap[alvo];

      items.push({
        alvo,
        area: parts.area || '',
        subarea: parts.subarea || '',
        proximaRevisao: formatDateISO(prox),
        atrasoDias,
        overdue: atrasoDias,
        estabilidade: safeNumber(row.estabilidade) || null,
        prioridade: safeNumber(row.prioridade) || 0,
        lapses: Math.max(0, safeNumber(row.lapses) || 0),
        questoes: statsRow ? Math.max(0, safeNumber(statsRow.questoes) || 0) : 0,
        isPrimeiraRevisao,
        tipo: isPrimeiraRevisao ? 'rememoracao_ativa' : 'questoes',
        attentionTier: attentionInfo.tier,
        attentionZ: attentionInfo.z,
        __done: feitoPorAlvo[alvo] === true
      });
    });

    // Mais atrasado e mais prioritário primeiro — mesma ordem que a fila usa.
    items.sort((a, b) => (b.atrasoDias - a.atrasoDias) || (b.prioridade - a.prioridade));

    return { ok: true, items, count: items.length, data: formatDateISO(hoje) };
  } catch (e) {
    return { ok: false, error: errorToString(e), items: [] };
  }
}

function apiGetRevisaoRelampago(payload) {
  try {
    const offsetDias = Math.max(0, Math.min(30, parseFloat(payload && payload.offsetDias) || 0));
    const alvoData = agoraEstudo_();
    alvoData.setHours(0, 0, 0, 0);
    alvoData.setDate(alvoData.getDate() - offsetDias);
    const chaveDia = formatDateISO(alvoData);

    const logData = readSheetData(SHEET_NAMES.LOG);
    const revisaoLog = readSheetData(SHEET_NAMES.REVISAO_LOG);

    // Agrupado por alvo: o mesmo tema pode ter tido bloco novo E revisão no
    // mesmo dia — nesse caso o tipo vira 'ambos'.
    const porAlvo = {};
    // O texto digitado pode estar em `obs` (bloco novo, rememoração) ou em
    // `flags` (campo "Pegadinhas / observações" do modal de revisão).
    const registrar = (alvo, area, subarea, tipo, textos, total, acertos) => {
      if (!alvo) return;
      if (!porAlvo[alvo]) {
        porAlvo[alvo] = { alvo, area, subarea, tipo, obs: [], total: 0, acertos: 0 };
      }
      const item = porAlvo[alvo];
      if (item.tipo !== tipo) item.tipo = 'ambos';
      (textos || []).forEach(t => {
        const texto = t === null || t === undefined ? '' : String(t).trim();
        if (texto && item.obs.indexOf(texto) === -1) item.obs.push(texto);
      });
      item.total += Math.max(0, parseFloat(total) || 0);
      item.acertos += Math.max(0, parseFloat(acertos) || 0);
    };

    // Cada revisão também grava uma linha espelho no LOG. Para ela não virar
    // um "bloco novo" fantasma (e o item aparecer como 'ambos'), casa as
    // linhas do LOG com as revisões do dia por alvo + total + acertos.
    const chaveEspelho = (alvo, total, acertos) =>
      `${alvo}|${Math.round(parseFloat(total) || 0)}|${Math.round(parseFloat(acertos) || 0)}`;
    const espelhos = {};

    revisaoLog.forEach(row => {
      if (!row || !row.alvo) return;
      const data = parseSheetDate(row.data);
      if (!data || formatDateISO(data) !== chaveDia) return;
      const parts = parseAlvoParts(row.alvo);
      const remem = ehRememoracaoRow(row);
      registrar(row.alvo, parts.area || '', parts.subarea || '', 'revisao', [row.obs, row.flags], remem ? 0 : row.total, remem ? 0 : row.acertos);
      const k = chaveEspelho(row.alvo, row.total, row.acertos);
      espelhos[k] = (espelhos[k] || 0) + 1;
    });

    logData.forEach(row => {
      if (!row || !row.area) return;
      const data = parseSheetDate(row.data);
      if (!data || formatDateISO(data) !== chaveDia) return;
      const alvo = `${row.area}::${row.subarea}`;
      const k = chaveEspelho(alvo, row.total, row.acertos);
      if (espelhos[k] > 0) { espelhos[k]--; return; }
      registrar(alvo, String(row.area || ''), String(row.subarea || ''), 'bloco', [row.obs, row.flags], row.total, row.acertos);
    });

    // Frases da noite: tema estudado no dia ganha as frases; tema que só tem
    // frase (ex.: algo relido sem fazer questões) também aparece.
    const frases = lerFrasesDoDia(chaveDia);
    Object.keys(frases).forEach(alvo => {
      if (!porAlvo[alvo]) {
        const pt = parseAlvoParts(alvo);
        porAlvo[alvo] = { alvo, area: pt.area || '', subarea: pt.subarea || '', tipo: 'frase', obs: [], total: 0, acertos: 0 };
      }
    });

    const items = Object.keys(porAlvo).map(alvo => {
      const item = porAlvo[alvo];
      const frasesTema = frases[alvo] || '';
      return {
        alvo: item.alvo,
        area: item.area,
        subarea: item.subarea,
        tipo: item.tipo,
        frases: frasesTema,
        anotacoes: item.obs.join('\n'),
        obs: (frasesTema ? [frasesTema] : []).concat(item.obs).join('\n'),
        total: item.total,
        acertos: item.acertos,
        acerto: item.total > 0 ? item.acertos / item.total : null
      };
    }).sort((a, b) => (b.total - a.total) || a.alvo.localeCompare(b.alvo, 'pt-BR'));

    return { ok: true, items, data: chaveDia, offsetDias };
  } catch (e) {
    return { ok: false, error: errorToString(e), items: [] };
  }
}

// ============================================================================
// FRASES DA NOITE — o que reler antes de dormir, lançado depois das questões
// Uma linha por (dia, tema) na aba FRASES. O relâmpago junta essas frases com
// as anotações feitas ao lançar blocos/revisões.
// ============================================================================
function lerFrasesDoDia(chaveDia) {
  const out = {};
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.FRASES);
  if (!sheet || sheet.getLastRow() < 2) return out;
  readSheetData(SHEET_NAMES.FRASES).forEach(row => {
    if (!row || !row.alvo) return;
    const d = parseSheetDate(row.data);
    if (!d || formatDateISO(d) !== chaveDia) return;
    const texto = String(row.texto || '').trim();
    if (texto) out[String(row.alvo).trim()] = texto;
  });
  return out;
}

/**
 * payload: { data: 'AAAA-MM-DD', itens: [{ alvo: 'PED::ivas', texto: 'frase 1\nfrase 2' }, ...] }
 * Texto vazio apaga as frases daquele tema naquele dia.
 */
function apiSalvarFrasesDia(payload) {
  let lock = null;
  try {
    const p = payload || {};
    const dataRef = parseSheetDate(p.data) || agoraEstudo_();
    dataRef.setHours(0, 0, 0, 0);
    const chave = formatDateISO(dataRef);
    const itens = (Array.isArray(p.itens) ? p.itens : [])
      .map(it => ({
        alvo: String((it && it.alvo) || '').trim(),
        texto: String((it && it.texto) || '').replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean).join('\n').slice(0, 4000)
      }))
      .filter(it => {
        const pt = parseAlvoParts(it.alvo);
        return pt.area && pt.subarea;
      });
    if (!itens.length) return { ok: false, error: 'Nenhum tema válido para salvar.' };

    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    const sheet = getOrCreateSheet(SHEET_NAMES.FRASES, HEADERS.FRASES);

    // linhas existentes deste dia
    const existentes = {};
    if (sheet.getLastRow() >= 2) {
      const valores = sheet.getRange(2, 1, sheet.getLastRow() - 1, HEADERS.FRASES.length).getValues();
      valores.forEach((linha, i) => {
        const d = parseSheetDate(linha[0]);
        if (d && formatDateISO(d) === chave) existentes[String(linha[1] || '').trim()] = i + 2;
      });
    }

    const agora = new Date();
    const apagar = [];
    let salvos = 0;
    itens.forEach(it => {
      const linha = existentes[it.alvo];
      if (!it.texto) {
        if (linha) apagar.push(linha);
        return;
      }
      if (linha) {
        sheet.getRange(linha, 3, 1, 2).setValues([[it.texto, agora]]);
      } else {
        writeSheetRow(SHEET_NAMES.FRASES, [dataRef, it.alvo, it.texto, agora]);
      }
      salvos++;
    });
    apagar.sort((a, b) => b - a).forEach(n => sheet.deleteRow(n));
    SpreadsheetApp.flush();
    return { ok: true, data: chave, salvos, apagados: apagar.length };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) lock.releaseLock();
  }
}

// ============================================================================
// DIA DE ESTUDO — vira às 4h, como no Anki. Tudo o que é lançado até 03:59
// conta para o dia anterior (hero, recorde, consistência, data da revisão,
// fila do dia). Timestamps de "criado/atualizado em" seguem o relógio real.
// ============================================================================
function DIA_VIRA_HORA() { return 4; }
function agoraEstudo_() {
  return new Date(Date.now() - DIA_VIRA_HORA() * 3600 * 1000);
}

// ============================================================================
// SIMULADOS
// Lançados por grande área (questões + acertos). Ficam na aba SIMULADOS e NÃO
// passam pelo LOG: não criam alvo, não mexem em SPACED/MODEL/STATS. Entram só
// nas contagens de questões (dashboard, questões do dia, totais de vida).
// ============================================================================
function lerSimuladosLinhas_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.SIMULADOS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const out = [];
  readSheetData(SHEET_NAMES.SIMULADOS).forEach(row => {
    if (!row || !row.id) return;
    const data = parseSheetDate(row.data);
    const area = String(row.area || '').trim();
    const questoes = Math.max(0, Math.round(safeNumber(row.questoes) || 0));
    if (!data || !area || questoes <= 0) return;
    out.push({
      id: String(row.id),
      data,
      dateISO: formatDateISO(data),
      nome: String(row.nome || '').trim(),
      banca: String(row.banca || '').trim(),
      area,
      questoes,
      acertos: clamp(Math.round(safeNumber(row.acertos) || 0), 0, questoes),
      tempoMin: Math.max(0, safeNumber(row.tempoMin) || 0),
      obs: String(row.obs || '').trim()
    });
  });
  return out;
}

// Intervalo de Wilson (95%) — mostra quanto o acerto de um simulado ainda pode
// variar só por sorte, dado o número de questões.
function wilsonIntervalo_(acertos, total) {
  if (!(total > 0)) return null;
  const z = 1.96, p = acertos / total, z2 = z * z;
  const den = 1 + z2 / total;
  const centro = (p + z2 / (2 * total)) / den;
  const meia = (z * Math.sqrt(p * (1 - p) / total + z2 / (4 * total * total))) / den;
  return { min: Math.max(0, centro - meia), max: Math.min(1, centro + meia) };
}

/**
 * payload: { id?, data: 'dd/mm/aaaa' | 'AAAA-MM-DD', nome, banca, tempoMin, obs,
 *            areas: [{ area, questoes, acertos }] }
 * Com id, substitui o simulado existente (edição).
 */
function apiSalvarSimulado(payload) {
  let lock = null;
  try {
    const p = payload || {};
    const data = parseSheetDate(p.data);
    if (!data) return { ok: false, error: 'Data inválida.' };
    const vistos = {};
    const areas = [];
    (Array.isArray(p.areas) ? p.areas : []).forEach(a => {
      const area = String((a && a.area) || '').replace(/::/g, ' ').trim().slice(0, 60);
      const questoes = Math.round(safeNumber(a && a.questoes) || 0);
      const acertos = Math.round(safeNumber(a && a.acertos) || 0);
      if (!area || questoes <= 0) return;
      if (acertos < 0 || acertos > questoes) throw new Error(`${area}: acertos (${acertos}) fora de 0–${questoes}.`);
      const chave = area.toLowerCase();
      if (vistos[chave]) throw new Error(`Área repetida: ${area}.`);
      vistos[chave] = true;
      areas.push({ area, questoes, acertos });
    });
    if (!areas.length) return { ok: false, error: 'Informe questões em pelo menos uma área.' };

    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    const sheet = getOrCreateSheet(SHEET_NAMES.SIMULADOS, HEADERS.SIMULADOS);

    const idAntigo = String(p.id || '').trim();
    let removidas = 0;
    if (idAntigo && sheet.getLastRow() >= 2) {
      const ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
      const linhas = [];
      ids.forEach((v, i) => { if (String(v[0]) === idAntigo) linhas.push(i + 2); });
      linhas.sort((a, b) => b - a).forEach(n => sheet.deleteRow(n));
      removidas = linhas.length;
    }

    const id = idAntigo || ('sim_' + Utilities.getUuid().slice(0, 8));
    const nome = String(p.nome || '').trim().slice(0, 80);
    const banca = String(p.banca || '').trim().slice(0, 40);
    const tempoMin = Math.max(0, safeNumber(p.tempoMin) || 0);
    const obs = String(p.obs || '').trim().slice(0, 2000);
    const agora = new Date();
    const dataRef = new Date(data.getTime());
    dataRef.setHours(0, 0, 0, 0);
    const linhasNovas = areas.map(a => [id, dataRef, nome, banca, a.area, a.questoes, a.acertos, tempoMin, obs, agora]);
    const inicio = sheet.getLastRow() + 1;
    sheet.getRange(inicio, 1, linhasNovas.length, HEADERS.SIMULADOS.length).setValues(linhasNovas);
    sheet.getRange(inicio, 2, linhasNovas.length, 1).setNumberFormat('dd/mm/yyyy');
    SpreadsheetApp.flush();

    const total = areas.reduce((s, a) => s + a.questoes, 0);
    const acertos = areas.reduce((s, a) => s + a.acertos, 0);
    return { ok: true, id, editado: removidas > 0, total, acertos, acc: acertos / total };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) lock.releaseLock();
  }
}

function apiExcluirSimulado(payload) {
  let lock = null;
  try {
    const id = String((payload && payload.id) || '').trim();
    if (!id) return { ok: false, error: 'Simulado sem id.' };
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.SIMULADOS);
    if (!sheet || sheet.getLastRow() < 2) return { ok: false, error: 'Simulado não encontrado.' };
    const ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    const linhas = [];
    ids.forEach((v, i) => { if (String(v[0]) === id) linhas.push(i + 2); });
    if (!linhas.length) return { ok: false, error: 'Simulado não encontrado.' };
    linhas.sort((a, b) => b - a).forEach(n => sheet.deleteRow(n));
    SpreadsheetApp.flush();
    return { ok: true, removidas: linhas.length };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) lock.releaseLock();
  }
}

/**
 * Painel de simulados do dashboard: lista, resumo, evolução e comparação por
 * área entre o acerto nos simulados e o acerto nas questões do dia a dia.
 */
function apiGetSimulados() {
  try {
    const linhas = lerSimuladosLinhas_();
    const porId = {};
    linhas.forEach(l => {
      const s = porId[l.id] || (porId[l.id] = {
        id: l.id, data: l.dateISO, ts: l.data.getTime(), nome: l.nome, banca: l.banca,
        tempoMin: l.tempoMin, obs: l.obs, total: 0, acertos: 0, areas: []
      });
      s.total += l.questoes;
      s.acertos += l.acertos;
      s.areas.push({ area: l.area, questoes: l.questoes, acertos: l.acertos, acc: l.acertos / l.questoes });
    });
    const simulados = Object.keys(porId).map(k => porId[k]).sort((a, b) => a.ts - b.ts);
    simulados.forEach((s, i) => {
      s.acc = s.total > 0 ? s.acertos / s.total : null;
      s.ic = wilsonIntervalo_(s.acertos, s.total);
      s.ordem = i + 1;
      s.areas.sort((a, b) => b.questoes - a.questoes);
    });

    // acerto nas questões do dia a dia por área (STATS, sem temas congelados)
    const spacedMap = {};
    readSheetData(SHEET_NAMES.SPACED).forEach(r => { if (r && r.alvo) spacedMap[r.alvo] = r; });
    const blocosArea = {};
    readSheetData(SHEET_NAMES.STATS).forEach(r => {
      if (!r || !r.area) return;
      const sp = spacedMap[`${r.area}::${r.subarea}`];
      if (sp && asBoolean(sp.hidden)) return;
      const b = blocosArea[String(r.area)] || (blocosArea[String(r.area)] = { q: 0, a: 0 });
      b.q += Math.max(0, safeNumber(r.questoes) || 0);
      b.a += Math.max(0, safeNumber(r.acertos) || 0);
    });

    const areaAgg = {};
    simulados.forEach(s => s.areas.forEach(a => {
      const g = areaAgg[a.area] || (areaAgg[a.area] = { area: a.area, questoes: 0, acertos: 0, serie: [] });
      g.questoes += a.questoes;
      g.acertos += a.acertos;
      g.serie.push({ id: s.id, data: s.data, acc: a.acc, questoes: a.questoes });
    }));
    const porArea = Object.keys(areaAgg).map(k => {
      const g = areaAgg[k];
      const b = blocosArea[g.area];
      const accSim = g.questoes > 0 ? g.acertos / g.questoes : null;
      const accBlocos = b && b.q > 0 ? b.a / b.q : null;
      return {
        area: g.area,
        questoes: g.questoes,
        acertos: g.acertos,
        acc: accSim,
        ic: wilsonIntervalo_(g.acertos, g.questoes),
        accBlocos,
        questoesBlocos: b ? b.q : 0,
        diferenca: (accSim !== null && accBlocos !== null) ? accSim - accBlocos : null,
        ultimo: g.serie.length ? g.serie[g.serie.length - 1] : null,
        serie: g.serie
      };
    }).sort((a, b) => b.questoes - a.questoes);

    const totalQ = simulados.reduce((s, x) => s + x.total, 0);
    const totalA = simulados.reduce((s, x) => s + x.acertos, 0);
    const ultimos3 = simulados.slice(-3);
    const q3 = ultimos3.reduce((s, x) => s + x.total, 0);
    const a3 = ultimos3.reduce((s, x) => s + x.acertos, 0);
    // tendência: inclinação (pp por simulado) da regressão acc ~ ordem, ponderada por questões
    let tendenciaPP = null;
    if (simulados.length >= 3) {
      let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      simulados.forEach(s => {
        const w = s.total, x = s.ordem, y = s.acc;
        sw += w; sx += w * x; sy += w * y; sxx += w * x * x; sxy += w * x * y;
      });
      const den = sw * sxx - sx * sx;
      if (Math.abs(den) > 1e-9) tendenciaPP = ((sw * sxy - sx * sy) / den) * 100;
    }
    const melhor = simulados.reduce((m, s) => (!m || s.acc > m.acc) ? s : m, null);

    return {
      ok: true,
      resumo: {
        n: simulados.length,
        questoes: totalQ,
        acertos: totalA,
        acc: totalQ > 0 ? totalA / totalQ : null,
        accUltimos3: q3 > 0 ? a3 / q3 : null,
        ultimo: simulados.length ? simulados[simulados.length - 1] : null,
        melhor: melhor ? { id: melhor.id, nome: melhor.nome, data: melhor.data, acc: melhor.acc } : null,
        tendenciaPP
      },
      simulados: simulados.slice().reverse(),
      porArea
    };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

// ============================================================================
// CORES DAS ÁREAS — escolhidas pelo usuário (DocumentProperties, vale em
// qualquer aparelho). Chave = nome da área normalizado (sem acento, maiúsculo,
// só letras e números), igual ao areaChave() do frontend.
// ============================================================================
function chaveCorArea_(area) {
  return String(area || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function lerCoresAreas_() {
  try {
    const raw = PropertiesService.getDocumentProperties().getProperty('AREA_CORES');
    const obj = raw ? JSON.parse(raw) : {};
    return (obj && typeof obj === 'object') ? obj : {};
  } catch (e) {
    return {};
  }
}

function apiGetAreaCores() {
  try {
    return { ok: true, cores: lerCoresAreas_() };
  } catch (e) {
    return { ok: false, error: errorToString(e), cores: {} };
  }
}

/**
 * payload: { area, cor: '#rrggbb' } — cor vazia volta para a cor padrão.
 * Ou { cores: { CHAVE: '#rrggbb' | '' , ... } } para várias de uma vez.
 */
function apiSetAreaCor(payload) {
  let lock = null;
  try {
    const p = payload || {};
    const mudancas = {};
    if (p.cores && typeof p.cores === 'object') {
      Object.keys(p.cores).forEach(k => { mudancas[chaveCorArea_(k)] = p.cores[k]; });
    } else {
      mudancas[chaveCorArea_(p.area)] = p.cor;
    }
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    const cores = lerCoresAreas_();
    Object.keys(mudancas).forEach(k => {
      if (!k) return;
      const cor = String(mudancas[k] || '').trim().toLowerCase();
      if (!cor) { delete cores[k]; return; }
      if (!/^#[0-9a-f]{6}$/.test(cor)) throw new Error(`Cor inválida: ${cor}`);
      cores[k] = cor;
    });
    PropertiesService.getDocumentProperties().setProperty('AREA_CORES', JSON.stringify(cores));
    return { ok: true, cores };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) lock.releaseLock();
  }
}

// Áreas ativas = áreas com pelo menos um tema NÃO congelado no SPACED.
// Alimenta a sugestão de área do "Lançar bloco novo" (antes vinha só da fila
// do dia ou do STATS histórico, que inclui áreas congeladas/abandonadas).
function apiGetAreasAtivas() {
  try {
    const spaced = readSheetData(SHEET_NAMES.SPACED);
    const contagem = {};
    spaced.forEach(row => {
      if (!row || !row.alvo || asBoolean(row.hidden)) return;
      const area = String(parseAlvoParts(row.alvo).area || '').trim();
      if (!area) return;
      contagem[area] = (contagem[area] || 0) + 1;
    });
    const areas = Object.keys(contagem)
      .sort((x, y) => (contagem[y] - contagem[x]) || x.localeCompare(y, 'pt-BR'))
      .map(area => ({ area, temas: contagem[area] }));
    return { ok: true, areas };
  } catch (e) {
    return { ok: false, error: errorToString(e), areas: [] };
  }
}

// ============================================================================
// REMEMORAÇÃO ATIVA NÃO É QUESTÃO
// A rememoração grava um placar sintético (10 "questões" com 9/6/2 acertos) só
// para alimentar o modelo. Ela não pode entrar em contagens de questões, acerto
// do dia, STATS nem calibração.
// ============================================================================
function ehRememoracaoRow(row) {
  if (!row) return false;
  // planilhas antigas: a coluna 'tipo' existia sem cabeçalho (chave '')
  const tipo = String(row.tipo || row[''] || '').trim();
  if (tipo === 'rememoracao_ativa') return true;
  if (tipo) return false;
  // linhas de antes da coluna 'tipo': padrão sintético da rememoração
  const t = safeNumber(row.total), a = safeNumber(row.acertos), seg = safeNumber(row.tempoSeg);
  return t === 10 && seg === 300 && (a === 9 || a === 6 || a === 2);
}

/**
 * Versões anteriores espelhavam cada rememoração no LOG como se fossem 10
 * questões. Remove essas linhas (casando alvo + dia + total + acertos com as
 * rememorações do REVISAO_LOG). Idempotente: depois da primeira limpeza não
 * acha mais nada, porque o registro novo não espelha rememoração.
 */
function removerEspelhosDeRememoracao() {
  const revisoes = readSheetData(SHEET_NAMES.REVISAO_LOG);
  const alvoChave = {};
  revisoes.forEach(row => {
    if (!row || !row.alvo || !ehRememoracaoRow(row)) return;
    const d = parseSheetDate(row.data);
    if (!d) return;
    const k = `${String(row.alvo).trim()}|${formatDateISO(d)}|${safeNumber(row.total)}|${safeNumber(row.acertos)}`;
    alvoChave[k] = (alvoChave[k] || 0) + 1;
  });
  if (!Object.keys(alvoChave).length) return 0;

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.LOG);
  if (!sheet || sheet.getLastRow() < 2) return 0;
  const logData = readSheetData(SHEET_NAMES.LOG);
  const apagar = [];
  logData.forEach((row, i) => {
    if (!row || !row.area || !row.subarea) return;
    const d = parseSheetDate(row.data);
    if (!d) return;
    const k = `${String(row.area).trim()}::${String(row.subarea).trim()}|${formatDateISO(d)}|${safeNumber(row.total)}|${safeNumber(row.acertos)}`;
    if (alvoChave[k] > 0) {
      alvoChave[k]--;
      apagar.push(i + 2);
    }
  });
  apagar.sort((x, y) => y - x).forEach(linha => sheet.deleteRow(linha));
  if (apagar.length) Logger.log('removerEspelhosDeRememoracao: ' + apagar.length + ' linha(s) removida(s) do LOG');
  return apagar.length;
}

// ============================================================================
// ESTRUTURA DE ÁREAS E SUBÁREAS — listar, renomear, mover e juntar
// ============================================================================
function apiListarEstruturaAlvos() {
  try {
    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const modelData = readSheetData(SHEET_NAMES.MODEL);
    const statsData = readSheetData(SHEET_NAMES.STATS);
    const modelMap = {};
    modelData.forEach(row => { if (row && row.alvo) modelMap[row.alvo] = row; });
    const statsMap = {};
    statsData.forEach(row => {
      if (row && row.area && row.subarea) statsMap[`${row.area}::${row.subarea}`] = row;
    });

    const alvos = {};
    const registrar = (alvo, row) => {
      const partes = parseAlvoParts(alvo);
      if (!partes.area || !partes.subarea) return;
      if (!alvos[alvo]) {
        const st = statsMap[alvo] || {};
        const info = resolveHiddenState(row || null, modelMap[alvo] || null);
        const ult = parseSheetDate(st.ultimaData);
        alvos[alvo] = {
          alvo,
          area: partes.area,
          subarea: partes.subarea,
          hidden: !!info.hidden,
          questoes: Math.max(0, safeNumber(st.questoes) || 0),
          acerto: isFinite(safeNumber(st.acerto_vida)) && st.acerto_vida !== '' ? safeNumber(st.acerto_vida) : null,
          ultimaData: ult ? formatDateISO(ult) : null
        };
      }
    };
    spacedData.forEach(row => { if (row && row.alvo) registrar(String(row.alvo).trim(), row); });
    statsData.forEach(row => {
      if (row && row.area && row.subarea) registrar(`${row.area}::${row.subarea}`, null);
    });

    const porArea = {};
    Object.keys(alvos).forEach(alvo => {
      const item = alvos[alvo];
      (porArea[item.area] = porArea[item.area] || []).push(item);
    });
    const areas = Object.keys(porArea).sort((a, b) => a.localeCompare(b, 'pt-BR')).map(area => ({
      area,
      ativos: porArea[area].filter(x => !x.hidden).length,
      alvos: porArea[area].sort((x, y) => x.subarea.localeCompare(y.subarea, 'pt-BR'))
    }));
    return { ok: true, areas };
  } catch (e) {
    return { ok: false, error: errorToString(e), areas: [] };
  }
}

function limparNomeEstrutura(texto) {
  return String(texto || '').replace(/::/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

/**
 * payload:
 *   { modo: 'subarea', alvo: 'PED::x', novaArea: 'CM', novaSubarea: 'y' }  → renomeia/move UM tema
 *   { modo: 'area', area: 'PED', novaArea: 'PEDIATRIA' }                      → renomeia a grande área inteira
 * Se o nome de destino já existir, os dois temas são JUNTADOS: histórico
 * (LOG + REVISAO_LOG) vira um só, a linha de agendamento/modelo do destino é
 * mantida e o modelo é recalculado a partir do histórico combinado.
 */
function apiEditarAlvo(payload) {
  let lock = null;
  try {
    const p = payload || {};
    const modo = p.modo === 'area' ? 'area' : 'subarea';
    const mapa = {};   // alvoAntigo -> alvoNovo

    // todos os alvos conhecidos (para achar os da área e detectar junções)
    const conhecidos = {};
    readSheetData(SHEET_NAMES.SPACED).forEach(r => { if (r && r.alvo) conhecidos[String(r.alvo).trim()] = true; });
    readSheetData(SHEET_NAMES.LOG).forEach(r => { if (r && r.area && r.subarea) conhecidos[`${String(r.area).trim()}::${String(r.subarea).trim()}`] = true; });
    readSheetData(SHEET_NAMES.REVISAO_LOG).forEach(r => { if (r && r.alvo) conhecidos[String(r.alvo).trim()] = true; });

    if (modo === 'area') {
      const de = limparNomeEstrutura(p.area);
      const para = limparNomeEstrutura(p.novaArea);
      if (!de || !para) return { ok: false, error: 'Informe a área atual e o novo nome.' };
      if (de === para) return { ok: false, error: 'O nome novo é igual ao atual.' };
      Object.keys(conhecidos).forEach(alvo => {
        const pt = parseAlvoParts(alvo);
        if (pt.area === de && pt.subarea) mapa[alvo] = `${para}::${pt.subarea}`;
      });
    } else {
      const de = String(p.alvo || '').trim();
      const pt = parseAlvoParts(de);
      const novaArea = limparNomeEstrutura(p.novaArea || pt.area);
      const novaSub = limparNomeEstrutura(p.novaSubarea || pt.subarea);
      if (!pt.area || !pt.subarea) return { ok: false, error: 'Tema inválido.' };
      if (!novaArea || !novaSub) return { ok: false, error: 'Área e subárea não podem ficar vazias.' };
      const para = `${novaArea}::${novaSub}`;
      if (para === de) return { ok: false, error: 'Nada mudou.' };
      mapa[de] = para;
    }

    const origens = Object.keys(mapa);
    if (!origens.length) return { ok: false, error: 'Nenhum tema encontrado para alterar.' };
    // destino que já existe e não está saindo de lá = junção
    const juncoes = origens.filter(de => conhecidos[mapa[de]] && !mapa[mapa[de]]);
    if (juncoes.length && !(p.confirmarJuncao === true || p.confirmarJuncao === 'true')) {
      return {
        ok: false,
        precisaConfirmar: true,
        juncoes: juncoes.map(de => ({ de, para: mapa[de] })),
        error: 'Já existe um tema com esse nome. Confirme para juntar os dois.'
      };
    }

    lock = LockService.getScriptLock();
    lock.waitLock(30000);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const novoDe = alvo => mapa[alvo] || alvo;

    // --- abas com coluna 'alvo' (SPACED/MODEL/REVER_HOJE: em junção, a linha da origem sai) ---
    const reescreverAlvo = (nome, removerDuplicadas) => {
      const sheet = ss.getSheetByName(nome);
      if (!sheet || sheet.getLastRow() < 2) return 0;
      const cab = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h || '').trim());
      const col = cab.indexOf('alvo');
      if (col < 0) return 0;
      const n = sheet.getLastRow() - 1;
      let valores = sheet.getRange(2, col + 1, n, 1).getValues();
      if (removerDuplicadas) {
        const existentes = {};
        valores.forEach(v => { existentes[String(v[0] || '').trim()] = true; });
        const apagar = [];
        valores.forEach((v, i) => {
          const a = String(v[0] || '').trim();
          if (mapa[a] && existentes[mapa[a]] && !mapa[mapa[a]]) apagar.push(i + 2);
        });
        apagar.sort((x, y) => y - x).forEach(linha => sheet.deleteRow(linha));
        if (apagar.length) {
          if (sheet.getLastRow() < 2) return apagar.length;
          valores = sheet.getRange(2, col + 1, sheet.getLastRow() - 1, 1).getValues();
        }
      }
      let mudou = 0;
      const novos = valores.map(v => {
        const a = String(v[0] || '').trim();
        if (mapa[a]) { mudou++; return [mapa[a]]; }
        return [v[0]];
      });
      if (mudou) sheet.getRange(2, col + 1, novos.length, 1).setValues(novos);
      return mudou;
    };

    // --- abas com colunas 'area' + 'subarea' ---
    const reescreverAreaSub = nome => {
      const sheet = ss.getSheetByName(nome);
      if (!sheet || sheet.getLastRow() < 2) return 0;
      const cab = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h || '').trim());
      const ca = cab.indexOf('area'), cs = cab.indexOf('subarea');
      if (ca < 0 || cs < 0) return 0;
      const n = sheet.getLastRow() - 1;
      const areas = sheet.getRange(2, ca + 1, n, 1).getValues();
      const subs = sheet.getRange(2, cs + 1, n, 1).getValues();
      let mudou = 0;
      for (let i = 0; i < n; i++) {
        const alvo = `${String(areas[i][0] || '').trim()}::${String(subs[i][0] || '').trim()}`;
        if (mapa[alvo]) {
          const pt = parseAlvoParts(mapa[alvo]);
          areas[i][0] = pt.area;
          subs[i][0] = pt.subarea;
          mudou++;
        }
      }
      if (mudou) {
        sheet.getRange(2, ca + 1, n, 1).setValues(areas);
        sheet.getRange(2, cs + 1, n, 1).setValues(subs);
      }
      return mudou;
    };

    const alterados = {
      LOG: reescreverAreaSub(SHEET_NAMES.LOG),
      REVISAO_LOG: reescreverAlvo(SHEET_NAMES.REVISAO_LOG, false),
      SPACED: reescreverAlvo(SHEET_NAMES.SPACED, true),
      MODEL: reescreverAlvo(SHEET_NAMES.MODEL, true),
      REVER_HOJE: reescreverAlvo(SHEET_NAMES.REVER_HOJE, true),
      FRASES: reescreverAlvo(SHEET_NAMES.FRASES, false)
    };

    // --- propriedades guardadas por tema/área ---
    const doc = PropertiesService.getDocumentProperties();
    origens.forEach(de => {
      const chaveDe = `RLS_${de}`;
      const raw = doc.getProperty(chaveDe);
      if (raw === null) return;
      if (!juncoes.includes(de)) doc.setProperty(`RLS_${mapa[de]}`, raw);
      doc.deleteProperty(chaveDe);
    });
    if (modo === 'area') {
      const de = limparNomeEstrutura(p.area), para = limparNomeEstrutura(p.novaArea);
      const rawK = doc.getProperty(WEIBULL_STATE_PREFIX + de);
      if (rawK !== null && doc.getProperty(WEIBULL_STATE_PREFIX + para) === null) {
        doc.setProperty(WEIBULL_STATE_PREFIX + para, rawK);
      }
    }

    SpreadsheetApp.flush();
    lock.releaseLock();
    lock = null;

    // STATS é reconstruída do LOG; em junção, o modelo precisa ser refeito do histórico combinado.
    const processo = apiProcessLog();
    let recalculo = null;
    if (juncoes.length) recalculo = apiRecompute();

    return {
      ok: true,
      modo,
      alterados,
      renomeados: origens.map(de => ({ de, para: mapa[de], juntou: juncoes.includes(de) })),
      recalculou: !!(recalculo && recalculo.ok),
      processou: !!(processo && processo.ok)
    };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) {
      SpreadsheetApp.flush();
      lock.releaseLock();
    }
  }
}

// Nome exibido na sidebar. Guardado em PropertiesService para não mexer no
// schema de HEADERS.SETTINGS. A chave fica inline de propósito: um `const` de
// topo a mais é um risco de colisão desnecessário num projeto multi-arquivo.
function apiGetUserDisplayName() {
  try {
    const nome = PropertiesService.getScriptProperties().getProperty('USER_DISPLAY_NAME');
    return { ok: true, name: nome ? String(nome) : '' };
  } catch (e) {
    return { ok: false, error: errorToString(e), name: '' };
  }
}

function apiSaveUserDisplayName(payload) {
  try {
    const bruto = payload && payload.name !== undefined ? String(payload.name) : '';
    const nome = bruto.trim().slice(0, 60);
    const props = PropertiesService.getScriptProperties();
    if (nome) {
      props.setProperty('USER_DISPLAY_NAME', nome);
    } else {
      props.deleteProperty('USER_DISPLAY_NAME');
    }
    return { ok: true, name: nome };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

// ============================================================================
// FOLGAS (dias de descanso)
// Duas fontes: datas avulsas na aba REST_DAYS (date, note) e dias fixos da
// semana em PropertiesService (REST_WEEKDAYS = "0,6" -> domingo e sábado).
//
// Regras:
//  · nenhuma revisão é agendada num dia de folga: vai para o próximo dia de
//    estudo, e o intervalo agendado cresce junto (não conta como atraso);
//  · marcar uma folga reagenda o que estava marcado PARA aquele dia em diante;
//    o que já estava atrasado continua atrasado — a folga não apaga atraso real;
//  · a memória continua decaindo na folga: o tDias do treino é sempre o real.
// ============================================================================

// Cache por execução (cada chamada do servidor é uma execução nova). `var` de
// propósito: um `const` global repetido em outro .gs derruba o projeto.
var __folgasExecucao = null;

function folgasDaExecucao() {
  if (!__folgasExecucao) __folgasExecucao = carregarFolgas();
  return __folgasExecucao;
}

function lerDiasFixosDeFolga() {
  try {
    const bruto = PropertiesService.getScriptProperties().getProperty('REST_WEEKDAYS') || '';
    const dias = bruto.split(',')
      .map(x => parseInt(x, 10))
      .filter(n => isFinite(n) && n >= 0 && n <= 6);
    return dias.filter((n, i) => dias.indexOf(n) === i).sort();
  } catch (e) {
    return [];
  }
}

function carregarFolgas() {
  const datas = {};
  try {
    readSheetData(SHEET_NAMES.REST_DAYS).forEach(row => {
      if (!row) return;
      const d = parseSheetDate(row.date);
      if (!d) return;
      datas[formatDateISO(d)] = String(row.note || '').trim();
    });
  } catch (e) {
    // aba ausente ou ilegível: segue só com os dias fixos
  }
  return { datas, semana: lerDiasFixosDeFolga() };
}

function ehFolga(data, folgas) {
  if (!data || !folgas) return false;
  const d = parseSheetDate(data) || (data instanceof Date ? data : null);
  if (!d) return false;
  if (folgas.semana && folgas.semana.indexOf(d.getDay()) >= 0) return true;
  return !!(folgas.datas && Object.prototype.hasOwnProperty.call(folgas.datas, formatDateISO(d)));
}

function proximoDiaDeEstudo(data, folgas) {
  const d = new Date(data.getTime());
  if (!folgas) return d;
  // Semana inteira marcada como folga: não existe dia de estudo, não mexe.
  if (folgas.semana && folgas.semana.length >= 7) return d;
  for (let i = 0; i < 90 && ehFolga(d, folgas); i++) {
    d.setDate(d.getDate() + 1);
  }
  return d;
}

// Move para o próximo dia de estudo tudo que está marcado de HOJE EM DIANTE
// num dia de folga. Escreve só as células que mudam.
function reagendarParaDiasDeEstudo(folgas) {
  const f = folgas || carregarFolgas();
  const hoje = agoraEstudo_();
  hoje.setHours(0, 0, 0, 0);
  const spacedData = readSheetData(SHEET_NAMES.SPACED);
  const col = HEADERS.SPACED.indexOf('proximaRevisao') + 1;
  if (col <= 0 || !spacedData.length) return 0;
  const sheet = getOrCreateSheet(SHEET_NAMES.SPACED, HEADERS.SPACED);
  let movidos = 0;
  spacedData.forEach((row, idx) => {
    if (!row || !row.alvo || asBoolean(row.hidden)) return;
    const prox = parseSheetDate(row.proximaRevisao);
    if (!prox) return;
    prox.setHours(0, 0, 0, 0);
    if (prox < hoje || !ehFolga(prox, f)) return;
    const nova = proximoDiaDeEstudo(prox, f);
    if (nova.getTime() === prox.getTime()) return;
    sheet.getRange(idx + 2, col).setValue(nova);
    movidos++;
  });
  return movidos;
}

function estadoDasFolgas() {
  const f = carregarFolgas();
  const hoje = agoraEstudo_();
  hoje.setHours(0, 0, 0, 0);
  const desde = new Date(hoje.getTime());
  desde.setDate(desde.getDate() - 90);   // o suficiente para o heatmap de 12 semanas
  const datas = Object.keys(f.datas)
    .filter(iso => {
      const d = parseSheetDate(iso);
      return d && d >= desde;
    })
    .sort()
    .map(iso => ({ date: iso, note: f.datas[iso] }));
  return {
    ok: true,
    datas,
    semana: f.semana,
    hoje: formatDateISO(hoje),
    hojeEhFolga: ehFolga(hoje, f)
  };
}

function apiGetRestDays() {
  try {
    return estadoDasFolgas();
  } catch (e) {
    return { ok: false, error: errorToString(e), datas: [], semana: [] };
  }
}

// payload: { date: 'YYYY-MM-DD', folga: true|false, note?: string }
function apiSetRestDay(payload) {
  let lock = null;
  try {
    lock = LockService.getScriptLock();
    lock.waitLock(20000);

    const d = parseSheetDate(payload && payload.date);
    if (!d) return { ok: false, error: 'Data inválida.' };
    d.setHours(0, 0, 0, 0);
    const iso = formatDateISO(d);
    const marcar = !(payload && (payload.folga === false || payload.folga === 'false'));
    const nota = String((payload && payload.note) || '').trim().slice(0, 120);

    const sheet = getOrCreateSheet(SHEET_NAMES.REST_DAYS, HEADERS.REST_DAYS);
    const ultima = sheet.getLastRow();
    const valores = ultima > 1 ? sheet.getRange(2, 1, ultima - 1, 2).getValues() : [];
    const linhasDaData = [];
    valores.forEach((linha, i) => {
      const dl = parseSheetDate(linha[0]);
      if (dl && formatDateISO(dl) === iso) linhasDaData.push(i + 2);
    });

    if (marcar && linhasDaData.length === 0) {
      writeSheetRow(SHEET_NAMES.REST_DAYS, [d, nota]);
    } else if (marcar && nota) {
      sheet.getRange(linhasDaData[0], 2).setValue(nota);
    } else if (!marcar) {
      // de baixo para cima, para os índices não andarem
      linhasDaData.sort((x, y) => y - x).forEach(n => sheet.deleteRow(n));
    }

    __folgasExecucao = null;
    const movidos = marcar ? reagendarParaDiasDeEstudo() : 0;
    return Object.assign(estadoDasFolgas(), { movidos });
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) {
      SpreadsheetApp.flush();
      lock.releaseLock();
    }
  }
}

// payload: { semana: [0..6] } — 0 = domingo
function apiSetRestWeekdays(payload) {
  let lock = null;
  try {
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    const lista = (payload && Array.isArray(payload.semana)) ? payload.semana : [];
    const dias = lista.map(x => parseInt(x, 10)).filter(n => isFinite(n) && n >= 0 && n <= 6);
    const unicos = dias.filter((n, i) => dias.indexOf(n) === i).sort();
    if (unicos.length >= 7) return { ok: false, error: 'Deixe pelo menos um dia da semana para estudar.' };
    PropertiesService.getScriptProperties().setProperty('REST_WEEKDAYS', unicos.join(','));
    __folgasExecucao = null;
    const movidos = reagendarParaDiasDeEstudo();
    return Object.assign(estadoDasFolgas(), { movidos });
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) {
      SpreadsheetApp.flush();
      lock.releaseLock();
    }
  }
}

function apiGetTopicAnalytics() {
  try {
    const statsData = readSheetData(SHEET_NAMES.STATS);
    const spacedData = readSheetData(SHEET_NAMES.SPACED);

    const spacedMap = {};
    spacedData.forEach(row => {
      if (row && row.alvo) spacedMap[row.alvo] = row;
    });

    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);
    const msPerDay = 24 * 60 * 60 * 1000;

    const topics = statsData
      .filter(row => row && row.area)
      .map(row => {
        const alvo = `${row.area}::${row.subarea}`;
        const spacedRow = spacedMap[alvo] || null;

        const acerto28 = safeNumber(row.acerto_28d);
        const acertoVida = safeNumber(row.acerto_vida);
        const acertoRef = isFinite(acerto28) && row.acerto_28d !== '' ? acerto28 : acertoVida;

        const proximaRevisao = spacedRow ? parseSheetDate(spacedRow.proximaRevisao) : null;
        const diasParaRevisao = proximaRevisao ? Math.round((proximaRevisao - hoje) / msPerDay) : null;

        return {
          alvo,
          area: row.area,
          subarea: row.subarea,
          totalBlocos: safeNumber(row.total_blocos),
          questoes: safeNumber(row.questoes),
          acertos: safeNumber(row.acertos),
          acertoVida: isFinite(acertoVida) ? acertoVida : null,
          acerto28d: isFinite(acerto28) ? acerto28 : null,
          acerto7d: isFinite(safeNumber(row.acerto_7d)) ? safeNumber(row.acerto_7d) : null,
          acertoRef: isFinite(acertoRef) ? acertoRef : null,
          difMedia: isFinite(safeNumber(row.dif_media)) ? safeNumber(row.dif_media) : null,
          estabilidade: spacedRow ? safeNumber(spacedRow.estabilidade) : null,
          lapses: spacedRow ? safeNumber(spacedRow.lapses) : 0,
          proximaRevisao: proximaRevisao ? formatDateISO(proximaRevisao) : null,
          diasParaRevisao,
          hidden: spacedRow ? asBoolean(spacedRow.hidden) : false
        };
      });

    return { ok: true, topics };
  } catch (e) {
    return { ok: false, error: errorToString(e), topics: [] };
  }
}

// ============================================================================
// DASHBOARD ANALÍTICO
// Um único endpoint que devolve todo o painel de uma vez. O motivo é latência:
// no Apps Script cada google.script.run é um round trip de ~0.4-1.2s, então
// 8 blocos analíticos em 8 chamadas separadas deixariam o dashboard lento de
// novo. Aqui as abas são lidas uma vez e reaproveitadas por todos os blocos.
// ============================================================================

function apiGetDashboardAnalytics(params) {
  try {
    const opts = params || {};
    const areaFiltro = (opts.area && String(opts.area).trim().toUpperCase() !== 'ALL')
      ? String(opts.area).trim()
      : null;
    const windowDays = Math.max(7, Math.min(365, parseFloat(opts.windowDays) || 28));
    const agg = opts.agg === 'weekly' ? 'weekly' : 'daily';

    const msPerDay = 24 * 60 * 60 * 1000;
    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);

    const logData = readSheetData(SHEET_NAMES.LOG);
    const statsData = readSheetData(SHEET_NAMES.STATS);
    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const modelData = readSheetData(SHEET_NAMES.MODEL);
    const revisaoLog = readSheetData(SHEET_NAMES.REVISAO_LOG);
    const settings = apiGetSettings();
    const metaRetencao = clamp(parseFloat(settings.retentionTarget) || 0.85, 0.5, 0.99);

    const spacedMap = {};
    spacedData.forEach(row => { if (row && row.alvo) spacedMap[row.alvo] = row; });
    const modelMap = {};
    modelData.forEach(row => { if (row && row.alvo) modelMap[row.alvo] = row; });

    const matchArea = area => !areaFiltro || String(area || '') === areaFiltro;

    // ---- blocos normalizados (LOG) -----------------------------------------
    const blocos = [];
    logData.forEach(row => {
      if (!row || !row.area) return;
      const data = parseSheetDate(row.data);
      if (!data) return;
      data.setHours(0, 0, 0, 0);
      const total = Math.max(0, safeNumber(row.total) || 0);
      if (total <= 0) return;
      const acertos = clamp(safeNumber(row.acertos) || 0, 0, total);
      blocos.push({
        data,
        dateISO: formatDateISO(data),
        diasAtras: Math.round((hoje - data) / msPerDay),
        area: String(row.area || ''),
        subarea: String(row.subarea || ''),
        total,
        acertos,
        tempoSeg: Math.max(0, safeNumber(row.tempoMedioSeg) || 0) * total
      });
    });
    // Simulados contam como questões feitas (série, janela, consistência), mas
    // não viram alvo: ficam fora de mapa de domínio, placar e calibração.
    const simuladosLinhas = lerSimuladosLinhas_();
    simuladosLinhas.forEach(l => {
      blocos.push({
        data: l.data,
        dateISO: l.dateISO,
        diasAtras: Math.round((hoje - l.data) / msPerDay),
        area: l.area,
        subarea: '',
        total: l.questoes,
        acertos: l.acertos,
        tempoSeg: 0,
        simulado: true
      });
    });
    const blocosArea = blocos.filter(b => matchArea(b.area));

    // ---- série temporal (janela atual) --------------------------------------
    const buckets = {};
    const pushBucket = (key, label, ordem, bloco) => {
      if (!buckets[key]) buckets[key] = { key, label, ordem, total: 0, acertos: 0, blocos: 0 };
      buckets[key].total += bloco.total;
      buckets[key].acertos += bloco.acertos;
      buckets[key].blocos += 1;
    };
    blocosArea.forEach(bloco => {
      if (bloco.diasAtras < 0 || bloco.diasAtras >= windowDays) return;
      if (agg === 'weekly') {
        const semanaInicio = new Date(bloco.data.getTime());
        semanaInicio.setDate(semanaInicio.getDate() - semanaInicio.getDay());
        const key = formatDateISO(semanaInicio);
        pushBucket(key, dashFormatDiaMes(semanaInicio), semanaInicio.getTime(), bloco);
      } else {
        pushBucket(bloco.dateISO, dashFormatDiaMes(bloco.data), bloco.data.getTime(), bloco);
      }
    });
    const serie = Object.keys(buckets)
      .map(k => buckets[k])
      .sort((a, b) => a.ordem - b.ordem)
      .map(b => ({
        key: b.key,
        label: b.label,
        total: b.total,
        acertos: b.acertos,
        blocos: b.blocos,
        acc: b.total > 0 ? b.acertos / b.total : null
      }));

    // ---- resumo da janela + janela anterior (delta) --------------------------
    let qJanela = 0, aJanela = 0, qAnterior = 0, aAnterior = 0, tempoJanelaSeg = 0;
    const diasComEstudo = {};
    blocosArea.forEach(bloco => {
      if (bloco.diasAtras >= 0 && bloco.diasAtras < windowDays) {
        qJanela += bloco.total;
        aJanela += bloco.acertos;
        tempoJanelaSeg += bloco.tempoSeg;
        diasComEstudo[bloco.dateISO] = true;
      } else if (bloco.diasAtras >= windowDays && bloco.diasAtras < windowDays * 2) {
        qAnterior += bloco.total;
        aAnterior += bloco.acertos;
      }
    });
    const accJanela = qJanela > 0 ? aJanela / qJanela : null;
    const accAnterior = qAnterior > 0 ? aAnterior / qAnterior : null;

    // Streak ESTRITO (qualquer dia sem estudo quebra, exceto hoje). O badge da
    // sidebar e o KPI do dashboard usam a regra com folga semanal, calculada no
    // frontend por computeStreakWithGrace a partir de `consistencia` — para não
    // existirem duas definições de "dias seguidos" na interface. Este campo fica
    // disponível para quem precisar da contagem sem indulgência.
    const diasSet = {};
    blocosArea.forEach(bloco => { diasSet[bloco.dateISO] = true; });
    let streakDias = 0;
    let cursor = new Date(hoje.getTime());
    if (!diasSet[formatDateISO(cursor)]) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (diasSet[formatDateISO(cursor)]) {
      streakDias += 1;
      cursor.setDate(cursor.getDate() - 1);
    }

    // ---- totais de vida (STATS) ---------------------------------------------
    let questoesVida = 0, acertosVida = 0, blocosVida = 0, alvosAtivos = 0;
    const areaAgg = {};
    statsData.forEach(row => {
      if (!row || !row.area || !matchArea(row.area)) return;
      const alvo = `${row.area}::${row.subarea}`;
      const spacedRow = spacedMap[alvo];
      if (spacedRow && asBoolean(spacedRow.hidden)) return;
      const questoes = Math.max(0, safeNumber(row.questoes) || 0);
      const acertos = Math.max(0, safeNumber(row.acertos) || 0);
      questoesVida += questoes;
      acertosVida += acertos;
      blocosVida += Math.max(0, safeNumber(row.total_blocos) || 0);
      alvosAtivos += 1;

      const area = String(row.area);
      if (!areaAgg[area]) {
        areaAgg[area] = {
          area, questoes: 0, acertos: 0, blocos: 0, alvos: 0,
          estabilidadeSoma: 0, estabilidadeN: 0, atrasados: 0, lapses: 0
        };
      }
      const bucket = areaAgg[area];
      bucket.questoes += questoes;
      bucket.acertos += acertos;
      bucket.blocos += Math.max(0, safeNumber(row.total_blocos) || 0);
      bucket.alvos += 1;
      if (spacedRow) {
        const est = safeNumber(spacedRow.estabilidade);
        if (isFinite(est) && est > 0) {
          bucket.estabilidadeSoma += est;
          bucket.estabilidadeN += 1;
        }
        bucket.lapses += Math.max(0, safeNumber(spacedRow.lapses) || 0);
        const prox = parseSheetDate(spacedRow.proximaRevisao);
        if (prox) {
          prox.setHours(0, 0, 0, 0);
          if (prox < hoje) bucket.atrasados += 1;
        }
      }
    });

    // simulados somam às questões de vida (total e por área)
    let questoesSimulado = 0, acertosSimulado = 0;
    simuladosLinhas.forEach(l => {
      if (!matchArea(l.area)) return;
      questoesVida += l.questoes;
      acertosVida += l.acertos;
      questoesSimulado += l.questoes;
      acertosSimulado += l.acertos;
      if (!areaAgg[l.area]) {
        areaAgg[l.area] = {
          area: l.area, questoes: 0, acertos: 0, blocos: 0, alvos: 0,
          estabilidadeSoma: 0, estabilidadeN: 0, atrasados: 0, lapses: 0
        };
      }
      areaAgg[l.area].questoes += l.questoes;
      areaAgg[l.area].acertos += l.acertos;
    });

    // acerto na janela por área (LOG + simulados)
    const areaJanela = {};
    blocosArea.forEach(bloco => {
      if (bloco.diasAtras < 0 || bloco.diasAtras >= windowDays) return;
      if (!areaJanela[bloco.area]) areaJanela[bloco.area] = { total: 0, acertos: 0 };
      areaJanela[bloco.area].total += bloco.total;
      areaJanela[bloco.area].acertos += bloco.acertos;
    });

    const areas = Object.keys(areaAgg).map(key => {
      const bucket = areaAgg[key];
      const janela = areaJanela[key];
      return {
        area: bucket.area,
        questoes: bucket.questoes,
        acertos: bucket.acertos,
        acc: bucket.questoes > 0 ? bucket.acertos / bucket.questoes : null,
        accJanela: janela && janela.total > 0 ? janela.acertos / janela.total : null,
        questoesJanela: janela ? janela.total : 0,
        blocos: bucket.blocos,
        alvos: bucket.alvos,
        lapses: bucket.lapses,
        atrasados: bucket.atrasados,
        estabilidadeMedia: bucket.estabilidadeN > 0 ? bucket.estabilidadeSoma / bucket.estabilidadeN : null
      };
    }).sort((a, b) => (b.questoes || 0) - (a.questoes || 0));

    // ---- mapa de domínio (estabilidade x acerto) ----------------------------
    const residualStats = computeResidualStats(revisaoLog);
    const estabilidades = [];
    const nEffs = [];
    let atrasadosTotal = 0, due7d = 0, dueHoje = 0;

    // Placar por tema nos últimos 28 dias (LOG = blocos + espelhos das revisões).
    // Rememoração ativa grava total/acertos sintéticos (10 com 9/6/2) e também
    // espelha no LOG: essas linhas não são questões e ficam fora do placar.
    const placar28 = {};
    const limite28 = new Date(hoje.getTime() - 28 * msPerDay);
    const rememoracoes = {};
    revisaoLog.forEach(row => {
      if (!row || !ehRememoracaoRow(row)) return;
      const d = parseSheetDate(row.data);
      if (!d || d < limite28) return;
      const k = `${row.alvo}|${formatDateISO(d)}|${safeNumber(row.total)}|${safeNumber(row.acertos)}`;
      rememoracoes[k] = (rememoracoes[k] || 0) + 1;
    });
    logData.forEach(row => {
      if (!row || !row.area || !row.subarea) return;
      const d = parseSheetDate(row.data);
      if (!d || d < limite28) return;
      const chave = `${row.area}::${row.subarea}`;
      const kRem = `${chave}|${formatDateISO(d)}|${safeNumber(row.total)}|${safeNumber(row.acertos)}`;
      if (rememoracoes[kRem] > 0) { rememoracoes[kRem]--; return; }
      const t = Math.max(0, safeNumber(row.total) || 0);
      if (!t) return;
      const p = placar28[chave] || (placar28[chave] = { q: 0, a: 0 });
      p.q += t;
      p.a += clamp(safeNumber(row.acertos) || 0, 0, t);
    });

    const dominio = statsData.filter(row => row && row.area && matchArea(row.area)).map(row => {
      const alvo = `${row.area}::${row.subarea}`;
      const spacedRow = spacedMap[alvo];
      if (spacedRow && asBoolean(spacedRow.hidden)) return null;
      const modelRow = modelMap[alvo];
      const questoes = Math.max(0, safeNumber(row.questoes) || 0);
      const acc28 = safeNumber(row.acerto_28d);
      const accVida = safeNumber(row.acerto_vida);
      const accRef = (isFinite(acc28) && row.acerto_28d !== '') ? acc28 : accVida;
      const estabilidade = spacedRow ? safeNumber(spacedRow.estabilidade) : null;
      if (isFinite(estabilidade) && estabilidade > 0) estabilidades.push(estabilidade);
      const nEff = modelRow ? safeNumber(modelRow.n_eff) : null;
      if (isFinite(nEff) && nEff >= 0) nEffs.push(nEff);

      let diasParaRevisao = null;
      if (spacedRow) {
        const prox = parseSheetDate(spacedRow.proximaRevisao);
        if (prox) {
          prox.setHours(0, 0, 0, 0);
          diasParaRevisao = Math.round((prox - hoje) / msPerDay);
          if (diasParaRevisao < 0) atrasadosTotal += 1;
          else if (diasParaRevisao === 0) dueHoje += 1;
          if (diasParaRevisao >= 0 && diasParaRevisao <= 7) due7d += 1;
        }
      }

      const tierInfo = computeAttentionTier(alvo, residualStats);
      const residualInfo = residualStats.perAlvo[alvo] || null;

      return {
        alvo,
        area: String(row.area),
        subarea: String(row.subarea || ''),
        questoes,
        blocos: Math.max(0, safeNumber(row.total_blocos) || 0),
        acc: isFinite(accRef) ? accRef : null,
        acc28: (isFinite(acc28) && row.acerto_28d !== '') ? acc28 : null,
        accVida: isFinite(accVida) ? accVida : null,
        acc7d: isFinite(safeNumber(row.acerto_7d)) ? safeNumber(row.acerto_7d) : null,
        placar28: (function () {
          const pl = placar28[alvo];
          if (!pl || !pl.q) return null;
          return avaliarBloco(pl.a, pl.q, metaRetencao, priorAcertoAlvo(alvo, statsData, metaRetencao));
        })(),
        estabilidade: isFinite(estabilidade) ? estabilidade : null,
        lapses: spacedRow ? Math.max(0, safeNumber(spacedRow.lapses) || 0) : 0,
        nEff: isFinite(nEff) ? nEff : null,
        difMedia: isFinite(safeNumber(row.dif_media)) ? safeNumber(row.dif_media) : null,
        diasParaRevisao,
        proximaRevisao: (spacedRow && parseSheetDate(spacedRow.proximaRevisao))
          ? formatDateISO(parseSheetDate(spacedRow.proximaRevisao))
          : null,
        hidden: spacedRow ? asBoolean(spacedRow.hidden) : false,
        tier: tierInfo.tier,
        z: tierInfo.z,
        residual: residualInfo ? residualInfo.avg : null,
        residualN: residualInfo ? residualInfo.n : 0
      };
    }).filter(item => item !== null);

    // ---- painel de atenção --------------------------------------------------
    const atencao = dominio
      .filter(item => item.tier === 'red' || item.tier === 'yellow')
      .sort((a, b) => (b.residual || 0) - (a.residual || 0))
      .slice(0, 12);

    // ---- tendência: em alta / em queda (janela recente vs vida) -------------
    const comTendencia = dominio
      .filter(item => item.acc !== null && item.accVida !== null && item.questoes >= 10)
      .map(item => Object.assign({}, item, { delta: item.acc - item.accVida }));
    const emAlta = comTendencia.slice().sort((a, b) => b.delta - a.delta).filter(i => i.delta > 0.02).slice(0, 5);
    const emQueda = comTendencia.slice().sort((a, b) => a.delta - b.delta).filter(i => i.delta < -0.02).slice(0, 5);

    // ---- calibração do modelo (previsto vs observado) -----------------------
    const binsDef = [
      { min: 0, max: 0.6, faixa: '< 60%' },
      { min: 0.6, max: 0.7, faixa: '60-70%' },
      { min: 0.7, max: 0.8, faixa: '70-80%' },
      { min: 0.8, max: 0.9, faixa: '80-90%' },
      { min: 0.9, max: 1.01, faixa: '90-100%' }
    ];
    const bins = binsDef.map(def => ({
      faixa: def.faixa, min: def.min, max: def.max,
      previstoSoma: 0, observadoSoma: 0, pesoSoma: 0, n: 0
    }));
    // Só entram linhas com previsão REAL. A versão anterior substituía p_prev
    // ausente por metaUsada — que é a meta, não uma previsão — e como 206 das
    // 339 linhas históricas não tinham p_prev, a métrica media majoritariamente
    // a meta contra si mesma e reportava um viés falso (-6,5 pp em vez de -13,3).
    let residualPonderado = 0, pesoTotalCalib = 0, revisoesCalib = 0, semPrevisao = 0;
    let sxw = 0, syw = 0, sxxw = 0, sxyw = 0;
    revisaoLog.forEach(row => {
      if (!row || !row.alvo || ehRememoracaoRow(row)) return;
      const parts = parseAlvoParts(row.alvo);
      if (!matchArea(parts.area)) return;
      const total = Math.max(0, parseFloat(row.total) || 0);
      if (total <= 0) return;
      const pPrev = parseFloat(row.p_prev);
      if (!(isFinite(pPrev) && pPrev > 0 && pPrev < 1)) { semPrevisao += 1; return; }
      const acertos = clamp(parseFloat(row.acertos) || 0, 0, total);
      const observado = acertos / total;
      const previsto = pPrev;
      const bin = bins.filter(b => previsto >= b.min && previsto < b.max)[0];
      if (bin) {
        bin.previstoSoma += previsto * total;
        bin.observadoSoma += observado * total;
        bin.pesoSoma += total;
        bin.n += 1;
      }
      residualPonderado += (previsto - observado) * total;
      pesoTotalCalib += total;
      revisoesCalib += 1;
      sxw += previsto * total;
      syw += observado * total;
      sxxw += previsto * previsto * total;
      sxyw += previsto * observado * total;
    });

    // Inclinação da regressão observado ~ previsto. É mais informativa que o
    // viés: inclinação 1 = calibrado; inclinação ~0 = a previsão não carrega
    // informação nenhuma (prever sempre a média acertaria igual), e nesse caso
    // somar uma constante ao modelo não conserta nada.
    let inclinacao = null;
    if (pesoTotalCalib > 0) {
      const mx = sxw / pesoTotalCalib;
      const my = syw / pesoTotalCalib;
      const den = sxxw - pesoTotalCalib * mx * mx;
      if (Math.abs(den) > 1e-9) inclinacao = (sxyw - pesoTotalCalib * mx * my) / den;
    }

    const calibracao = {
      bins: bins.filter(b => b.n > 0).map(b => ({
        faixa: b.faixa,
        n: b.n,
        questoes: b.pesoSoma,
        previsto: b.pesoSoma > 0 ? b.previstoSoma / b.pesoSoma : null,
        observado: b.pesoSoma > 0 ? b.observadoSoma / b.pesoSoma : null
      })),
      vies: pesoTotalCalib > 0 ? residualPonderado / pesoTotalCalib : null,
      inclinacao,
      questoes: pesoTotalCalib,
      revisoes: revisoesCalib,
      semPrevisao
    };

    // ---- carga futura (próximos 30 dias) -----------------------------------
    const cargaMap = {};
    for (let i = 0; i < 30; i++) {
      const dia = new Date(hoje.getTime());
      dia.setDate(dia.getDate() + i);
      cargaMap[formatDateISO(dia)] = { dateISO: formatDateISO(dia), label: dashFormatDiaMes(dia), quantidade: 0, atrasado: 0 };
    }
    const hojeISO = formatDateISO(hoje);
    spacedData.forEach(row => {
      if (!row || !row.alvo || asBoolean(row.hidden)) return;
      const parts = parseAlvoParts(row.alvo);
      if (!matchArea(parts.area)) return;
      const prox = parseSheetDate(row.proximaRevisao);
      if (!prox) return;
      prox.setHours(0, 0, 0, 0);
      const key = prox < hoje ? hojeISO : formatDateISO(prox);
      if (cargaMap[key]) {
        cargaMap[key].quantidade += 1;
        if (prox < hoje) cargaMap[key].atrasado += 1;
      }
    });
    const carga = Object.keys(cargaMap).sort().map(k => cargaMap[k]);

    // ---- consistência: últimos 84 dias -------------------------------------
    const consistMap = {};
    blocosArea.forEach(bloco => {
      if (bloco.diasAtras < 0 || bloco.diasAtras >= 84) return;
      if (!consistMap[bloco.dateISO]) consistMap[bloco.dateISO] = { dateISO: bloco.dateISO, total: 0, acertos: 0 };
      consistMap[bloco.dateISO].total += bloco.total;
      consistMap[bloco.dateISO].acertos += bloco.acertos;
    });
    const consistencia = [];
    for (let i = 83; i >= 0; i--) {
      const dia = new Date(hoje.getTime());
      dia.setDate(dia.getDate() - i);
      const key = formatDateISO(dia);
      const info = consistMap[key];
      consistencia.push({
        dateISO: key,
        diaSemana: dia.getDay(),
        total: info ? info.total : 0,
        acc: info && info.total > 0 ? info.acertos / info.total : null
      });
    }

    estabilidades.sort((a, b) => a - b);
    const estabilidadeMediana = estabilidades.length
      ? estabilidades[Math.floor(estabilidades.length / 2)]
      : null;

    return {
      ok: true,
      geradoEm: new Date().toISOString(),
      meta: { area: areaFiltro || 'ALL', windowDays, agg, retentionTarget: metaRetencao },
      resumo: {
        questoesVida,
        acertosVida,
        accVida: questoesVida > 0 ? acertosVida / questoesVida : null,
        blocosVida,
        alvosAtivos,
        questoesSimulado,
        acertosSimulado,
        questoesJanela: qJanela,
        acertosJanela: aJanela,
        accJanela,
        accAnterior,
        deltaAcerto: (accJanela !== null && accAnterior !== null) ? accJanela - accAnterior : null,
        diasEstudadosJanela: Object.keys(diasComEstudo).length,
        streakDiasEstrito: streakDias,
        tempoJanelaHoras: tempoJanelaSeg / 3600,
        estabilidadeMediana,
        nEffMedio: nEffs.length ? nEffs.reduce((s, v) => s + v, 0) / nEffs.length : null,
        atrasados: atrasadosTotal,
        dueHoje,
        due7d
      },
      serie,
      areas,
      dominio,
      atencao,
      tendencia: { emAlta, emQueda },
      calibracao,
      carga,
      consistencia
    };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function dashFormatDiaMes(date) {
  if (!date) return '';
  const dia = String(date.getDate()).padStart(2, '0');
  const mes = String(date.getMonth() + 1).padStart(2, '0');
  return `${dia}/${mes}`;
}

function apiChartBars(params) {
  try {
    const requestedArea = normalizeAreaFilter(params && params.area);
    const hierarchy = buildAreaHierarchy();

    // Agrupamento por área/subárea a partir do STATS (fallback LOG).
    const aggregation = aggregateStatsForBars(requestedArea);
    const hasData = aggregation.data.length > 0;

    const response = {
      ok: true,
      label: requestedArea === 'ALL'
        ? 'Acertos por Área'
        : `Acertos por Subárea (${requestedArea})`,
      data: aggregation.data,
      metric: 'taxa'
    };

    if (!hasData && requestedArea !== 'ALL' && hierarchy.areas.indexOf(requestedArea) === -1) {
      // Se a área solicitada não existir, devolve estrutura vazia mas consistente.
      response.label = 'Acertos por Subárea';
    }

    return response;
  } catch (e) {
    return { ok: false, error: errorToString(e), label: 'Acertos por Área', data: [], metric: 'taxa' };
  }
}

function apiChartLine(params) {
  try {
    const requestedArea = normalizeAreaFilter(params && params.area);
    const windowDays = Math.max(1, safeNumber(params && params.windowDays) || 28);
    const aggMode = (params && typeof params.agg === 'string') ? params.agg.toLowerCase() : 'daily';
    const aggregationMode = aggMode === 'weekly' ? 'weekly' : 'daily';

    const series = aggregateLogForLineChart(requestedArea, windowDays, aggregationMode);

    return {
      ok: true,
      label: requestedArea === 'ALL'
        ? `Progressão por Área (${windowDays}d)`
        : `Progressão por Subárea (${requestedArea}, ${windowDays}d)`,
      series: series
    };
  } catch (e) {
    return { ok: false, error: errorToString(e), label: 'Progressão Temporal', series: [] };
  }
}

function buildAreaHierarchy() {
  const areaSet = new Set();
  const areaToSub = {};

  const stats = readSheetData(SHEET_NAMES.STATS) || [];
  stats.forEach(row => {
    if (!row) return;
    const area = sanitizeArea(row.area);
    const sub = sanitizeSubarea(row.subarea);
    if (!area) return;
    areaSet.add(area);
    if (sub) {
      if (!areaToSub[area]) areaToSub[area] = new Set();
      areaToSub[area].add(sub);
    }
  });

  if (areaSet.size === 0) {
    const logs = readSheetData(SHEET_NAMES.LOG) || [];
    logs.forEach(row => {
      if (!row) return;
      const area = sanitizeArea(row.area);
      const sub = sanitizeSubarea(row.subarea);
      if (!area) return;
      areaSet.add(area);
      if (sub) {
        if (!areaToSub[area]) areaToSub[area] = new Set();
        areaToSub[area].add(sub);
      }
    });
  }

  const areas = Array.from(areaSet).sort();
  const map = {};
  areas.forEach(area => {
    if (areaToSub[area] && areaToSub[area].size > 0) {
      map[area] = Array.from(areaToSub[area]).sort();
    } else {
      map[area] = [];
    }
  });

  return { areas, map };
}

function aggregateStatsForBars(requestedArea) {
  const stats = readSheetData(SHEET_NAMES.STATS) || [];
  const grouped = {};

  // Agrupamento principal por área/subárea utilizando STATS como fonte primária.
  stats.forEach(row => {
    if (!row || !sanitizeArea(row.area) || !sanitizeSubarea(row.subarea)) return;
    const area = sanitizeArea(row.area);
    const sub = sanitizeSubarea(row.subarea);
    const targetLabel = requestedArea === 'ALL' ? area : (area === requestedArea ? sub : null);
    if (!targetLabel) return;
    if (!grouped[targetLabel]) grouped[targetLabel] = { acertos: 0, questoes: 0 };
    const questoes = Math.max(0, safeNumber(row.questoes));
    const acertos = Math.max(0, Math.min(safeNumber(row.acertos), questoes));
    grouped[targetLabel].questoes += questoes;
    grouped[targetLabel].acertos += acertos;
  });

  if (Object.keys(grouped).length === 0) {
    const logs = readSheetData(SHEET_NAMES.LOG) || [];
    // Fallback: agrupa LOG quando STATS está vazio.
    logs.forEach(row => {
      if (!row || !sanitizeArea(row.area) || !sanitizeSubarea(row.subarea)) return;
      const area = sanitizeArea(row.area);
      const sub = sanitizeSubarea(row.subarea);
      const targetLabel = requestedArea === 'ALL' ? area : (area === requestedArea ? sub : null);
      if (!targetLabel) return;
      if (!grouped[targetLabel]) grouped[targetLabel] = { acertos: 0, questoes: 0 };
      const questoes = Math.max(0, safeNumber(row.total));
      const acertos = Math.max(0, Math.min(safeNumber(row.acertos), questoes));
      grouped[targetLabel].questoes += questoes;
      grouped[targetLabel].acertos += acertos;
    });
  }

  const data = Object.keys(grouped)
    .sort()
    .map(label => {
      const bucket = grouped[label];
      const questoes = bucket.questoes;
      const acertos = Math.min(bucket.acertos, questoes > 0 ? questoes : bucket.acertos);
      const taxa = questoes > 0 ? acertos / questoes : 0;
      return {
        label,
        acertos,
        questoes,
        taxa
      };
    });

  return { data };
}

function aggregateLogForLineChart(requestedArea, windowDays, aggregationMode) {
  const logs = readSheetData(SHEET_NAMES.LOG) || [];
  if (!logs.length) {
    // Tratamento para “sem dados”: retorna array vazio sem lançar erro.
    return [];
  }

  const today = agoraEstudo_();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today.getTime());
  start.setDate(start.getDate() - (windowDays - 1));

  const seriesBuckets = {};

  // Agrupamento temporal do LOG por dia/semana com filtro de área/subárea.
  logs.forEach(row => {
    if (!row) return;
    const area = sanitizeArea(row.area);
    if (!area) return;
    if (requestedArea !== 'ALL' && area !== requestedArea) return;

    const sub = sanitizeSubarea(row.subarea);
    if (!sub) return;
    const totalQuestoes = Math.max(0, safeNumber(row.total));
    const totalAcertos = Math.max(0, Math.min(safeNumber(row.acertos), totalQuestoes));
    if (totalQuestoes === 0 && totalAcertos === 0) return;

    const parsedDate = parseSheetDate(row.data);
    if (!parsedDate) return;
    parsedDate.setHours(0, 0, 0, 0);
    if (parsedDate < start || parsedDate > today) return;

    const bucketDate = aggregationMode === 'weekly' ? getIsoWeekStart(parsedDate) : new Date(parsedDate.getTime());
    const bucketKey = formatDateISO(bucketDate);
    const seriesName = requestedArea === 'ALL' ? (area || 'Sem área') : sub;

    if (!seriesBuckets[seriesName]) seriesBuckets[seriesName] = {};
    if (!seriesBuckets[seriesName][bucketKey]) {
      seriesBuckets[seriesName][bucketKey] = { acertos: 0, questoes: 0 };
    }

    seriesBuckets[seriesName][bucketKey].questoes += totalQuestoes;
    seriesBuckets[seriesName][bucketKey].acertos += totalAcertos;
  });

  return Object.keys(seriesBuckets)
    .sort()
    .map(name => {
      const buckets = seriesBuckets[name];
      const points = Object.keys(buckets)
        .sort()
        .map(dateKey => {
          const bucket = buckets[dateKey];
          const taxa = bucket.questoes > 0 ? bucket.acertos / bucket.questoes : 0;
          return { date: dateKey, taxa };
        });
      return { name, points };
    })
    .filter(series => series.points.length > 0);
}

function sanitizeArea(area) {
  return area ? String(area).trim() : '';
}

function sanitizeSubarea(subarea) {
  return subarea ? String(subarea).trim() : '';
}

function normalizeAreaFilter(area) {
  const normalized = sanitizeArea(area);
  if (!normalized || normalized.toUpperCase() === 'ALL') {
    return 'ALL';
  }
  return normalized;
}

function safeNumber(value) {
  const num = Number(value);
  return isFinite(num) ? num : 0;
}

function getIsoWeekStart(date) {
  const monday = new Date(date.getTime());
  const day = monday.getDay();
  const diff = day === 0 ? -6 : (1 - day);
  monday.setDate(monday.getDate() + diff);
  monday.setHours(0, 0, 0, 0);
  return monday;
}

// ============================================================================
// ALGORITMO: FUNÇÕES AUXILIARES
// ============================================================================
// ============================================================================
// PENALTY DE ATRASO: evita superestimar S quando revisão foi feita com atraso
// ============================================================================

/**
 * Comprime o tDias passado para calcSobs quando há atraso,
 * evitando que o modelo interprete "sobrevivência com atraso" como alta estabilidade.
 *
 * overdueAlpha = quanto do atraso "conta" para o modelo:
 *   0.0 → ignora completamente o atraso (usa só o intervalo agendado)
 *   1.0 → comportamento original (usa tDias real)
 *   0.3 → recomendado: atraso conta apenas 30%
 */
function calcEffectiveTDias(tDias, intervaloAlvo, overdueAlpha) {
  const alpha = (isFinite(overdueAlpha) && overdueAlpha >= 0 && overdueAlpha <= 1)
    ? overdueAlpha : 0.3;
  if (!isFinite(intervaloAlvo) || intervaloAlvo <= 0) return tDias;
  if (!isFinite(tDias) || tDias <= intervaloAlvo) return tDias; // sem atraso
  const atraso = tDias - intervaloAlvo;
  return intervaloAlvo + atraso * alpha;
}

/**
 * Limita o próximo intervalo quando houve atraso significativo.
 * Força um período de reforço antes de pular para intervalos longos.
 *
 * overdueCapFactor = multiplicador do cap (default 0.6):
 *   mais baixo → mais conservador após atraso
 *   mais alto  → mais leniente
 *
 * `total` (nº de questões do bloco) modula a confiança na taxa de acerto:
 * um acerto excelente com poucas questões pesa menos do que o mesmo acerto
 * com volume robusto (mesma lógica de `volumeConfidence` usada em
 * computeBlendedSObs). Isso evita que um único atraso grande — mesmo
 * respondido muito bem — jogue o intervalo de volta ao "zero" com a mesma
 * força de um atraso respondido mediocremente: desempenho muito acima da
 * meta, com volume confiável, afrouxa tanto o multiplicador de desempenho
 * quanto o piso do overduePenalty.
 */
function applyOverdueCap(intervaloProposto, tDias, intervaloAlvo, acertoRate, overdueCapFactor, total) {
  if (!isFinite(intervaloAlvo) || intervaloAlvo <= 0) return intervaloProposto;
  // Tolera até 10% de atraso sem penalidade
  if (!isFinite(tDias) || tDias <= intervaloAlvo * 1.1) return intervaloProposto;

  const capFactor = (isFinite(overdueCapFactor) && overdueCapFactor > 0) ? overdueCapFactor : 0.6;
  const overdueRatio = tDias / intervaloAlvo; // ex: 2.0 = dobro do prazo

  const totalQ = Math.max(1, parseFloat(total) || 1);
  const volumeConfidence = clamp(totalQ / (totalQ + 4), 0, 1);
  const rate = isFinite(acertoRate) ? acertoRate : 0.5;

  // Quanto maior o atraso relativo, menor o cap proporcional — mas o piso
  // sobe quando o desempenho ficou bem acima da meta com volume confiável,
  // em vez de ficar sempre travado em 0.3 independente de quão bem foi.
  const perfBonus = rate >= 0.75 ? clamp((rate - 0.75) / 0.25, 0, 1) : 0; // 0..1 conforme rate vai de 0.75→1.0
  const penaltyFloor = 0.3 + 0.3 * perfBonus * volumeConfidence; // até 0.6
  const overduePenalty = Math.max(penaltyFloor, 1 / overdueRatio);

  // Acerto alto afrouxa o cap; muito alto + volume confiável afrouxa mais ainda
  let performanceMult;
  if (rate >= 0.90) {
    performanceMult = 1.2 + 0.8 * volumeConfidence; // até 2.0
  } else if (rate >= 0.75) {
    performanceMult = 1.2;
  } else if (rate >= 0.60) {
    performanceMult = 0.9;
  } else {
    performanceMult = 0.6;
  }

  const cap = intervaloAlvo * capFactor * performanceMult * overduePenalty;
  return Math.min(intervaloProposto, Math.max(cap, 1));
}
function calcRecall(t, S, shape) {
  const lambda = Math.max(S, 1e-6);
  const tPos = Math.max(0, t);
  const k = isFinite(shape) && shape > 0 ? shape : 1;
  if (k !== 1) {
    const ratio = tPos / lambda;
    return Math.exp(-Math.pow(ratio, k));
  }
  return Math.exp(-tPos / lambda);
}

function calcOptimalInterval(S, retentionTarget, shape) {
  const meta = clamp(retentionTarget, 0.01, 0.99);
  if (isFinite(shape) && shape > 0 && Math.abs(shape - 1) > 1e-6) {
    const factor = Math.pow(-Math.log(meta), 1 / shape);
    return S * factor;
  }
  return -S * Math.log(meta);
}

/**
 * Converte recall LATENTE (o que a curva de esquecimento modela) em taxa de
 * acerto ESPERADA em questões de múltipla escolha.
 *
 * Por que isso é necessário: `calcRecall` desce até 0, mas o observável não —
 * numa questão de 4 alternativas você acerta ~25% sem memória nenhuma. Comparar
 * um contra o outro era erro de especificação: o modelo chegava a prever 39%
 * num bloco onde o acerto observado foi 75%, e não por pessimismo, mas porque
 * 39% é um valor que o observável não consegue produzir.
 *
 * Medido em backtest prequencial no histórico completo: aplicar o piso reduziu
 * o log-loss de 0.616 para 0.570, recuperando cerca de metade da distância
 * entre o modelo e simplesmente prever a média.
 *
 * IMPORTANTE: isto é só para PREVISÃO/validação. O agendamento continua usando
 * o recall latente — é lá que a curva de esquecimento pertence.
 */
function predictedAccuracy(tDias, estabilidade, shape, settings) {
  const pisoBruto = settings && isFinite(parseFloat(settings.mcqGuessFloor))
    ? parseFloat(settings.mcqGuessFloor)
    : DEFAULT_SETTINGS.mcqGuessFloor;
  const piso = clamp(pisoBruto, 0, 0.9);
  const S = Math.max(0.1, parseFloat(estabilidade) || 0.1);
  const R = calcRecall(Math.max(0, parseFloat(tDias) || 0), S, shape);
  return clamp(piso + (1 - piso) * R, 0.01, 0.99);
}

/**
 * PREVISÃO RECALIBRADA (o "acerto previsto" que aparece na fila).
 *
 * Backtest no histórico real (27/11/2026, 352 revisões desde jun/2026): o
 * acerto nas revisões fica em ~75% em qualquer intervalo até ~1 mês, em
 * qualquer estabilidade e em qualquer t/S. A previsão crua do modelo
 * (predictedAccuracy) errou mais do que dizer sempre a média (log-loss 0,62 x
 * 0,57) e tinha inclinação ~0. Mexer no peso da rememoração ou no S inicial não
 * mudou isso.
 *
 * Então o número exibido passa a ser recalibrado:
 *   base  = acerto recente do tema (120 d) encolhido para o acerto recente geral (60 d)
 *   p     = base + β · (previsão do modelo − média das previsões)
 * com β = inclinação real "acerto x previsão crua" nas últimas 150 revisões,
 * limitada a [0, 1]. Se um dia o modelo passar a separar temas, β sobe sozinho
 * e o número volta a variar com ele. A previsão CRUA continua sendo gravada em
 * p_prev, para o Calibrador e o dashboard seguirem avaliando o modelo.
 */
function recalibracaoPrevisao_(revisaoLogRows) {
  const DIA = 24 * 3600 * 1000;
  const hoje = agoraEstudo_();
  const linhas = (revisaoLogRows || []).filter(r => r && r.alvo && !ehRememoracaoRow(r))
    .map(r => {
      const total = parseFloat(r.total), acertos = parseFloat(r.acertos), p = parseFloat(r.p_prev);
      return { alvo: r.alvo, d: parseSheetDate(r.data), total, acertos, p };
    })
    .filter(r => r.d && isFinite(r.total) && r.total > 0 && isFinite(r.acertos))
    .sort((a, b) => a.d - b.d);

  let q60 = 0, a60 = 0, qv = 0, av = 0;
  const porAlvo = {};
  linhas.forEach(r => {
    const ac = clamp(r.acertos, 0, r.total);
    qv += r.total; av += ac;
    const dias = (hoje - r.d) / DIA;
    if (dias <= 60) { q60 += r.total; a60 += ac; }
    if (dias <= 120) {
      const o = porAlvo[r.alvo] || (porAlvo[r.alvo] = { q: 0, a: 0 });
      o.q += r.total; o.a += ac;
    }
  });
  const mu = q60 >= 20 ? a60 / q60 : (qv > 0 ? av / qv : 0.75);

  const ult = linhas.filter(r => isFinite(r.p) && r.p > 0 && r.p < 1).slice(-150);
  let beta = 0, pm = null;
  if (ult.length >= 30) {
    let w = 0, sp = 0, sa = 0;
    ult.forEach(r => { w += r.total; sp += r.total * r.p; sa += r.total * (r.acertos / r.total); });
    pm = sp / w;
    const am = sa / w;
    let sxy = 0, sxx = 0;
    ult.forEach(r => { const x = r.p - pm; sxy += r.total * x * (r.acertos / r.total - am); sxx += r.total * x * x; });
    beta = sxx > 0 ? clamp(sxy / sxx, 0, 1) : 0;
  }
  return { mu, porAlvo, beta, pm, n: linhas.length };
}

function previsaoRecalibrada_(rc, alvo, pModelo) {
  if (!rc) return isFinite(pModelo) ? pModelo : null;
  const M = 40;   // força do encolhimento para a média geral (em questões)
  const t = rc.porAlvo[alvo] || { q: 0, a: 0 };
  const base = (t.a + M * rc.mu) / (t.q + M);
  const desvio = isFinite(pModelo) && rc.pm !== null ? pModelo - rc.pm : 0;
  return clamp(base + rc.beta * desvio, 0.05, 0.98);
}

function calcStability(theta0, theta1, theta2, competencia, difNorm) {
  // ln(S) = θ0 + θ1·competência + θ2·difNorm
  const lnS = theta0 + theta1 * competencia + theta2 * difNorm;
  return Math.exp(lnS);
}

function calcSobs(t, retentionTarget, shape) {
  const meta = clamp(retentionTarget, 0.01, 0.99);
  if (isFinite(shape) && shape > 0 && Math.abs(shape - 1) > 1e-6) {
    const denom = Math.pow(-Math.log(meta), 1 / shape);
    if (!isFinite(denom) || denom <= 0) {
      return t / (-Math.log(meta));
    }
    return t / denom;
  }
  return t / (-Math.log(meta));
}

function applyCapS(S, Smin, Smax) {
  return Math.max(Smin, Math.min(Smax, S));
}

/**
 * Inverte a curva de retenção usando a taxa de acerto REAL observada nesta
 * revisão (em vez de assumir que a retenção foi exatamente a meta).
 * Isso é o que dá "crédito" a um alvo que foi respondido corretamente mesmo
 * quando o intervalo até agora sempre foi curto: se ele acertou bem além do
 * que a meta exigiria, a estabilidade real implícita é maior que t/f(meta).
 */
function calcStabilityFromObservedRecall(t, R, shape) {
  const RClamped = clamp(R, 0.02, 0.98); // evita ln(0)/ln(1) e outliers de 1 questão
  const k = isFinite(shape) && shape > 0 ? shape : 1;
  const tPos = Math.max(0.1, t);
  if (Math.abs(k - 1) > 1e-6) {
    const denom = Math.pow(-Math.log(RClamped), 1 / k);
    if (!isFinite(denom) || denom <= 0) return tPos / (-Math.log(RClamped));
    return tPos / denom;
  }
  return tPos / (-Math.log(RClamped));
}

/**
 * Mistura a estabilidade "assumida" (S_obs de calcSobs, que sempre assume que a
 * retenção observada = meta) com a estabilidade implícita pela taxa de acerto
 * REAL do bloco. Sem isso, o treino do modelo nunca aprende que um alvo com
 * ótimo desempenho merece intervalos maiores — ele só reflete o intervalo que
 * já estava agendado, criando um ciclo (intervalo curto -> treino em intervalo
 * curto -> previsão de estabilidade curta -> intervalo continua curto).
 *
 * `intensity` (0-1, settings.desiredDifficultyIntensity) controla o quanto o
 * desempenho real pode pesar; o peso é ainda reduzido quando o bloco teve
 * poucas questões (baixa confiança estatística na taxa observada).
 */
function computeBlendedSObs(t, metaUsada, shape, acertos, total, settings, minFloor) {
  const sTarget = calcSobs(t, metaUsada, shape);
  const totalQ = Math.max(1, parseFloat(total) || 1);
  const acertosQ = clamp(parseFloat(acertos) || 0, 0, totalQ);
  const RObs = clamp(acertosQ / totalQ, 0, 1);
  const sObserved = calcStabilityFromObservedRecall(t, RObs, shape);

  const intensityRaw = settings && isFinite(settings.desiredDifficultyIntensity)
    ? settings.desiredDifficultyIntensity : 0.6;
  const intensity = clamp(intensityRaw, 0, 1);
  // Shrinkage: com poucas questões no bloco, a taxa observada é ruidosa demais
  // para pesar muito (ex.: 1 questão certa/errada não deve dominar o treino).
  const volumeConfidence = clamp(totalQ / (totalQ + 4), 0, 1);
  const weight = intensity * volumeConfidence;

  const floor = isFinite(minFloor) && minFloor > 0 ? minFloor : 0.1;
  const blendedLn = (1 - weight) * Math.log(Math.max(sTarget, floor)) +
    weight * Math.log(Math.max(sObserved, floor));
  return Math.max(Math.exp(blendedLn), floor);
}

function applyCapI(I, Imin, Imax) {
  return Math.max(Imin, Math.min(Imax, I));
}

/**
 * Conta quantos acertos consecutivos (mais recentes) um alvo tem, olhando as
 * linhas de REVISAO_LOG em ordem cronológica ASCENDENTE. Um lapso (acertou=0)
 * zera a sequência. Usado para decidir se vale "arriscar" testar um intervalo
 * maior do que o modelo sugere (growth probe).
 */
/**
 * "Sucesso" para fins de CRESCIMENTO de intervalo = o bloco atingiu a meta de
 * retenção (acertos/total >= metaUsada). Não é o mesmo que "acertou" (>= 50%),
 * que continua valendo para lapso, contagem de lapsos e ultimaRevisao.
 *
 * Por quê: com >= 50%, um bloco de 60% a um intervalo longo contava como
 * sucesso — a sonda de crescimento continuava esticando e o piso impedia a
 * estabilidade de cair. Em simulação, um aluno que esquece (60% aos 34 dias)
 * era empurrado até 52 dias acertando 50%, com acerto médio de 62% contra meta
 * de 75%. Com sucesso = atingir a meta, o mesmo aluno estabiliza em ~17-23 dias
 * e acerto médio de 75%: o agendador passa a procurar o intervalo em que você
 * bate a meta, que é o objetivo dele.
 */
function atingiuMeta(acertos, total, metaUsada, acertouFallback) {
  const t = parseFloat(total);
  const a = parseFloat(acertos);
  if (isFinite(t) && t > 0 && isFinite(a)) {
    const meta = clamp(parseFloat(metaUsada) || 0.75, 0.01, 0.99);
    return (a / t) >= meta;
  }
  // linha antiga sem total/acertos: cai na regra antiga
  const ac = parseFloat(acertouFallback);
  return isFinite(ac) ? ac >= 1 : false;
}

// ---------------------------------------------------------------------------
// AVALIAÇÃO POR EVIDÊNCIA (não por porcentagem crua)
// Com 3 questões e meta de 75%, os únicos resultados possíveis são 0/33/67/100%
// — 2 de 3 "reprovava" mesmo num tema bom. Aqui um bloco só conta como ABAIXO
// da meta quando o resultado seria improvável (< 20%) para quem está na meta.
// ---------------------------------------------------------------------------

/** P(X <= k) para X ~ Binomial(n, p). */
function binomialCdf(k, n, p) {
  const nn = Math.max(0, Math.round(n));
  const kk = Math.floor(k);
  if (kk < 0) return 0;
  if (kk >= nn) return 1;
  const pp = clamp(p, 1e-9, 1 - 1e-9);
  let termo = Math.pow(1 - pp, nn);   // P(X = 0)
  let soma = termo;
  for (let i = 1; i <= kk; i++) {
    termo = termo * (nn - i + 1) / i * pp / (1 - pp);
    soma += termo;
  }
  return Math.min(1, soma);
}

/** 'acima' | 'na_meta' | 'abaixo' — teste binomial unilateral com alfa 0.2. */
function vereditoEvidencia(acertos, total, meta) {
  const n = Math.round(parseFloat(total));
  const a = Math.round(parseFloat(acertos));
  if (!isFinite(n) || n <= 0 || !isFinite(a)) return null;
  const m = clamp(parseFloat(meta) || 0.75, 0.01, 0.99);
  const alfa = 0.2;
  if (binomialCdf(a, n, m) < alfa) return 'abaixo';
  if (1 - binomialCdf(a - 1, n, m) < alfa) return 'acima';
  return 'na_meta';
}

/**
 * Resultado do bloco para o agendador:
 *   'sucesso' = acerto >= meta                     → soma na sequência e protege a estabilidade
 *   'falha'   = evidência de estar abaixo da meta  → zera a sequência
 *   'neutro'  = abaixo da meta, mas sem evidência  → sequência fica como está
 * O aprendizado da estabilidade não muda: ele já pondera o bloco pelo volume
 * (computeBlendedSObs), então 2/3 mexe pouco e 6/10 mexe mais.
 */
function resultadoBloco(acertos, total, metaUsada, acertouFallback) {
  const t = parseFloat(total);
  const a = parseFloat(acertos);
  if (isFinite(t) && t > 0 && isFinite(a)) {
    const meta = clamp(parseFloat(metaUsada) || 0.75, 0.01, 0.99);
    if (a / t >= meta) return 'sucesso';
    return vereditoEvidencia(a, t, meta) === 'abaixo' ? 'falha' : 'neutro';
  }
  const ac = parseFloat(acertouFallback);
  return isFinite(ac) && ac >= 1 ? 'sucesso' : 'falha';
}

/**
 * Acerto estimado: o bloco somado a k "questões virtuais" no nível que o modelo
 * previa. Bloco pequeno mexe pouco; bloco grande domina. k = 5.
 */
function estimativaAcerto(acertos, total, prior, k) {
  const n = Math.max(0, parseFloat(total) || 0);
  const a = clamp(parseFloat(acertos) || 0, 0, n);
  const peso = isFinite(k) && k >= 0 ? k : 5;
  const p0 = isFinite(prior) ? clamp(prior, 0, 1) : 0.75;
  return (a + peso * p0) / (n + peso);
}

/**
 * Ponto de partida da estimativa (o "nível" das questões virtuais), do mais
 * específico ao mais geral: o histórico do próprio tema (se tiver >= 10
 * questões), senão o da área, senão a meta. Não usa a previsão do modelo
 * porque ela é sistematicamente pessimista (ver calibração no dashboard).
 */
function priorAcertoAlvo(alvo, statsData, meta) {
  const partes = parseAlvoParts(alvo);
  let qTema = 0, aTema = 0, qArea = 0, aArea = 0;
  (statsData || []).forEach(row => {
    if (!row || !row.area) return;
    const q = Math.max(0, safeNumber(row.questoes) || 0);
    const a = clamp(safeNumber(row.acertos) || 0, 0, q);
    if (String(row.area) === partes.area) {
      qArea += q; aArea += a;
      if (String(row.subarea) === partes.subarea) { qTema += q; aTema += a; }
    }
  });
  if (qTema >= 10) return aTema / qTema;
  if (qArea >= 10) return aArea / qArea;
  return isFinite(meta) ? meta : 0.75;
}

function avaliarBloco(acertos, total, meta, prior) {
  const n = Math.max(0, Math.round(parseFloat(total) || 0));
  const a = Math.max(0, Math.round(parseFloat(acertos) || 0));
  return {
    acertos: a,
    total: n,
    meta: meta,
    veredito: vereditoEvidencia(a, n, meta),
    resultado: resultadoBloco(a, n, meta),
    estimativa: n > 0 ? estimativaAcerto(a, n, prior, 5) : null,
    previsto: isFinite(prior) ? prior : null
  };
}

function computeSuccessStreak(rowsAsc) {
  let streak = 0;
  for (let i = 0; i < rowsAsc.length; i++) {
    const row = rowsAsc[i];
    if (!row) continue;
    // ignora rememoração ativa: não é evidência de domínio via questões
    if (ehRememoracaoRow(row)) continue;
    const r = resultadoBloco(row.acertos, row.total, row.metaUsada, row.acertou);
    if (r === 'sucesso') streak++;
    else if (r === 'falha') streak = 0;
    // 'neutro': bloco pequeno sem evidência contra — a sequência fica como está
  }
  return streak;
}

/**
 * "Sonda de crescimento": quando um alvo já emendou vários acertos seguidos,
 * estica o próximo intervalo um pouco além do que o modelo sugere, para
 * gerar evidência real de que ele aguenta um espaçamento maior — sem isso,
 * o modelo nunca teria como "descobrir" que um tema domina intervalos longos,
 * já que só aprende com os intervalos que de fato foram testados.
 * Se a revisão falhar depois, applyOverdueCap/o lapso trazem o intervalo de
 * volta — o risco é limitado e crescente, não um salto brusco.
 */
function applyGrowthProbe(I, streak, settings) {
  const enabled = settings && settings.useGrowthProbe !== undefined
    ? asBoolean(settings.useGrowthProbe) : true;
  if (!enabled) return I;
  const minStreak = isFinite(settings && settings.growthProbeMinStreak)
    ? settings.growthProbeMinStreak : 3;
  if (!isFinite(streak) || streak < minStreak) return I;
  const rate = isFinite(settings && settings.growthProbeRate) ? settings.growthProbeRate : 0.15;
  const maxStretch = isFinite(settings && settings.growthProbeMax) ? settings.growthProbeMax : 1.5;
  const passosAlemMinimo = streak - minStreak + 1;
  const stretch = clamp(1 + rate * passosAlemMinimo, 1, maxStretch);
  return I * stretch;
}

/**
 * Impede que uma revisão respondida CORRETAMENTE reduza a estabilidade abaixo
 * do que já estava comprovado. O objetivo é que progresso já conquistado
 * (intervalos longos já testados e confirmados) nunca seja "puxado pra trás"
 * por ruído estatístico de uma única revisão — só um lapso real (erro) pode
 * reduzir a estabilidade. Alinhado com a lógica de estabilidade do FSRS/SM-17
 * (sucesso mantém ou aumenta; falha reduz).
 */
function applySuccessFloor(S_pred, S_anterior, acertouPredominante) {
  if (!acertouPredominante) return S_pred; // lapso: deixa cair normalmente
  if (!isFinite(S_anterior) || S_anterior <= 0) return S_pred;
  return Math.max(S_pred, S_anterior);
}

// ============================================================================
// SINALIZAÇÃO DE ATENÇÃO (tier amarelo/vermelho)
// O frontend já tinha a UI pronta pra isso (badges 🟡/🔴 em "Sessão de Hoje",
// popup de "sinal normalizado") mas nunca existiu backend produzindo os
// campos que ela espera (attentionTier no item, apiGetAttentionTier). Esta
// seção implementa isso: quando o rendimento recente de um alvo fica pior
// do que o esperado pra área, ele ganha prioridade extra e um piso mínimo de
// questões, até o desempenho normalizar.
// ============================================================================

// Declaradas com `var` (e não `const`) de propósito: os arquivos .gs do projeto
// dividem um escopo global único, e um `const` repetido em outro arquivo é erro
// fatal de carregamento. Com `var`, uma eventual colisão não derruba o projeto.
//
// Regra (dez/2026). A versão anterior tinha dois defeitos que faziam o sinal
// ficar preso e não servir para nada:
//   1. o resíduo era a média de TODA a vida do alvo, então um começo ruim
//      mantinha o tema marcado para sempre, mesmo acertando depois;
//   2. o alvo era comparado com os vizinhos da área (z-score), então um tema
//      que acertava ACIMA do previsto podia ser marcado só porque os vizinhos
//      iam ainda melhor — e nenhuma melhora própria tirava ele de lá.
// Agora o sinal olha só o desempenho recente do próprio alvo contra a
// previsão do modelo para ele, e sai assim que a última revisão bate a
// previsão. As questões extras somam por cima da meta diária.
var ATTENTION_MIN_ALVO_SAMPLES = 3;   // mínimo de revisões do próprio alvo pra confiar no sinal
var ATTENTION_JANELA = 4;             // só as últimas N revisões contam
var ATTENTION_DECAIMENTO = 0.6;       // peso da revisão k (0 = mais recente) = 0,6^k
var ATTENTION_YELLOW_RESIDUAL = 0.10; // 10 pp abaixo do previsto, em média recente
var ATTENTION_RED_RESIDUAL = 0.20;    // 20 pp abaixo do previsto, em média recente
var ATTENTION_YELLOW_MULT = 1.3;      // sobe na ordem da fila (não mexe na divisão das questões)
var ATTENTION_RED_MULT = 1.8;
var ATTENTION_EXTRA_YELLOW = 3;       // questões extras, por cima da meta diária
var ATTENTION_EXTRA_RED = 5;

/**
 * Resíduo de uma revisão = o quanto o desempenho observado ficou PIOR do
 * que o previsto (p_prev). Positivo = foi pior que o esperado; negativo =
 * melhor. Sem p_prev, usa metaUsada como aproximação.
 *
 * Por alvo, guarda a média ponderada das últimas ATTENTION_JANELA revisões
 * (mais recente pesa mais) e o resíduo da última. `areaStats` continua sendo
 * calculado só para informação (z na tela), não decide o sinal.
 */
function computeResidualStats(revisaoLogRows) {
  var porAlvoLista = {};
  (revisaoLogRows || []).forEach(function (row, idx) {
    if (!row || !row.alvo || ehRememoracaoRow(row)) return;   // placar sintético não é resíduo
    var total = Math.max(1, parseFloat(row.total) || 1);
    var acertos = clamp(parseFloat(row.acertos) || 0, 0, total);
    var observado = acertos / total;
    var pPrevRaw = parseFloat(row.p_prev);
    var meta = clamp(parseFloat(row.metaUsada) || 0.75, 0.01, 0.99);
    var previsto = isFinite(pPrevRaw) && pPrevRaw > 0 && pPrevRaw < 1 ? pPrevRaw : meta;
    var d = parseSheetDate(row.data) || parseIsoDateToLocal(row.data);
    var alvo = String(row.alvo).trim();
    if (!porAlvoLista[alvo]) porAlvoLista[alvo] = [];
    porAlvoLista[alvo].push({ t: d ? d.getTime() : 0, idx: idx, residual: previsto - observado });
  });

  var perAlvoAvg = {};
  var porArea = {};
  Object.keys(porAlvoLista).forEach(function (alvo) {
    var lista = porAlvoLista[alvo].sort(function (a, b) { return (a.t - b.t) || (a.idx - b.idx); });
    var recentes = lista.slice(-ATTENTION_JANELA).reverse(); // [mais recente, ...]
    var soma = 0, pesos = 0;
    recentes.forEach(function (r, k) {
      var w = Math.pow(ATTENTION_DECAIMENTO, k);
      soma += w * r.residual;
      pesos += w;
    });
    var avg = pesos > 0 ? soma / pesos : 0;
    perAlvoAvg[alvo] = { avg: avg, n: lista.length, ultimo: recentes.length ? recentes[0].residual : null };
    var area = parseAlvoParts(alvo).area || '—';
    if (!porArea[area]) porArea[area] = [];
    porArea[area].push(avg);
  });

  var areaStats = {};
  Object.keys(porArea).forEach(function (area) {
    var valores = porArea[area];
    var n = valores.length;
    var mean = valores.reduce(function (s, v) { return s + v; }, 0) / Math.max(1, n);
    var variance = valores.reduce(function (s, v) { return s + Math.pow(v - mean, 2); }, 0) / Math.max(1, n);
    areaStats[area] = { mean: mean, std: Math.sqrt(variance), n: n };
  });

  return { perAlvo: perAlvoAvg, areaStats: areaStats };
}

/**
 * Classifica um alvo em none/green/yellow/red:
 *   - none: menos de ATTENTION_MIN_ALVO_SAMPLES revisões;
 *   - green: a última revisão bateu (ou passou) a previsão, ou a média
 *     recente ficou a menos de 10 pp abaixo do previsto;
 *   - yellow: média recente ≥ 10 pp abaixo do previsto;
 *   - red: média recente ≥ 20 pp abaixo do previsto.
 * `z` (resíduo recente contra a área) volta só como informação.
 */
function computeAttentionTier(alvo, residualStats) {
  var alvoInfo = residualStats.perAlvo[alvo];
  if (!alvoInfo || alvoInfo.n < ATTENTION_MIN_ALVO_SAMPLES) {
    return { tier: 'none', z: null, residual: alvoInfo ? alvoInfo.avg : null };
  }
  var z = null;
  var area = parseAlvoParts(alvo).area || '—';
  var areaInfo = residualStats.areaStats[area];
  if (areaInfo && areaInfo.n >= 3) {
    z = (alvoInfo.avg - areaInfo.mean) / Math.max(0.03, areaInfo.std);
  }

  var tier = 'green';
  var melhorou = alvoInfo.ultimo !== null && alvoInfo.ultimo <= 0;
  if (!melhorou) {
    if (alvoInfo.avg >= ATTENTION_RED_RESIDUAL) tier = 'red';
    else if (alvoInfo.avg >= ATTENTION_YELLOW_RESIDUAL) tier = 'yellow';
  }
  return { tier: tier, z: z, residual: alvoInfo.avg };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function asBoolean(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'sim';
  }
  return false;
}

function parseAlvoParts(alvo) {
  const parts = (alvo || '').split('::');
  return {
    area: (parts[0] || '').trim(),
    subarea: (parts[1] || '').trim()
  };
}

function resolveHiddenState(spacedRow, modelRow) {
  let hidden = false;
  let hiddenSince = '';

  if (spacedRow && spacedRow.hidden !== undefined) {
    hidden = hidden || asBoolean(spacedRow.hidden);
    if (!hiddenSince && spacedRow.hidden_since) {
      hiddenSince = spacedRow.hidden_since;
    }
  }
  if (modelRow && modelRow.hidden !== undefined) {
    hidden = hidden || asBoolean(modelRow.hidden);
    if (!hiddenSince && modelRow.hidden_since) {
      hiddenSince = modelRow.hidden_since;
    }
  }

  if (hiddenSince) {
    const parsed = parseSheetDate(hiddenSince) || parseIsoDateToLocal(hiddenSince);
    hiddenSince = parsed ? formatDateISO(parsed) : `${hiddenSince}`;
  }

  if (!hidden) {
    hiddenSince = '';
  }

  return { hidden, hiddenSince };
}

function isTargetHidden(spacedRow, modelRow) {
  return resolveHiddenState(spacedRow, modelRow).hidden;
}

function normalizeTargetList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  list.forEach(item => {
    if (item === null || item === undefined) return;
    const value = `${item}`.trim();
    if (!value) return;
    if (!seen.has(value)) {
      seen.add(value);
      result.push(value);
    }
  });
  return result;
}

function getTodayISO() {
  const today = agoraEstudo_();
  today.setHours(0, 0, 0, 0);
  return formatDateISO(today);
}

function updateHiddenStateForSheet(sheetName, headerKey, targetStates, dataRows) {
  const headers = HEADERS[headerKey];
  if (!headers) return [];
  const hiddenIdx = headers.indexOf('hidden');
  const sinceIdx = headers.indexOf('hidden_since');
  if (hiddenIdx < 0 && sinceIdx < 0) {
    return [];
  }

  const sheet = getOrCreateSheet(sheetName, headers);
  const data = Array.isArray(dataRows) ? dataRows : readSheetData(sheetName);
  if (!Array.isArray(data) || data.length === 0) {
    return [];
  }

  const hiddenValues = hiddenIdx >= 0
    ? data.map(row => [asBoolean(row && row.hidden)])
    : [];
  const sinceValues = sinceIdx >= 0
    ? data.map(row => {
        const current = row && row.hidden_since ? row.hidden_since : '';
        if (!current) return [''];
        const parsed = parseSheetDate(current) || parseIsoDateToLocal(current);
        return [parsed ? formatDateISO(parsed) : `${current}`];
      })
    : [];

  const touched = [];

  data.forEach((row, idx) => {
    if (!row || !row.alvo) return;
    const alvo = `${row.alvo}`.trim();
    if (!alvo) return;
    const state = targetStates[alvo];
    if (!state) return;
    touched.push(alvo);
    if (hiddenIdx >= 0) {
      hiddenValues[idx][0] = !!state.hidden;
    }
    if (sinceIdx >= 0) {
      sinceValues[idx][0] = state.hidden ? state.hiddenSince : '';
    }
  });

  if (touched.length === 0) {
    return [];
  }

  if (hiddenIdx >= 0) {
    sheet.getRange(2, hiddenIdx + 1, hiddenValues.length, 1).setValues(hiddenValues);
  }
  if (sinceIdx >= 0) {
    sheet.getRange(2, sinceIdx + 1, sinceValues.length, 1).setValues(sinceValues);
  }

  return touched;
}

function identityMatrix(size, scale) {
  const matrix = [];
  for (let i = 0; i < size; i++) {
    const row = [];
    for (let j = 0; j < size; j++) {
      row.push(i === j ? scale : 0);
    }
    matrix.push(row);
  }
  return matrix;
}

function multiplyMatrixVector(matrix, vector) {
  const result = [];
  for (let i = 0; i < matrix.length; i++) {
    let sum = 0;
    for (let j = 0; j < vector.length; j++) {
      sum += (matrix[i][j] || 0) * vector[j];
    }
    result.push(sum);
  }
  return result;
}

function outerProduct(vecA, vecB) {
  const result = [];
  for (let i = 0; i < vecA.length; i++) {
    const row = [];
    for (let j = 0; j < vecB.length; j++) {
      row.push((vecA[i] || 0) * (vecB[j] || 0));
    }
    result.push(row);
  }
  return result;
}

function addMatrices(matA, matB) {
  const result = [];
  for (let i = 0; i < matA.length; i++) {
    const row = [];
    for (let j = 0; j < matA[i].length; j++) {
      row.push((matA[i][j] || 0) + (matB[i][j] || 0));
    }
    result.push(row);
  }
  return result;
}

function scaleMatrix(matrix, scalar) {
  return matrix.map(row => row.map(value => value * scalar));
}

function ensureRlsState(alvo, featureCount, settings) {
  const props = PropertiesService.getDocumentProperties();
  const key = `RLS_${alvo}`;
  let state;
  try {
    const raw = props.getProperty(key);
    if (raw) {
      state = JSON.parse(raw);
    }
  } catch (e) {
    state = null;
  }

  if (!state || !Array.isArray(state.P)) {
    const scale = settings && settings.regLambda ? 1 / Math.max(settings.regLambda, 1e-3) : 10;
    state = {
      P: identityMatrix(featureCount, scale),
      sigma2: 0.04,
      nEff: 0
    };
  }

  return state;
}

function persistRlsState(alvo, state) {
  const props = PropertiesService.getDocumentProperties();
  const key = `RLS_${alvo}`;
  props.setProperty(key, JSON.stringify({
    P: state.P,
    sigma2: state.sigma2,
    nEff: state.nEff
  }));
}

function dotProduct(vecA, vecB) {
  let sum = 0;
  for (let i = 0; i < vecA.length; i++) {
    sum += (vecA[i] || 0) * (vecB[i] || 0);
  }
  return sum;
}

function performLearningStep(alvo, thetaVec, xVec, lnSObs, settings, options) {
  const theta = thetaVec.slice();
  const total = Math.max(1, options && options.total ? options.total : 1);
  const useRls = asBoolean(settings.useRLSKalman);
  let sigma2 = options && options.sigma2 !== undefined ? Math.max(1e-6, options.sigma2) : 0.04;
  let nEff = options && options.nEff !== undefined ? Math.max(0, options.nEff) : 0;
  let rlsState = options && options.state ? options.state : null;

  const lnSHat = dotProduct(theta, xVec);
  const innovation = lnSObs - lnSHat;

  if (useRls) {
    const featureCount = xVec.length;
    rlsState = rlsState || ensureRlsState(alvo, featureCount, settings);
    const halfLife = Math.max(1, Number(settings.halfLifeDecayDays) || 56);
    const forgetting = clamp(Math.pow(2, -1 / halfLife), 0.01, 0.999);

    const scaledP = scaleMatrix(rlsState.P, 1 / forgetting);
    const Px = multiplyMatrixVector(scaledP, xVec);
    const denom = 1 + dotProduct(xVec, Px);
    const gain = Px.map(value => value / denom);

    for (let i = 0; i < theta.length; i++) {
      theta[i] = theta[i] + gain[i] * innovation;
    }

    const adjustment = outerProduct(gain, xVec);
    const newP = [];
    for (let i = 0; i < scaledP.length; i++) {
      const row = [];
      for (let j = 0; j < scaledP[i].length; j++) {
        row.push(scaledP[i][j] - adjustment[i][j]);
      }
      newP.push(row);
    }
    rlsState.P = newP;

    const gainScalar = clamp(dotProduct(xVec, gain), 0, 1);
    sigma2 = (1 - gainScalar) * sigma2 + gainScalar * (innovation * innovation);
    // nEff acumula "amostra efetiva" decaindo o histórico pelo fator de esquecimento
    // (não pelo complemento dele - isso zerava o acumulado quase inteiro a cada review).
    nEff = forgetting * nEff + gainScalar;
  } else {
    const weightBase = settings.reviewOutcomeWeight || 1;
    const stepWeight = clamp(weightBase * total, 1, 50);
    const lr = settings.lrEta || 0.05;
    const reg = settings.regLambda || 0;
    for (let i = 0; i < theta.length; i++) {
      theta[i] = (1 - reg) * theta[i] + lr * stepWeight * innovation * xVec[i];
    }
    sigma2 = (1 - reg) * sigma2 + reg * (innovation * innovation);
    nEff = Math.min(1000, nEff + stepWeight);
  }

  const lnSPred = dotProduct(theta, xVec);
  let S_pred = Math.exp(lnSPred);
  S_pred = applyCapS(S_pred, settings.Smin, settings.Smax);

  return {
    theta,
    sigma2,
    nEff,
    S_pred,
    lnSPred,
    innovation,
    state: rlsState
  };
}

function buildPriorityContext(spacedItem, statsRow, settings, referenceDate) {
  if (!spacedItem || !settings) return null;

  const today = new Date(referenceDate || agoraEstudo_());
  today.setHours(0, 0, 0, 0);

  const msPerDay = 1000 * 60 * 60 * 24;
  const S = Math.max(settings.Smin, parseFloat(spacedItem.estabilidade) || settings.Smin);

  const alvoParts = parseAlvoParts(spacedItem.alvo || '');
  const useWeibull = asBoolean(settings.useWeibull);
  const weibullK = useWeibull ? getWeibullShape(alvoParts.area, settings) : 1;

  let ultimaRevisaoDias = 0;
  if (spacedItem.ultimaRevisao) {
    const ultima = parseSheetDate(spacedItem.ultimaRevisao);
    if (ultima) {
      ultimaRevisaoDias = Math.max(0, Math.floor((today - ultima) / msPerDay));
    }
  } else if (spacedItem.proximaRevisao) {
    const prox = parseSheetDate(spacedItem.proximaRevisao);
    if (prox) {
      ultimaRevisaoDias = Math.max(0, Math.floor((today - prox) / msPerDay));
    }
  }

  const R_t = calcRecall(ultimaRevisaoDias, Math.max(1, S), weibullK);
  const baseRecall = 1 - R_t;

  let peg = 0;
  let tempoRel = 0;
  let difNorm = 0;
  let tempoPrevSeg = 60;
  let competencia = 0.5;

  if (statsRow) {
    const flags28d = parseFloat(statsRow.flags_28d);
    if (!isNaN(flags28d)) {
      peg = clamp(flags28d / 10, 0, 1);
    }

    const tempoMedio = parseFloat(statsRow.tempo_medio);
    if (!isNaN(tempoMedio) && tempoMedio > 0) {
      tempoPrevSeg = tempoMedio;
      tempoRel = clamp(tempoMedio / 120, 0, 1);
    } else {
      tempoRel = clamp(tempoPrevSeg / 120, 0, 1);
    }

    const difMedia = parseFloat(statsRow.dif_media);
    if (!isNaN(difMedia)) {
      difNorm = clamp((difMedia - 1) / 4, 0, 1);
    }

    const acc28 = parseFloat(statsRow.acerto_28d);
    const accVida = parseFloat(statsRow.acerto_vida);
    if (!isNaN(acc28) && acc28 > 0) {
      competencia = clamp(acc28, 0, 1);
    } else if (!isNaN(accVida) && accVida > 0) {
      competencia = clamp(accVida, 0, 1);
    }
  } else {
    const difMedia = parseFloat(spacedItem.dificuldade_media);
    if (!isNaN(difMedia)) {
      difNorm = clamp((difMedia - 1) / 4, 0, 1);
    }
    tempoRel = clamp(tempoPrevSeg / 120, 0, 1);
  }

  let atrasoDias = 0;
  let proximaDate = null;
  if (spacedItem.proximaRevisao) {
    const proxima = parseSheetDate(spacedItem.proximaRevisao);
    if (proxima) {
      proximaDate = proxima;
      atrasoDias = Math.max(0, Math.floor((today - proxima) / msPerDay));
    }
  }

  const overdueRaw = Math.min(1.5, atrasoDias / Math.max(1, S));
  const overdueValue = calcOverdue(atrasoDias, Math.max(1, S), settings.alpha, settings.overdueMode);

  return {
    hoje: today,
    alvo: spacedItem.alvo || '',
    area: alvoParts.area,
    subarea: alvoParts.subarea,
    S,
    ultimaRevisaoDias,
    baseRecall,
    peg,
    tempoRel,
    tempoPrevSeg,
    difNorm,
    atrasoDias,
    overdueRaw,
    overdueValue,
    proximaDate,
    competencia,
    weibullK,
    useWeibull
  };
}

function calculateClassicPriority(context, settings) {
  if (!context) return { score: 0, components: {} };
  const custos =
    settings.wPeg * context.peg +
    settings.wTempo * context.tempoRel +
    settings.wDif * context.difNorm;
  const score = context.baseRecall + custos + context.overdueValue;
  return {
    score,
    components: {
      base: context.baseRecall,
      custos,
      overdue: context.overdueValue
    }
  };
}

function estimateDeltaSStats(context, modelRow, settings) {
  const baseMean = Math.max(0.05 * context.S, 0.1);
  let mean = baseMean;
  let variance = Math.pow(baseMean * 0.5, 2);

  if (modelRow) {
    const sigma = parseFloat(modelRow.sigma);
    const nEff = parseFloat(modelRow.n_eff);
    const sigmaAbs = isNaN(sigma) ? 0.2 : Math.max(0.01, Math.abs(sigma));
    const effective = isNaN(nEff) ? 1 : Math.max(0.25, nEff);
    const weight = settings.reviewOutcomeWeight || 1;
    const mix = settings.planGainMix || 0.5;
    const scale = clamp(weight * mix / effective, 0.02, 1);
    mean = clamp(sigmaAbs * context.S * scale, 0.05, context.S * 0.75);
    variance = Math.max(variance, Math.pow(mean * 0.5, 2));
  }

  if (asBoolean(settings.useRLSKalman) && context && context.alvo) {
    try {
      const xVec = [1, clamp(context.competencia || 0.5, 0, 1), clamp(context.difNorm || 0, 0, 1)];
      const state = ensureRlsState(context.alvo, xVec.length, settings);
      if (state && Array.isArray(state.P)) {
        const Px = multiplyMatrixVector(state.P, xVec);
        const leverage = Math.max(0, dotProduct(xVec, Px));
        let sigma2State = state.sigma2;
        if (!isFinite(sigma2State) || sigma2State <= 0) {
          const sigmaFallback = modelRow && modelRow.sigma !== undefined ? Math.max(0.01, Math.abs(parseFloat(modelRow.sigma))) : 0.2;
          sigma2State = sigmaFallback * sigmaFallback;
        }
        const varLnS = Math.max(0, leverage * sigma2State);
        const baseS = Math.max(1, context.S);
        const varS = Math.pow(baseS, 2) * varLnS;
        if (isFinite(varS) && varS > 0) {
          variance = Math.max(variance, varS);
        }
      }
    } catch (err) {
      // Se algo falhar, mantém variância básica
    }
  }

  const minVar = Math.pow(baseMean * 0.25, 2);
  const maxVar = Math.pow(context.S * 0.75, 2);
  variance = clamp(variance, minVar, maxVar);

  return { mean, variance };
}

function determineHorizonDays(referenceDate, examConfig) {
  const today = new Date(referenceDate || agoraEstudo_());
  today.setHours(0, 0, 0, 0);
  let horizon = 42;
  if (Array.isArray(examConfig)) {
    examConfig.forEach(row => {
      if (!row || !row.dataProva) return;
      const examDate = parseSheetDate(row.dataProva);
      if (!examDate) return;
      const diff = Math.floor((examDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      if (diff > 0 && (horizon === null || diff < horizon)) {
        horizon = diff;
      }
    });
  }
  if (horizon === null || !isFinite(horizon) || horizon <= 0) {
    horizon = 42;
  }
  return horizon;
}

function calculateAdvancedPriority(context, settings, extras) {
  if (!context) {
    return { score: 0, components: {} };
  }

  const modelRow = extras && extras.modelRow ? extras.modelRow : null;
  const horizonDays = extras && extras.horizonDays ? Math.max(1, extras.horizonDays) : 42;
  const deltaStats = estimateDeltaSStats(context, modelRow, settings);
  const S = Math.max(context.S, 1);
  const k = context.useWeibull ? (context.weibullK || 1) : 1;
  let derivative;
  if (context.useWeibull && k !== 1) {
    const ratio = Math.max(1e-6, horizonDays / S);
    const powTerm = Math.pow(ratio, k);
    const recallAtHorizon = Math.exp(-powTerm);
    derivative = recallAtHorizon * (k / S) * powTerm;
  } else {
    derivative = (horizonDays / (S * S)) * Math.exp(-horizonDays / S);
  }

  const deltaRMean = derivative * (deltaStats.mean || 0);
  const deltaRVar = derivative * derivative * Math.max(0, deltaStats.variance || 0);
  const tempoMin = Math.max(context.tempoPrevSeg / 60, 0.25);
  const totalStd = Math.sqrt(Math.max(0, deltaRVar));
  const totalMean = deltaRMean;
  let totalLCB = totalMean;
  let nEffModel = 0;

  if (asBoolean(settings.useGainLCB)) {
    const betaBase = settings.betaUncertainty || 0;
    if (extras && extras.modelRow && extras.modelRow.n_eff !== undefined) {
      const nEffRaw = parseFloat(extras.modelRow.n_eff);
      if (isFinite(nEffRaw) && nEffRaw >= 0) {
        nEffModel = nEffRaw;
      }
    }
    const betaScale = Math.sqrt(Math.max(1, nEffModel));
    const beta = betaScale > 0 ? betaBase / betaScale : betaBase;
    totalLCB = totalMean - beta * totalStd;
  }

  const eviPerMin = totalLCB / tempoMin;
  const eviPerMinMean = totalMean / tempoMin;
  const sdPerMin = totalStd / tempoMin;

  const custos =
    settings.wPeg * context.peg +
    settings.wTempo * context.tempoRel +
    settings.wDif * context.difNorm;

  const overdueComponent = context.overdueValue;
  let diversityBoost = 0;
  if (extras && extras.diversityBoost) {
    diversityBoost = extras.diversityBoost;
  }

  const score = eviPerMin + overdueComponent + diversityBoost + custos;

  return {
    score,
    components: {
      eviPerMin,
      eviPerMinMean,
      eviStdPerMin: sdPerMin,
      eviTotalMean: totalMean,
      eviTotalLCB: totalLCB,
      eviStdTotal: totalStd,
      overdue: overdueComponent,
      custos,
      diversity: diversityBoost,
      tempoPrev: context.tempoPrevSeg,
      costMinutes: tempoMin,
      deltaR: totalMean,
      weibullK: k,
      nEff: nEffModel
    }
  };
}

function calculatePriorityForRow(spacedItem, statsRow, settings, referenceDate, extras) {
  const context = buildPriorityContext(spacedItem, statsRow, settings, referenceDate);
  if (!context) {
    return { score: 0, components: {}, context: null };
  }

  let result;
  if (asBoolean(settings.useAdvancedPriority)) {
    result = calculateAdvancedPriority(context, settings, extras);
  } else {
    result = calculateClassicPriority(context, settings);
  }

  let finalScore = result.score;
  const components = Object.assign({}, result.components || {});
  const lambdaSurpriseRaw = extras && extras.surpriseLambda !== undefined
    ? parseFloat(extras.surpriseLambda)
    : parseFloat(settings.lambdaSurprise);
  const lambdaSurprise = isFinite(lambdaSurpriseRaw) ? Math.max(0, lambdaSurpriseRaw) : 0;
  if (lambdaSurprise > 0) {
    const residual = extras && extras.residualValue !== undefined ? extras.residualValue : null;
    if (residual !== null && residual !== undefined && isFinite(residual) && residual < 0) {
      const bonus = lambdaSurprise * Math.max(0, -residual);
      if (bonus > 0) {
        finalScore += bonus;
        components.surprise = bonus;
      }
    }
  }

  if (extras && extras.coverage7d !== undefined) {
    components.coverage7d = extras.coverage7d;
    if (extras.meta7d !== undefined) {
      components.coverageTarget = extras.meta7d;
    }
  }

  return {
    score: finalScore,
    components,
    context
  };
}

function calcOverdue(atrasoDias, S, alpha, mode) {
  if (mode === 'softplus') {
    const x = atrasoDias / S;
    return alpha * Math.log(1 + Math.exp(x));
  }
  // linear (default)
  return alpha * Math.min(1.5, atrasoDias / S);
}

function normalizeDif(difPercebida) {
  // dif ∈ [1,5] → [0,1]
  return (difPercebida - 1) / 4;
}

// ============================================================================
// API: REVISÕES - CRIAR FILA DO DIA
// ============================================================================

function computeSurpriseResidualMap(rows) {
  const map = {};
  try {
    if (!Array.isArray(rows) || rows.length === 0) {
      return map;
    }
    const byAlvo = {};
    rows.forEach(entry => {
      if (!entry || !entry.alvo) return;
      const alvo = entry.alvo.toString();
      const dateObj = parseSheetDate(entry.data) || parseIsoDateToLocal(entry.data);
      const timestamp = dateObj instanceof Date && !isNaN(dateObj) ? dateObj.getTime() : 0;
      let predicted = parseFloat(entry.p_prev);
      if (!isFinite(predicted)) {
        const meta = parseFloat(entry.metaUsada);
        if (isFinite(meta)) {
          predicted = meta;
        }
      }
      if (!isFinite(predicted)) {
        predicted = 0.85;
      }
      predicted = clamp(predicted, 0, 1);
      let observed = null;
      const total = parseFloat(entry.total);
      const acertos = parseFloat(entry.acertos);
      if (isFinite(total) && total > 0 && isFinite(acertos)) {
        observed = clamp(acertos / total, 0, 1);
      } else {
        const acertou = parseFloat(entry.acertou);
        if (isFinite(acertou)) {
          observed = clamp(acertou, 0, 1);
        }
      }
      if (observed === null) return;
      const residual = predicted - observed;
      if (!byAlvo[alvo]) {
        byAlvo[alvo] = [];
      }
      byAlvo[alvo].push({ residual, timestamp });
    });

    const windowSize = 5;
    Object.keys(byAlvo).forEach(alvo => {
      const samples = byAlvo[alvo];
      samples.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      const slice = samples.slice(0, windowSize);
      if (slice.length === 0) return;
      const avg = slice.reduce((sum, item) => sum + (item.residual || 0), 0) / slice.length;
      map[alvo] = avg;
    });
  } catch (err) {
    Logger.log('computeSurpriseResidualMap error: ' + err);
  }
  return map;
}

function computeCoverage7d(logData, referenceDate, settings) {
  const result = {
    fractions: {},
    total: 0,
    meta: clamp(parseFloat(settings.coverageTarget7d) || DEFAULT_SETTINGS.coverageTarget7d, 0, 1)
  };
  try {
    if (!Array.isArray(logData) || logData.length === 0) {
      return result;
    }
    const today = new Date(referenceDate || agoraEstudo_());
    today.setHours(0, 0, 0, 0);
    const cutoff = new Date(today.getTime() - 6 * 24 * 60 * 60 * 1000);
    const areaCounts = {};
    let total = 0;
    logData.forEach(row => {
      if (!row || !row.area) return;
      const data = parseSheetDate(row.data) || parseIsoDateToLocal(row.data);
      if (!(data instanceof Date) || isNaN(data)) return;
      data.setHours(0, 0, 0, 0);
      if (data < cutoff || data > today) return;
      const area = row.area.toString().trim();
      if (!area) return;
      total += 1;
      areaCounts[area] = (areaCounts[area] || 0) + 1;
    });
    if (total <= 0) {
      return result;
    }
    result.total = total;
    Object.keys(areaCounts).forEach(area => {
      result.fractions[area] = areaCounts[area] / total;
    });
  } catch (err) {
    Logger.log('computeCoverage7d error: ' + err);
  }
  return result;
}

function gatherReviewCandidates(settings, referenceDate) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const spacedSheet = ss.getSheetByName(SHEET_NAMES.SPACED);
  const reviewSheet = getOrCreateSheet(SHEET_NAMES.REVER_HOJE, HEADERS.REVER_HOJE);
  if (!spacedSheet) {
    return {
      spacedSheet: null,
      reviewSheet,
      spacedData: [],
      reviewList: [],
      priorityUpdates: [],
      priorityByAlvo: {},
      feitoMap: {},
      useAdvanced: asBoolean(settings.useAdvancedPriority),
      horizonDays: determineHorizonDays(referenceDate, []),
      priorityCol: HEADERS.SPACED.indexOf('prioridade') + 1
    };
  }

  const spacedData = readSheetData(SHEET_NAMES.SPACED);
  const statsSheet = ss.getSheetByName(SHEET_NAMES.STATS);
  const statsData = statsSheet ? readSheetData(SHEET_NAMES.STATS) : [];
  const logData = readSheetData(SHEET_NAMES.LOG);
  const revisaoLogData = readSheetData(SHEET_NAMES.REVISAO_LOG);
  const modelData = readSheetData(SHEET_NAMES.MODEL);
  const examConfig = readSheetData(SHEET_NAMES.EXAM_CONFIG);

  const statsMap = {};
  statsData.forEach(row => {
    if (!row) return;
    const key = `${row.area}::${row.subarea}`;
    statsMap[key] = row;
  });

  const modelMap = {};
  modelData.forEach(row => {
    if (!row || !row.alvo) return;
    modelMap[row.alvo] = row;
  });

  const hoje = new Date(referenceDate || agoraEstudo_());
  hoje.setHours(0, 0, 0, 0);
  const horizonDays = determineHorizonDays(hoje, examConfig);
  const useAdvanced = asBoolean(settings.useAdvancedPriority);
  const residualMap = computeSurpriseResidualMap(revisaoLogData);
  const coverageInfo = computeCoverage7d(logData, hoje, settings);

  const priorityCol = HEADERS.SPACED.indexOf('prioridade') + 1;
  const existingToday = readSheetData(SHEET_NAMES.REVER_HOJE);
  const feitoMap = {};
  existingToday.forEach(row => {
    if (row && row.alvo) {
      feitoMap[row.alvo] = row.feito;
    }
  });

  const reviewList = [];
  const upcomingList = [];
  const priorityUpdates = [];
  const priorityByAlvo = {};

  spacedData.forEach((item, idx) => {
    if (!item || !item.alvo) {
      priorityUpdates[idx] = { index: idx, alvo: '', value: 0 };
      return;
    }

    const statsRow = statsMap[item.alvo];
    const modelRow = modelMap[item.alvo] || null;
    const hiddenInfo = resolveHiddenState(item, modelRow);
    if (hiddenInfo.hidden) {
      priorityUpdates[idx] = { index: idx, alvo: item.alvo, value: 0 };
      return;
    }

    const alvoParts = parseAlvoParts(item.alvo || '');
    const areaKeyRaw = (alvoParts.area || '').toString().trim() || 'Sem área';
    const extras = {
      modelRow,
      horizonDays,
      residualValue: residualMap.hasOwnProperty(item.alvo) ? residualMap[item.alvo] : null,
      surpriseLambda: settings.lambdaSurprise,
      coverage7d: coverageInfo.fractions && coverageInfo.fractions.hasOwnProperty(areaKeyRaw)
        ? coverageInfo.fractions[areaKeyRaw]
        : 0,
      meta7d: coverageInfo.meta
    };
    const priorityInfo = calculatePriorityForRow(item, statsRow, settings, hoje, extras);
    const prioridade = priorityInfo.score || 0;
    priorityUpdates[idx] = { index: idx, alvo: item.alvo, value: prioridade };
    priorityByAlvo[item.alvo] = prioridade;

    const proxima = item.proximaRevisao ? parseSheetDate(item.proximaRevisao) : null;
    if (!proxima || isNaN(proxima)) {
      return;
    }

    proxima.setHours(0, 0, 0, 0);
    const diasAte = Math.floor((proxima.getTime() - hoje.getTime()) / (24 * 60 * 60 * 1000));
    const dentroDoHorizon = isFinite(diasAte) && diasAte <= horizonDays && diasAte >= 0;
    const areaKey = priorityInfo.context && priorityInfo.context.area
      ? priorityInfo.context.area
      : areaKeyRaw;
    const entry = {
      alvo: item.alvo,
      prioridade: prioridade,
      prioridadeBase: prioridade,
      proximaRevisao: proxima,
      estabilidade: parseFloat(item.estabilidade) || settings.Smin,
      components: priorityInfo.components || {},
      context: priorityInfo.context || null,
      feito: feitoMap[item.alvo] || '',
      modelRow: extras.modelRow || null,
      areaKey,
      diasAte: isFinite(diasAte) ? diasAte : null
    };

    if (proxima <= hoje) {
      reviewList.push(entry);
    } else if (dentroDoHorizon) {
      upcomingList.push(entry);
    }
  });

  const diversityTargets = reviewList.concat(upcomingList);
  if (useAdvanced && asBoolean(settings.useDiversityReg) && diversityTargets.length > 0) {
    const lambdaDiv = parseFloat(settings.lambdaDiversity);
    const diversityWeight = isFinite(lambdaDiv) ? lambdaDiv : DEFAULT_SETTINGS.lambdaDiversity;
    if (diversityWeight !== 0) {
      const areaCounts = {};
      diversityTargets.forEach(item => {
        const key = item.areaKey || 'Sem área';
        areaCounts[key] = (areaCounts[key] || 0) + 1;
      });
      const totalItems = diversityTargets.length;
      const coverageReal = {};
      Object.keys(areaCounts).forEach(area => {
        coverageReal[area] = areaCounts[area] / totalItems;
      });

      const targetsRaw = {};
      let totalPeso = 0;
      examConfig.forEach(row => {
        if (!row || !row.area) return;
        const peso = parseFloat(row.peso);
        if (!isNaN(peso) && peso > 0) {
          targetsRaw[row.area] = (targetsRaw[row.area] || 0) + peso;
          totalPeso += peso;
        }
      });

      const uniqueAreas = Array.from(new Set(diversityTargets.map(item => item.areaKey || 'Sem área')));
      const targetShares = {};
      if (totalPeso > 0) {
        Object.keys(targetsRaw).forEach(area => {
          targetShares[area] = targetsRaw[area] / totalPeso;
        });
        const configuredSum = Object.keys(targetShares).reduce((sum, area) => sum + targetShares[area], 0);
        const remainingAreas = uniqueAreas.filter(area => !targetShares.hasOwnProperty(area));
        const remainingShare = Math.max(0, 1 - configuredSum);
        const defaultShare = remainingAreas.length > 0 ? remainingShare / remainingAreas.length : 0;
        remainingAreas.forEach(area => {
          targetShares[area] = defaultShare;
        });
      } else if (uniqueAreas.length > 0) {
        const equalShare = 1 / uniqueAreas.length;
        uniqueAreas.forEach(area => {
          targetShares[area] = equalShare;
        });
      }

      diversityTargets.forEach(item => {
        const area = item.areaKey || 'Sem área';
        const target = targetShares.hasOwnProperty(area)
          ? targetShares[area]
          : (uniqueAreas.length > 0 ? 1 / uniqueAreas.length : 0);
        const atual = coverageReal[area] || 0;
        let deficit = Math.max(0, target - atual);
        const coverageArea = coverageInfo.fractions && coverageInfo.fractions.hasOwnProperty(area)
          ? coverageInfo.fractions[area]
          : 0;
        const meta7d = coverageInfo && coverageInfo.meta !== undefined ? coverageInfo.meta : null;
        if (meta7d !== null && isFinite(meta7d)) {
          deficit += Math.max(0, meta7d - coverageArea);
        }
        const boost = diversityWeight * deficit;
        item.components = item.components || {};
        item.components.diversity = boost;
        item.components.coverage7d = coverageArea;
        item.prioridade = (item.prioridadeBase || 0) + boost;
        priorityByAlvo[item.alvo] = item.prioridade;
      });
    }
  }

  reviewList.sort((a, b) => (b.prioridade || 0) - (a.prioridade || 0));
  upcomingList.sort((a, b) => {
    const dueA = a.proximaRevisao instanceof Date ? a.proximaRevisao.getTime() : Number.MAX_SAFE_INTEGER;
    const dueB = b.proximaRevisao instanceof Date ? b.proximaRevisao.getTime() : Number.MAX_SAFE_INTEGER;
    if (dueA !== dueB) return dueA - dueB;
    return (b.prioridade || 0) - (a.prioridade || 0);
  });

  return {
    spacedSheet,
    reviewSheet,
    spacedData,
    reviewList,
    upcomingList,
    priorityUpdates,
    priorityByAlvo,
    feitoMap,
    useAdvanced,
    horizonDays,
    priorityCol
  };
}

function getCandidateCostMinutes(item) {
  if (!item) return 1;
  const components = item.components || {};
  if (components.costMinutes && isFinite(components.costMinutes)) {
    return Math.max(0.25, components.costMinutes);
  }
  const tempoPrev = components.tempoPrev !== undefined
    ? components.tempoPrev
    : (item.context && item.context.tempoPrevSeg ? item.context.tempoPrevSeg : 60);
  return Math.max(0.25, (tempoPrev || 60) / 60);
}

function runBanditPlanner(reviewList, settings, customBudgetMinutes) {
  const candidates = reviewList || [];
  if (candidates.length === 0) {
    return { selected: [], metrics: {}, budget: 0, totalCost: 0 };
  }

  const metrics = {};
  let totalCost = 0;
  const enriched = candidates.map(item => {
    const cost = getCandidateCostMinutes(item);
    totalCost += cost;
    const components = item.components || {};
    const totalValue = components.eviTotalLCB !== undefined
      ? components.eviTotalLCB
      : (components.eviPerMin !== undefined ? components.eviPerMin * cost : item.prioridade || 0);
    const ratio = cost > 0 ? totalValue / cost : totalValue;
    metrics[item.alvo] = { cost, totalValue, ratio };
    return { item, cost, totalValue, ratio };
  });

  let budget = totalCost;
  if (isFinite(customBudgetMinutes) && customBudgetMinutes > 0) {
    budget = Math.min(totalCost, Math.max(0.25, customBudgetMinutes));
  } else {
    const mixRaw = parseFloat(settings.planGainMix);
    const mix = isFinite(mixRaw) ? clamp(mixRaw, 0, 1) : 0.5;
    if (mix > 0 && mix < 1) {
      budget = Math.max(0.25, totalCost * mix);
    } else if (mix <= 0) {
      budget = Math.max(0.25, totalCost * 0.5);
    }
  }

  const sorted = enriched.slice().sort((a, b) => (b.ratio || 0) - (a.ratio || 0));
  const selected = [];
  let remaining = budget;
  sorted.forEach(entry => {
    if (entry.cost <= remaining + 1e-6 || selected.length === 0) {
      selected.push(entry.item);
      remaining = Math.max(0, remaining - entry.cost);
    }
  });

  if (selected.length === 0) {
    return { selected: candidates.slice(), metrics, budget: totalCost, totalCost };
  }

  selected.sort((a, b) => (b.prioridade || 0) - (a.prioridade || 0));
  return { selected, metrics, budget, totalCost };
}

function apiMakeReviewToday(payload) {
  try {
    const settings = apiGetSettings() || DEFAULT_SETTINGS;
    const policyVersion = asBoolean(settings.useAdvancedPriority) ? 'advanced_v1' : 'classic_v1';
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const spacedSheet = ss.getSheetByName(SHEET_NAMES.SPACED);
    const reviewSheet = getOrCreateSheet(SHEET_NAMES.REVER_HOJE, HEADERS.REVER_HOJE);

    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);
    const hojeISO = formatDateISO(hoje);

    if (!spacedSheet) {
      clearSheetData(SHEET_NAMES.REVER_HOJE);
      return { ok: true, date: hojeISO, count: 0, items: [], data: [] };
    }

    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const statsData = readSheetData(SHEET_NAMES.STATS);
    const modelData = readSheetData(SHEET_NAMES.MODEL);
    const reviewHojeData = readSheetData(SHEET_NAMES.REVER_HOJE);
    const revisaoLogData = readSheetData(SHEET_NAMES.REVISAO_LOG);
    const residualStats = computeResidualStats(revisaoLogData);
    const recal = recalibracaoPrevisao_(revisaoLogData);

    // Primeira revisão de um tema (nenhuma linha no REVISAO_LOG) é rememoração
    // ativa: sem questões e fora do orçamento do dia — a não ser que o usuário
    // tenha pedido para tratá-la como questões (payload.forcarQuestoes).
    const revisoesPorAlvo = {};
    revisaoLogData.forEach(row => {
      if (!row || !row.alvo) return;
      revisoesPorAlvo[row.alvo] = (revisoesPorAlvo[row.alvo] || 0) + 1;
    });
    const forcarQuestoesSet = {};
    ((payload && Array.isArray(payload.forcarQuestoes)) ? payload.forcarQuestoes : [])
      .forEach(a => { if (a) forcarQuestoesSet[String(a)] = true; });

    const statsMap = {};
    statsData.forEach(row => {
      if (!row || !row.area) return;
      const key = `${row.area}::${row.subarea}`;
      statsMap[key] = row;
    });

    const modelMap = {};
    modelData.forEach(row => {
      if (!row || !row.alvo) return;
      modelMap[row.alvo] = row;
    });

    const feitoAnterior = {};
    reviewHojeData.forEach(row => {
      if (!row || !row.alvo) return;
      const raw = row.feito;
      if (raw !== undefined && raw !== null && `${raw}`.toString().trim() !== '' && `${raw}` !== '0') {
        feitoAnterior[row.alvo] = raw;
      }
    });

    const msPerDay = 24 * 60 * 60 * 1000;
    const alpha = toFiniteOrNull(settings.alpha, DEFAULT_SETTINGS.alpha) || DEFAULT_SETTINGS.alpha;
    const overdueMode = settings.overdueMode || DEFAULT_SETTINGS.overdueMode || 'linear';
    const wPeg = toFiniteOrNull(settings.wPeg, DEFAULT_SETTINGS.wPeg) || DEFAULT_SETTINGS.wPeg;
    const wTempo = toFiniteOrNull(settings.wTempo, DEFAULT_SETTINGS.wTempo) || DEFAULT_SETTINGS.wTempo;
    const wDif = toFiniteOrNull(settings.wDif, DEFAULT_SETTINGS.wDif) || DEFAULT_SETTINGS.wDif;

    const Smin = toFiniteOrNull(settings.Smin, DEFAULT_SETTINGS.Smin) || DEFAULT_SETTINGS.Smin;
    const Smax = toFiniteOrNull(settings.Smax, DEFAULT_SETTINGS.Smax) || DEFAULT_SETTINGS.Smax;
    const Imin = toFiniteOrNull(settings.Imin, DEFAULT_SETTINGS.Imin) || DEFAULT_SETTINGS.Imin;
    const Imax = toFiniteOrNull(settings.Imax, DEFAULT_SETTINGS.Imax) || DEFAULT_SETTINGS.Imax;

    const payloadQuestions = payload && payload.dailyQuestions !== undefined ? Number(payload.dailyQuestions) : NaN;
    const settingsQuestions = Number(settings.reviewDailyQuestions);
    const dailyQuestions = Math.max(1, Math.round(
      isFinite(payloadQuestions) && payloadQuestions > 0
        ? payloadQuestions
        : (isFinite(settingsQuestions) && settingsQuestions > 0 ? settingsQuestions : DEFAULT_SETTINGS.reviewDailyQuestions)
    ));

    const priorityValues = [];
    const dueItems = [];

    spacedData.forEach(row => {
      if (!row || !row.alvo) {
        priorityValues.push([0]);
        return;
      }

      const alvo = row.alvo.toString().trim();
      if (!alvo) {
        priorityValues.push([0]);
        return;
      }

      const modelRow = modelMap[alvo];
      const hiddenInfo = resolveHiddenState(row, modelRow);
      if (hiddenInfo.hidden) {
        priorityValues.push([0]);
        return;
      }

      const parts = parseAlvoParts(alvo);
      const statsRow = statsMap[alvo];

      let S = toFiniteOrNull(row.estabilidade, null);
      if (!isFinite(S) || S === null || S <= 0) {
        const modelS = modelRow ? toFiniteOrNull(modelRow.S_atual, null) : null;
        if (isFinite(modelS) && modelS !== null && modelS > 0) {
          S = modelS;
        } else {
          S = Smin;
        }
      }
      S = clamp(S, Smin, Smax);

      const proximaDate = parseSheetDate(row.proximaRevisao);
      const ultimaDate = parseSheetDate(row.ultimaRevisao);

      let diasDesdeUltima = 0;
      if (ultimaDate instanceof Date && !isNaN(ultimaDate)) {
        diasDesdeUltima = Math.max(0, Math.round((hoje.getTime() - ultimaDate.getTime()) / msPerDay));
      } else if (proximaDate instanceof Date && !isNaN(proximaDate)) {
        const diff = Math.round((hoje.getTime() - proximaDate.getTime()) / msPerDay);
        diasDesdeUltima = Math.max(0, diff + Math.round(S));
      } else {
        diasDesdeUltima = Math.round(S);
      }

      let atrasoDias = 0;
      let proximaRef = null;
      if (proximaDate instanceof Date && !isNaN(proximaDate)) {
        proximaDate.setHours(0, 0, 0, 0);
        proximaRef = proximaDate;
        if (proximaDate.getTime() <= hoje.getTime()) {
          atrasoDias = Math.max(0, Math.round((hoje.getTime() - proximaDate.getTime()) / msPerDay));
        }
      }

      const recallHoje = Math.exp(-diasDesdeUltima / Math.max(1, S));
      const kItem = asBoolean(settings.useWeibull) ? getWeibullShape(parts.area, settings) : 1;
      const acertoPrevisto = previsaoRecalibrada_(recal, alvo, predictedAccuracy(diasDesdeUltima, S, kItem, settings));
      const baseRecall = clamp(1 - recallHoje, 0, 1);

      let tempoMedioSeg = statsRow ? toFiniteOrNull(statsRow.tempo_medio, null) : null;
      if (!isFinite(tempoMedioSeg) || tempoMedioSeg === null || tempoMedioSeg <= 0) {
        tempoMedioSeg = 60;
      }
      const tempoRel = clamp(tempoMedioSeg / 120, 0, 1);
      const tempoEstMin = Math.max(0.5, tempoMedioSeg / 60);

      let difNorm = 0;
      if (statsRow && statsRow.dif_media !== undefined) {
        const difMedia = toFiniteOrNull(statsRow.dif_media, null);
        if (isFinite(difMedia) && difMedia !== null) {
          difNorm = clamp((difMedia - 1) / 4, 0, 1);
        }
      } else if (row.dificuldade_media !== undefined) {
        const difMedia = toFiniteOrNull(row.dificuldade_media, null);
        if (isFinite(difMedia) && difMedia !== null) {
          difNorm = clamp((difMedia - 1) / 4, 0, 1);
        }
      }

      let peg = 0;
      if (statsRow) {
        const flags = toFiniteOrNull(statsRow.flags_28d, null);
        if (isFinite(flags) && flags !== null) {
          peg = clamp(flags / 10, 0, 1);
        } else {
          const acc28 = toFiniteOrNull(statsRow.acerto_28d, null);
          const accVida = toFiniteOrNull(statsRow.acerto_vida, null);
          const baseAcc = isFinite(acc28) && acc28 !== null ? acc28 : (isFinite(accVida) && accVida !== null ? accVida : 0.7);
          peg = clamp(1 - baseAcc, 0, 1);
        }
      }

      const custos = (wPeg * peg) + (wTempo * tempoRel) + (wDif * difNorm);
      const overdueValor = calcOverdue(atrasoDias, Math.max(1, S), alpha, overdueMode);

      const prioridadeBase = isFinite(baseRecall + overdueValor + custos) ? (baseRecall + overdueValor + custos) : 0;

      const attentionInfo = computeAttentionTier(alvo, residualStats);
      const attentionMult = attentionInfo.tier === 'red' ? ATTENTION_RED_MULT
        : (attentionInfo.tier === 'yellow' ? ATTENTION_YELLOW_MULT : 1);
      const prioridade = prioridadeBase * attentionMult;
      priorityValues.push([prioridade]);

      if (proximaRef && proximaRef.getTime() <= hoje.getTime()) {
        dueItems.push({
          alvo,
          area: parts.area || '',
          subarea: parts.subarea || '',
          prioridade,
          prioridadeBase,
          attentionTier: attentionInfo.tier,
          attentionZ: attentionInfo.z,
          S,
          Rhoje: recallHoje,
          acertoPrevisto,
          overdue: overdueValor,
          atrasoDias,
          tempoEstMin,
          tempoPrevMin: tempoEstMin,
          tempo_rel: tempoRel,
          peg,
          dif_norm: difNorm,
          baseRecall,
          feito: feitoAnterior[alvo] || '',
          proximaRevisaoStr: formatDateDDMMYYYY(proximaRef),
          proximaDate: proximaRef,
          caps: { Smin, Smax, Imin, Imax }
        });
      }
    });

    const priorityCol = HEADERS.SPACED.indexOf('prioridade') + 1;
    if (priorityCol > 0 && priorityValues.length > 0) {
      try {
        spacedSheet.getRange(2, priorityCol, priorityValues.length, 1).setValues(priorityValues);
      } catch (priorityErr) {
        Logger.log('Falha ao escrever prioridades: ' + errorToString(priorityErr));
      }
    }

    dueItems.sort((a, b) => (b.prioridade || 0) - (a.prioridade || 0));

    dueItems.forEach(item => {
      item.isPrimeiraRevisao = !revisoesPorAlvo[item.alvo];
      item.tipo = item.isPrimeiraRevisao && !forcarQuestoesSet[item.alvo] ? 'rememoracao_ativa' : 'questoes';
    });

    // Distribui a meta diária de questões de forma ponderada pela prioridade de cada alvo pendente.
    // Rememoração ativa não usa questões, então não entra na divisão.
    const pendingItems = dueItems.filter(item => !asBoolean(item.feito) && item.tipo !== 'rememoracao_ativa');
    // Divide pela prioridade BASE: o multiplicador de atenção só muda a ordem
    // da fila. O reforço de um tema sinalizado vem das questões extras, que
    // somam por cima da meta (não tiram questões dos outros temas).
    const totalPriority = pendingItems.reduce((sum, item) => {
      const pri = Number(item.prioridadeBase);
      return sum + (isFinite(pri) && pri > 0 ? pri : 0);
    }, 0);
    let remainingQuestions = dailyQuestions;
    pendingItems.forEach(item => {
      const pri = Number(item.prioridadeBase);
      const weight = totalPriority > 0 ? ((isFinite(pri) && pri > 0 ? pri : 0) / totalPriority) : 0;
      const rawQuestions = totalPriority > 0
        ? (dailyQuestions * weight)
        : (dailyQuestions / Math.max(1, pendingItems.length));
      const suggested = Math.max(0, Math.floor(rawQuestions));
      item.questoesSugeridas = suggested;
      remainingQuestions -= suggested;
      item.__fraction = rawQuestions - suggested;
    });
    if (pendingItems.length > 0 && remainingQuestions > 0) {
      pendingItems
        .slice()
        .sort((a, b) => (b.__fraction || 0) - (a.__fraction || 0))
        .forEach(item => {
          if (remainingQuestions <= 0) return;
          item.questoesSugeridas = (item.questoesSugeridas || 0) + 1;
          remainingQuestions -= 1;
        });
    }
    dueItems.forEach(item => {
      if (item.questoesSugeridas === undefined) {
        item.questoesSugeridas = 0;
      }
      delete item.__fraction;
      // Questões extras pra alvos sinalizados, FORA da divisão da meta diária:
      // é o que o badge de atenção promete. Saem sozinhas quando o sinal
      // normaliza (ver computeAttentionTier).
      item.questoesExtras = 0;
      if (item.tipo === 'rememoracao_ativa') {
        item.questoesSugeridas = 0;
      } else if (!asBoolean(item.feito)) {
        if (item.attentionTier === 'red') item.questoesExtras = ATTENTION_EXTRA_RED;
        else if (item.attentionTier === 'yellow') item.questoesExtras = ATTENTION_EXTRA_YELLOW;
        item.questoesSugeridas += item.questoesExtras;
      }
    });

    // Reconstrói a aba REVER_HOJE a partir dos alvos vencidos em SPACED.
    clearSheetData(SHEET_NAMES.REVER_HOJE);
    if (dueItems.length > 0) {
      const rows = dueItems.map(item => [
        item.alvo,
        item.prioridade,
        item.proximaDate || hoje,
        item.S,
        item.feito ? item.feito : ''
      ]);
      try {
        reviewSheet.getRange(2, 1, rows.length, HEADERS.REVER_HOJE.length).setValues(rows);
        reviewSheet.getRange(2, 3, rows.length, 1).setNumberFormat('dd/mm/yyyy');
      } catch (writeErr) {
        Logger.log('Falha ao reescrever REVER_HOJE: ' + errorToString(writeErr));
      }
    }

    const responseItems = dueItems.map(item => ({
      // Fórmula base da prioridade: (1 − R(t)) + overdue + custos.
      alvo: item.alvo,
      area: item.area,
      subarea: item.subarea,
      prioridade: item.prioridade,
      prioridadeBase: item.prioridadeBase,
      attentionTier: item.attentionTier,
      attentionZ: item.attentionZ,
      S: item.S,
      Rhoje: item.Rhoje,
      acertoPrevisto: item.acertoPrevisto,
      overdue: item.overdue,
      atrasoDias: item.atrasoDias,
      tempoEstMin: item.tempoEstMin,
      tempoPrevMin: item.tempoPrevMin,
      tempo_rel: item.tempo_rel,
      peg: item.peg,
      dif_norm: item.dif_norm,
      baseRecall: item.baseRecall,
      caps: item.caps,
      feito: item.feito,
      proximaRevisao: item.proximaRevisaoStr,
      questoesSugeridas: item.questoesSugeridas || 0,
      questoesExtras: item.questoesExtras || 0,
      tipo: item.tipo,
      isPrimeiraRevisao: item.isPrimeiraRevisao
    }));

    return {
      ok: true,
      date: hojeISO,
      count: responseItems.length,
      items: responseItems,
      data: responseItems,
      policyVersion,
      budgetMin: 0,
      bandit: null,
      dailyQuestions
    };

  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function apiLogRetrospective(payload) {
  let lock = null;
  try {
    const params = payload || {};
    lock = LockService.getScriptLock();
    lock.tryLock(10000);

    const sheet = getOrCreateSheet(SHEET_NAMES.LOG, HEADERS.LOG);
    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);
    const data = formatDateDDMMYYYY(hoje);
    const totalMinutes = Number(params.totalMinutes) || 0;
    const totalGain = Number(params.totalGain) || 0;
    const executionPct = Number(params.executionPct) || 0;
    const phrase = params.phrase ? String(params.phrase) : '';
    const topAreas = Array.isArray(params.topAreas) ? params.topAreas : [];

    const obsParts = [];
    if (phrase) obsParts.push(phrase);
    obsParts.push(`Execução ${executionPct.toFixed(1)}%`);
    obsParts.push(`Ganho +${totalGain.toFixed(1)}pp`);
    if (topAreas.length > 0) {
      obsParts.push(`Top: ${topAreas.join(', ')}`);
    }
    const obs = obsParts.join(' | ');

    const row = [
      data,
      'RETROSPECTIVA',
      '',
      Math.round(totalMinutes),
      0,
      Math.round(totalMinutes * 60),
      '',
      'retrospectiva',
      obs,
      Utilities.getUuid()
    ];

    sheet.appendRow(row);
    SpreadsheetApp.flush();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (err) {}
    }
  }
}

function createPlannerItem(entry, statsMap, settings, index) {
  if (!entry || !entry.alvo) return null;
  const context = entry.context || {};
  const alvoParts = (context.area || context.subarea)
    ? { area: context.area, subarea: context.subarea }
    : parseAlvoParts(entry.alvo || '');
  const area = (alvoParts.area || '').toString().trim();
  const subarea = (alvoParts.subarea || '').toString().trim();
  const statsKey = `${area}::${subarea}`;
  const statsRow = statsKey && statsMap ? statsMap[statsKey] : null;

  let tempoMedioMin = null;
  if (statsRow && statsRow.tempo_medio !== undefined && statsRow.tempo_medio !== '') {
    const tempoStats = parseFloat(statsRow.tempo_medio);
    if (isFinite(tempoStats) && tempoStats > 0) {
      tempoMedioMin = tempoStats / 60;
    }
  }
  if (tempoMedioMin === null) {
    const components = entry.components || {};
    if (components.costMinutes !== undefined && components.costMinutes !== null) {
      const costMin = parseFloat(components.costMinutes);
      if (isFinite(costMin) && costMin > 0) {
        tempoMedioMin = costMin;
      }
    }
  }
  if (tempoMedioMin === null && context && context.tempoPrevSeg !== undefined) {
    const tempoSeg = parseFloat(context.tempoPrevSeg);
    if (isFinite(tempoSeg) && tempoSeg > 0) {
      tempoMedioMin = tempoSeg / 60;
    }
  }
  if (tempoMedioMin === null || !isFinite(tempoMedioMin) || tempoMedioMin <= 0) {
    tempoMedioMin = 1;
  }

  const tempoScore = Math.max(tempoMedioMin, 1);
  const components = entry.components || {};
  let eviTotalLCB = parseFloat(components.eviTotalLCB);
  let eviPerMinLCB = parseFloat(components.eviPerMin);
  if (!isFinite(eviTotalLCB) && isFinite(eviPerMinLCB)) {
    eviTotalLCB = eviPerMinLCB * tempoMedioMin;
  }
  if (!isFinite(eviPerMinLCB) && isFinite(eviTotalLCB) && tempoScore > 0) {
    eviPerMinLCB = eviTotalLCB / tempoScore;
  }
  let eviTotalMean = parseFloat(components.eviTotalMean);
  let eviPerMinMean = parseFloat(components.eviPerMinMean);
  if (!isFinite(eviPerMinMean) && isFinite(eviTotalMean) && tempoScore > 0) {
    eviPerMinMean = eviTotalMean / tempoScore;
  }
  if (!isFinite(eviTotalMean) && isFinite(eviPerMinMean)) {
    eviTotalMean = eviPerMinMean * tempoMedioMin;
  }
  const prioridade = Number(entry.prioridade) || 0;
  const priPerMinClassic = tempoScore > 0 ? Math.max(prioridade, 0.01) / tempoScore : Math.max(prioridade, 0.01);
  const atrasoDias = context && context.atrasoDias !== undefined
    ? parseFloat(context.atrasoDias)
    : null;
  const estabilidade = parseFloat(entry.estabilidade);
  const baseRecall = context && context.baseRecall !== undefined ? context.baseRecall : null;

  return {
    alvo: entry.alvo,
    area,
    subarea,
    prioridade,
    prioridadeBase: entry.prioridadeBase || prioridade,
    S: isFinite(estabilidade) ? estabilidade : null,
    t: atrasoDias !== null && isFinite(atrasoDias) ? atrasoDias : null,
    tempoMedio: tempoMedioMin,
    tempoScore,
    eviPerMinMean: isFinite(eviPerMinMean) ? eviPerMinMean : null,
    eviLCBPerMin: isFinite(eviPerMinLCB) ? eviPerMinLCB : null,
    eviTotalMean: isFinite(eviTotalMean) ? eviTotalMean : null,
    priPerMinClassic,
    scoreAdvanced: tempoScore > 0 ? Math.max(eviPerMinLCB || 0, 0) : 0,
    scoreClassic: Math.max(priPerMinClassic, 0),
    baseRecall: baseRecall !== null && baseRecall !== undefined ? baseRecall : null,
    feito: entry.feito || '',
    sheetIndex: entry.sheetIndex !== undefined ? entry.sheetIndex : index,
    components,
    dueDate: entry.proximaRevisao || null,
    context,
    score: 0,
    modelRow: entry.modelRow || null
  };
}

function calculateGainPerMinute(item, useAdvanced, fallbackToPriority, kappaPriToDelta) {
  const tempo = Math.max(item.tempoMedio || 1, 0.5);
  let gainPerMin = 0;
  if (useAdvanced && !fallbackToPriority) {
    if (item.eviPerMinMean !== null && item.eviPerMinMean !== undefined) {
      gainPerMin = Math.max(0, item.eviPerMinMean) * 100;
    } else if (item.eviLCBPerMin !== null && item.eviLCBPerMin !== undefined) {
      gainPerMin = Math.max(0, item.eviLCBPerMin) * 100;
    }
  }
  if (!isFinite(gainPerMin) || gainPerMin <= 0) {
    const priPerMin = Math.max(item.priPerMinClassic || 0, 0);
    gainPerMin = Math.max(0, kappaPriToDelta * priPerMin * 100);
  }
  if (!isFinite(gainPerMin) || gainPerMin < 0) {
    gainPerMin = 0;
  }
  return gainPerMin;
}

function applyStreakAndFatigueOrdering(targets, settings) {
  const fatigueRaw = settings && settings.fatigueFactor !== undefined
    ? parseFloat(settings.fatigueFactor)
    : DEFAULT_SETTINGS.fatigueFactor;
  const fatigue = clamp(isFinite(fatigueRaw) ? fatigueRaw : DEFAULT_SETTINGS.fatigueFactor, 0, 0.9);
  const allocated = targets.filter(item => (item.allocMin || 0) > 0);
  const remainder = targets.filter(item => (item.allocMin || 0) <= 0);
  const total = allocated.length;
  if (total <= 2) {
    return allocated.concat(remainder);
  }
  const pending = allocated.slice();
  const ordered = [];
  const lastAreas = [];
  const normalizer = Math.max(1, total - 1);
  while (pending.length > 0) {
    let bestIndex = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < pending.length; i++) {
      const candidate = pending[i];
      const area = candidate.area || 'Sem área';
      const streak = lastAreas.length >= 2 && lastAreas[lastAreas.length - 1] === area && lastAreas[lastAreas.length - 2] === area;
      if (streak) {
        continue;
      }
      const position = ordered.length;
      const fatigueFactor = 1 - fatigue * (position / normalizer);
      const difficulty = clamp((candidate.tempoMedio || 1) / 6, 0, 1);
      const difficultyFactor = 1 - fatigue * difficulty * (position / normalizer);
      const baseScore = Math.max(candidate.score || 0, 0);
      const adjusted = baseScore * fatigueFactor * difficultyFactor;
      if (adjusted > bestScore + 1e-9) {
        bestScore = adjusted;
        bestIndex = i;
      }
    }
    if (bestIndex === -1) {
      bestIndex = 0;
    }
    const chosen = pending.splice(bestIndex, 1)[0];
    ordered.push(chosen);
    const area = chosen.area || 'Sem área';
    lastAreas.push(area);
    if (lastAreas.length > 2) {
      lastAreas.shift();
    }
  }
  return ordered.concat(remainder);
}

function applyPlanningModeAdjustments(settings, mode) {
  if (!settings) return settings;
  const normalized = (mode || '').toString().toLowerCase();
  const alpha = parseFloat(settings.alpha);
  const lambdaDiv = parseFloat(settings.lambdaDiversity);
  const beta = parseFloat(settings.betaUncertainty);
  if (normalized === 'power') {
    settings.alpha = alpha * (parseFloat(settings.powerAlphaScale) || DEFAULT_SETTINGS.powerAlphaScale || 1);
    settings.lambdaDiversity = lambdaDiv * (parseFloat(settings.powerDiversityScale) || DEFAULT_SETTINGS.powerDiversityScale || 1);
    settings.betaUncertainty = beta * (parseFloat(settings.powerBetaScale) || DEFAULT_SETTINGS.powerBetaScale || 1);
  } else if (normalized === 'maintenance') {
    settings.alpha = alpha * (parseFloat(settings.maintAlphaScale) || DEFAULT_SETTINGS.maintAlphaScale || 1);
    settings.lambdaDiversity = lambdaDiv * (parseFloat(settings.maintDiversityScale) || DEFAULT_SETTINGS.maintDiversityScale || 1);
    settings.betaUncertainty = beta * (parseFloat(settings.maintBetaScale) || DEFAULT_SETTINGS.maintBetaScale || 1);
  }
  return settings;
}

function normalizePlannerConfig(config) {
  const params = config || {};
  const budgetInput = parseFloat(params.budgetMin);
  const budgetMin = isFinite(budgetInput) && budgetInput > 0 ? budgetInput : 0;
  const roundInput = parseFloat(params.roundTo);
  const roundTo = isFinite(roundInput) && roundInput > 0 ? Math.max(1, Math.round(roundInput)) : 5;
  const minPriorityInput = params.minPriority !== undefined ? parseFloat(params.minPriority) : 0;
  const minPriority = isFinite(minPriorityInput) ? minPriorityInput : 0;
  const maxTargetsInput = parseInt(params.maxTargets, 10);
  const maxTargets = isFinite(maxTargetsInput) && maxTargetsInput > 0 ? maxTargetsInput : 12;
  const useReviewHoje = params.useReviewHoje === undefined ? true : !!params.useReviewHoje;

  return {
    budgetMin,
    roundTo,
    minPriority,
    maxTargets,
    useReviewHoje
  };
}

function buildProportionalPlan(items, options, settings) {
  const result = {
    targets: [],
    totalAlloc: 0,
    totalDelta: 0,
    fallback: false
  };
  const list = Array.isArray(items) ? items.slice() : [];
  const budget = Math.max(0, options && options.budgetMin !== undefined ? Number(options.budgetMin) : 0);
  const roundTo = Math.max(1, options && options.roundTo !== undefined ? Number(options.roundTo) : 5);
  const minUnit = Math.max(roundTo, 5);
  const useAdvanced = !!(options && options.useAdvanced);
  const kappa = options && options.kappaPriToDelta !== undefined ? Number(options.kappaPriToDelta) : DEFAULT_SETTINGS.kappaPriToDelta;

  if (list.length === 0) {
    return result;
  }

  const limited = list.slice();
  let fallback = false;

  let totalScore = 0;
  limited.forEach(item => {
    const baseScore = useAdvanced ? Math.max(item.scoreAdvanced || 0, 0) : Math.max(item.scoreClassic || 0, 0);
    item.score = baseScore;
    totalScore += item.score;
  });

  if (useAdvanced && totalScore <= 0 && limited.length > 0) {
    fallback = true;
    totalScore = 0;
    limited.forEach(item => {
      item.score = Math.max(item.scoreClassic || 0, 0);
      totalScore += item.score;
    });
  }

  if (totalScore <= 0 && limited.length > 0) {
    fallback = true;
    totalScore = 0;
    limited.forEach(item => {
      item.score = Math.max(item.scoreClassic || 0.01, 0.01);
      totalScore += item.score;
    });
  }

  if (budget <= 0 || totalScore <= 0) {
    result.fallback = fallback;
    result.targets = applyStreakAndFatigueOrdering(limited.map(item => ({
      alvo: item.alvo,
      area: item.area,
      subarea: item.subarea,
      prioridade: item.prioridade,
      S: item.S,
      t: item.t,
      tempoMedio: Math.round((item.tempoMedio || 0) * 100) / 100,
      eviPerMin: useAdvanced && !fallback ? item.eviPerMinMean : null,
      eviLCBPerMin: useAdvanced && !fallback ? item.eviLCBPerMin : null,
      priPerMin: (!useAdvanced || fallback) ? item.priPerMinClassic : null,
      allocMin: 0,
      deltaRpp: 0,
      feito: item.feito || '',
      baseRecall: item.baseRecall,
      score: item.score
    })), settings || {});
    return result;
  }

  const states = limited.map((item, index) => {
    const share = (budget * item.score) / totalScore;
    const down = roundTo > 0 ? Math.floor(share / roundTo) * roundTo : 0;
    const remainder = share - down;
    return {
      item,
      index,
      share,
      alloc: Math.max(0, down),
      remainder
    };
  });

  let allocated = states.reduce((sum, state) => sum + state.alloc, 0);
  let leftover = Math.max(0, budget - allocated);

  const zeroCandidates = states
    .filter(state => state.share > 0 && state.alloc === 0)
    .sort((a, b) => (b.share || 0) - (a.share || 0) || a.index - b.index);
  zeroCandidates.forEach(state => {
    if (leftover >= minUnit) {
      state.alloc += minUnit;
      leftover -= minUnit;
    }
  });

  if (roundTo > 0 && states.length > 0) {
    const remainderOrder = states.slice().sort((a, b) => {
      const diff = (b.remainder || 0) - (a.remainder || 0);
      if (Math.abs(diff) > 1e-9) return diff;
      return a.index - b.index;
    });
    while (leftover >= roundTo) {
      let progress = false;
      for (let i = 0; i < remainderOrder.length && leftover >= roundTo; i++) {
        const state = remainderOrder[i];
        if (state.share <= 0) continue;
        state.alloc += roundTo;
        leftover -= roundTo;
        progress = true;
      }
      if (!progress) {
        break;
      }
    }
  }

  const allocationMap = new Map();
  states.forEach(state => allocationMap.set(state.item.alvo, Math.max(0, state.alloc)));

  const prepared = limited.map(item => {
    const alloc = allocationMap.has(item.alvo) ? allocationMap.get(item.alvo) : 0;
    const allocRounded = Math.round(alloc * 100) / 100;
    const gainPerMin = calculateGainPerMinute(item, useAdvanced, fallback, kappa);
    const deltaRaw = allocRounded > 0 ? gainPerMin * allocRounded : 0;
    const delta = Math.max(0, Math.round(deltaRaw * 10) / 10);
    const tempoOut = Math.round((item.tempoMedio || 0) * 100) / 100;
    const diagSource = item.modelRow || item.diagnostics || null;
    const sigmaRaw = diagSource && diagSource.sigma !== undefined
      ? parseFloat(diagSource.sigma)
      : (item.sigma !== undefined ? parseFloat(item.sigma) : NaN);
    const nEffRaw = diagSource && (diagSource.n_eff !== undefined || diagSource.nEff !== undefined)
      ? parseFloat(diagSource.n_eff !== undefined ? diagSource.n_eff : diagSource.nEff)
      : (item.nEff !== undefined ? parseFloat(item.nEff) : NaN);
    const sigmaVal = isFinite(sigmaRaw) && sigmaRaw > 0 ? sigmaRaw : null;
    const nEffVal = isFinite(nEffRaw) && nEffRaw >= 0 ? nEffRaw : null;
    return {
      alvo: item.alvo,
      area: item.area,
      subarea: item.subarea,
      prioridade: item.prioridade,
      S: item.S,
      t: item.t,
      tempoMedio: tempoOut,
      eviPerMin: useAdvanced && !fallback ? item.eviPerMinMean : null,
      eviLCBPerMin: useAdvanced && !fallback ? item.eviLCBPerMin : null,
      priPerMin: (!useAdvanced || fallback) ? item.priPerMinClassic : null,
      allocMin: allocRounded,
      deltaRpp: delta,
      feito: item.feito || '',
      baseRecall: item.baseRecall,
      score: item.score,
      sigma: sigmaVal,
      nEff: nEffVal
    };
  });

  const orderedTargets = applyStreakAndFatigueOrdering(prepared, settings || {});
  let totalAlloc = 0;
  let totalDelta = 0;
  orderedTargets.forEach(target => {
    totalAlloc += target.allocMin || 0;
    totalDelta += target.deltaRpp || 0;
  });

  result.targets = orderedTargets;
  result.totalAlloc = Math.round(totalAlloc);
  result.totalDelta = Math.round(totalDelta * 10) / 10;
  result.fallback = fallback;
  return result;
}

function apiPlanDayBudget(params) {
  try {
    const settings = apiGetSettings();
    const config = params || {};

    if (!asBoolean(settings.useBanditPlanner)) {
      return { ok: false, disabled: true };
    }

    const planningSettings = applyPlanningModeAdjustments(Object.assign({}, settings), config.mode);
    const normalizedConfig = normalizePlannerConfig(config);
    const useAdvanced = asBoolean(planningSettings.useAdvancedPriority);
    const budgetMin = normalizedConfig.budgetMin;
    const roundTo = normalizedConfig.roundTo;
    const minPriority = normalizedConfig.minPriority;
    const maxTargets = normalizedConfig.maxTargets;
    const useReviewHoje = normalizedConfig.useReviewHoje;
    const kappaInput = planningSettings.kappaPriToDelta !== undefined && planningSettings.kappaPriToDelta !== ''
      ? parseFloat(planningSettings.kappaPriToDelta)
      : DEFAULT_SETTINGS.kappaPriToDelta;
    const kappaPriToDelta = isFinite(kappaInput) ? kappaInput : DEFAULT_SETTINGS.kappaPriToDelta;

    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);

    const gather = gatherReviewCandidates(planningSettings, hoje);
    const reviewList = gather.reviewList || [];
    const reviewMap = {};
    reviewList.forEach((item, idx) => {
      if (item && item.alvo) {
        reviewMap[item.alvo] = { item, idx };
      }
    });

    const statsData = readSheetData(SHEET_NAMES.STATS);
    const statsMap = {};
    statsData.forEach(row => {
      if (!row) return;
      const key = `${row.area}::${row.subarea}`;
      statsMap[key] = row;
    });

    let ordered = reviewList.slice();
    if (useReviewHoje) {
      const reviewHoje = readSheetData(SHEET_NAMES.REVER_HOJE);
      if (reviewHoje.length > 0) {
        const seen = new Set();
        ordered = [];
        reviewHoje.forEach((row, idx) => {
          if (!row || !row.alvo) return;
          const key = row.alvo;
          seen.add(key);
          if (reviewMap[key]) {
            const existing = reviewMap[key].item;
            existing.sheetIndex = idx;
            ordered.push(existing);
          } else {
            const parsed = parseAlvoParts(key);
            ordered.push({
              alvo: key,
              prioridade: Number(row.prioridade) || 0,
              prioridadeBase: Number(row.prioridade) || 0,
              proximaRevisao: row.proximaRevisao ? parseSheetDate(row.proximaRevisao) : null,
              estabilidade: Number(row.estabilidade) || settings.Smin,
              components: {},
              context: {
                alvo: key,
                area: parsed.area,
                subarea: parsed.subarea,
                tempoPrevSeg: 60,
                atrasoDias: null,
                baseRecall: 0
              },
              feito: row.feito || '',
              areaKey: parsed.area || 'Sem área',
              sheetIndex: idx
            });
          }
        });
        reviewList.forEach((candidate, idx) => {
          if (!candidate || !candidate.alvo) return;
          if (!seen.has(candidate.alvo)) {
            candidate.sheetIndex = reviewHoje.length + idx;
            ordered.push(candidate);
          }
        });
      }
    }

    if (ordered.length === 0) {
      return {
        ok: true,
        budgetMin: budgetMin,
        allocatedMin: 0,
        totalDeltaRpp: 0,
        targets: [],
        areas: [],
        mode: useAdvanced ? 'advanced' : 'classic'
      };
    }

    const items = [];
    ordered.forEach((entry, idx) => {
      if (!entry || !entry.alvo) return;
      const prioridade = Number(entry.prioridade) || 0;
      if (prioridade < minPriority) {
        return;
      }
      const item = createPlannerItem(entry, statsMap, planningSettings, idx);
      if (item) {
        items.push(item);
      }
    });

    if (items.length === 0) {
      return {
        ok: true,
        budgetMin: budgetMin,
        allocatedMin: 0,
        totalDeltaRpp: 0,
        targets: [],
        areas: [],
        mode: useAdvanced ? 'advanced' : 'classic',
        fallbackToPriority: false
      };
    }

    const limited = maxTargets > 0 && items.length > maxTargets ? items.slice(0, maxTargets) : items.slice();
    const plan = buildProportionalPlan(limited, {
      budgetMin,
      roundTo,
      useAdvanced,
      kappaPriToDelta
    }, planningSettings);

    const areaAgg = {};
    plan.targets.forEach(target => {
      const alloc = target.allocMin || 0;
      if (alloc <= 0) return;
      const delta = target.deltaRpp || 0;
      const key = target.area || 'Sem área';
      if (!areaAgg[key]) {
        areaAgg[key] = { area: key, allocMin: 0, deltaRpp: 0 };
      }
      areaAgg[key].allocMin += alloc;
      areaAgg[key].deltaRpp += delta;
    });

    const areas = Object.keys(areaAgg).map(key => ({
      area: key,
      allocMin: Math.round(areaAgg[key].allocMin),
      deltaRpp: Math.round(areaAgg[key].deltaRpp * 10) / 10
    })).sort((a, b) => (b.allocMin || 0) - (a.allocMin || 0));

    return {
      ok: true,
      mode: useAdvanced ? (plan.fallback ? 'classic' : 'advanced') : 'classic',
      fallbackToPriority: plan.fallback,
      budgetMin: budgetMin,
      allocatedMin: Math.round(plan.totalAlloc),
      totalDeltaRpp: plan.totalDelta,
      targets: plan.targets,
      areas
    };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function computeModeDiagnostics(targets) {
  const response = {
    avgSigma: null,
    avgNEff: null,
    lowDataShare: 0,
    lowDataCount: 0,
    count: 0
  };
  if (!Array.isArray(targets) || targets.length === 0) {
    return response;
  }

  let sigmaSum = 0;
  let sigmaCount = 0;
  let nEffSum = 0;
  let nEffCount = 0;
  let lowDataCount = 0;
  const threshold = 20;

  targets.forEach(target => {
    if (!target) return;
    const sigmaVal = target.sigma !== undefined && target.sigma !== null
      ? parseFloat(target.sigma)
      : (target.modelRow && target.modelRow.sigma !== undefined ? parseFloat(target.modelRow.sigma) : NaN);
    if (isFinite(sigmaVal) && sigmaVal > 0) {
      sigmaSum += sigmaVal;
      sigmaCount++;
    }

    const nEffVal = target.nEff !== undefined && target.nEff !== null
      ? parseFloat(target.nEff)
      : (target.modelRow && (target.modelRow.n_eff !== undefined || target.modelRow.nEff !== undefined)
        ? parseFloat(target.modelRow.n_eff !== undefined ? target.modelRow.n_eff : target.modelRow.nEff)
        : NaN);
    if (isFinite(nEffVal) && nEffVal >= 0) {
      nEffSum += nEffVal;
      nEffCount++;
      if (nEffVal < threshold) {
        lowDataCount++;
      }
    }
  });

  response.count = targets.length;
  response.lowDataCount = lowDataCount;
  response.lowDataShare = targets.length > 0 ? lowDataCount / targets.length : 0;
  response.avgSigma = sigmaCount > 0 ? sigmaSum / sigmaCount : null;
  response.avgNEff = nEffCount > 0 ? nEffSum / nEffCount : null;
  return response;
}

function apiCompareModes(params) {
  try {
    const settings = apiGetSettings();
    if (!asBoolean(settings.useBanditPlanner)) {
      return { ok: false, disabled: true };
    }

    const baseConfig = normalizePlannerConfig(params || {});
    const powerParams = Object.assign({}, baseConfig, { mode: 'power' });
    const maintenanceParams = Object.assign({}, baseConfig, { mode: 'maintenance' });

    const powerPlan = apiPlanDayBudget(powerParams);
    if (!powerPlan || powerPlan.disabled) {
      return { ok: false, disabled: true };
    }
    if (!powerPlan.ok) {
      return { ok: false, error: powerPlan.error || 'Falha ao simular modo Power' };
    }

    const maintenancePlan = apiPlanDayBudget(maintenanceParams);
    if (!maintenancePlan || maintenancePlan.disabled) {
      return { ok: false, disabled: true };
    }
    if (!maintenancePlan.ok) {
      return { ok: false, error: maintenancePlan.error || 'Falha ao simular modo Maintenance' };
    }

    const powerDiag = computeModeDiagnostics(powerPlan.targets || []);
    const maintenanceDiag = computeModeDiagnostics(maintenancePlan.targets || []);

    const sanitizeModeOutput = function(plan, diag) {
      return {
        totalDeltaRpp: Number(plan.totalDeltaRpp) || 0,
        areas: Array.isArray(plan.areas) ? plan.areas : [],
        avgSigma: diag.avgSigma,
        avgNEff: diag.avgNEff,
        lowDataShare: diag.lowDataShare,
        lowDataCount: diag.lowDataCount,
        targetCount: diag.count,
        allocatedMin: Number(plan.allocatedMin) || 0,
        fallbackToPriority: !!plan.fallbackToPriority,
        modeUsed: plan.mode || ''
      };
    };

    return {
      ok: true,
      budgetMin: baseConfig.budgetMin,
      power: sanitizeModeOutput(powerPlan, powerDiag),
      maintenance: sanitizeModeOutput(maintenancePlan, maintenanceDiag)
    };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function buildStudyGuideData(settings) {
  const today = agoraEstudo_();
  today.setHours(0, 0, 0, 0);

  const spacedRows = readSheetData(SHEET_NAMES.SPACED);
  const spacedMap = {};
  spacedRows.forEach(row => {
    if (!row || !row.alvo) return;
    const key = row.alvo.toString().trim();
    if (key) {
      spacedMap[key] = row;
    }
  });

  const statsRows = readSheetData(SHEET_NAMES.STATS);
  const statsMap = {};
  statsRows.forEach(row => {
    if (!row) return;
    const area = (row.area || '').toString().trim();
    const subarea = (row.subarea || '').toString().trim();
    const key = `${area}::${subarea}`;
    statsMap[key] = row;
  });

  const modelRows = readSheetData(SHEET_NAMES.MODEL);
  const modelMap = {};
  modelRows.forEach(row => {
    if (!row || !row.alvo) return;
    const key = row.alvo.toString().trim();
    if (key) {
      modelMap[key] = row;
    }
  });

  const gather = gatherReviewCandidates(settings, today);
  const reviewList = Array.isArray(gather.reviewList) ? gather.reviewList : [];
  const reviewMap = {};
  reviewList.forEach((entry, idx) => {
    if (!entry || !entry.alvo) return;
    const key = entry.alvo.toString().trim();
    if (key && !reviewMap[key]) {
      reviewMap[key] = { entry, index: idx };
    }
  });

  return {
    today,
    spacedMap,
    statsMap,
    modelMap,
    reviewMap,
    reviewList
  };
}

function apiStudyGuidePlanV2(params) {
  try {
    const settings = apiGetSettings();
    const payload = params || {};
    const alvoRaw = (payload.alvo || '').toString().trim();
    if (!alvoRaw) {
      return { ok: false, error: 'Alvo inválido' };
    }

    const budgetInput = parseFloat(payload.budgetMin !== undefined ? payload.budgetMin : payload.budgetD1Min);
    const budgetMin = isFinite(budgetInput) && budgetInput > 0 ? budgetInput : 0;

    const prefsInput = payload.prefs || payload.preferencias || {};
    const flashRateSetting = settings.flashcardsPerMinBase !== undefined ? parseFloat(settings.flashcardsPerMinBase) : DEFAULT_SETTINGS.flashcardsPerMinBase;
    const readShareDefault = prefsInput.readShare !== undefined ? prefsInput.readShare : 0.35;
    const prefs = {
      flashcardsPerMinBase: prefsInput.flashcardsPerMinBase !== undefined ? prefsInput.flashcardsPerMinBase : flashRateSetting,
      blockQuestionsTarget: prefsInput.blockQuestionsTarget !== undefined ? prefsInput.blockQuestionsTarget : 25,
      readShare: readShareDefault
    };

    const today = agoraEstudo_();
    today.setHours(0, 0, 0, 0);

    const planningSettings = Object.assign({}, settings);
    const data = buildStudyGuideData(planningSettings);
    const logRows = readSheetData(SHEET_NAMES.LOG);
    const revisaoRows = readSheetData(SHEET_NAMES.REVISAO_LOG);
    const examConfig = readSheetData(SHEET_NAMES.EXAM_CONFIG);

    const plan = computeStudyGuidePlanV2(alvoRaw, budgetMin, prefs, planningSettings, data, logRows, revisaoRows, examConfig, today);
    if (!plan) {
      return { ok: false, error: 'Alvo não encontrado ou sem dados suficientes' };
    }
    return Object.assign({ ok: true }, plan);
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function computeStudyGuidePlanV2(alvoRaw, budgetMin, prefs, settings, data, logRows, revisaoRows, examConfig, today) {
  if (!alvoRaw || !settings || !data) return null;
  const alvoKey = alvoRaw.toString().trim();
  if (!alvoKey) return null;

  const parts = parseAlvoParts(alvoKey);
  let area = parts.area;
  let subarea = parts.subarea;

  const statsRow = resolveStatsRow(data.statsMap, area, subarea);
  if (statsRow) {
    area = area || (statsRow.area || '').toString().trim();
    subarea = subarea || (statsRow.subarea || '').toString().trim();
  }

  const spacedRow = resolveSpacedRow(data.spacedMap, alvoKey);
  const modelRow = resolveModelRow(data.modelMap, alvoKey);
  const reviewWrapper = data.reviewMap && data.reviewMap[alvoKey] ? data.reviewMap[alvoKey] : null;
  const reviewEntry = reviewWrapper ? reviewWrapper.entry : null;

  const budgetMinutes = Math.max(0, Math.round(budgetMin || 0));

  const flashRateRaw = parseFloat(prefs.flashcardsPerMinBase);
  const flashRate = isFinite(flashRateRaw) ? clamp(flashRateRaw, 0.5, 5) : DEFAULT_SETTINGS.flashcardsPerMinBase;
  const blockTargetRaw = parseFloat(prefs.blockQuestionsTarget);
  const blockTarget = isFinite(blockTargetRaw) ? clamp(blockTargetRaw, 5, 120) : 25;
  let readShareRaw = prefs.readShare;
  if (isFinite(readShareRaw) && readShareRaw > 1) {
    readShareRaw = readShareRaw / 100;
  }
  const readShare = isFinite(readShareRaw) ? clamp(readShareRaw, 0.1, 0.6) : 0.35;

  const Smin = parseFloat(settings.Smin);
  const retentionTarget = parseFloat(settings.retentionTarget);
  const kappaInput = settings.kappaPriToDelta !== undefined ? parseFloat(settings.kappaPriToDelta) : DEFAULT_SETTINGS.kappaPriToDelta;
  const kappaPriToDelta = isFinite(kappaInput) ? kappaInput : DEFAULT_SETTINGS.kappaPriToDelta;
  const minReadSetting = settings.minD1ReadMin !== undefined ? parseFloat(settings.minD1ReadMin) : DEFAULT_SETTINGS.minD1ReadMin;
  const guideBanditEnabled = settings.banditEnabledForGuide !== undefined ? asBoolean(settings.banditEnabledForGuide) : DEFAULT_SETTINGS.banditEnabledForGuide;

  const todayDate = new Date(today || agoraEstudo_());
  todayDate.setHours(0, 0, 0, 0);
  const msPerDay = 1000 * 60 * 60 * 24;

  const useWeibull = asBoolean(settings.useWeibull);
  const weibullShape = useWeibull && modelRow && modelRow.weibull_k !== undefined
    ? (isFinite(parseFloat(modelRow.weibull_k)) ? parseFloat(modelRow.weibull_k) : 1)
    : 1;

  let estabilidade = null;
  if (spacedRow && spacedRow.estabilidade !== undefined && spacedRow.estabilidade !== '') {
    const value = parseFloat(spacedRow.estabilidade);
    if (isFinite(value)) {
      estabilidade = value;
    }
  }
  if (!isFinite(estabilidade) && modelRow && modelRow.S_atual !== undefined) {
    const value = parseFloat(modelRow.S_atual);
    if (isFinite(value)) {
      estabilidade = value;
    }
  }
  if (!isFinite(estabilidade)) {
    estabilidade = isFinite(Smin) ? Smin : DEFAULT_SETTINGS.Smin;
  }

  const tempoMedioSec = statsRow && statsRow.tempo_medio !== undefined ? parseFloat(statsRow.tempo_medio) : null;
  const tempoMedioMin = isFinite(tempoMedioSec) && tempoMedioSec > 0 ? tempoMedioSec / 60 : 1;
  const difMedia = statsRow && statsRow.dif_media !== undefined ? parseFloat(statsRow.dif_media) : 3;
  const acerto28 = statsRow && statsRow.acerto_28d !== undefined ? parseFloat(statsRow.acerto_28d) : (statsRow && statsRow.acerto_vida !== undefined ? parseFloat(statsRow.acerto_vida) : 0.65);

  const historyInfo = gatherGuideHistoryInfo(alvoKey, area, subarea, spacedRow, logRows, revisaoRows);
  const lastReviewDate = historyInfo.lastDate ? new Date(historyInfo.lastDate.getTime()) : null;
  const lapses = spacedRow && spacedRow.lapses !== undefined ? parseFloat(spacedRow.lapses) : NaN;

  let daysSinceLast = null;
  if (lastReviewDate instanceof Date && !isNaN(lastReviewDate)) {
    lastReviewDate.setHours(0, 0, 0, 0);
    daysSinceLast = Math.max(0, Math.floor((todayDate - lastReviewDate) / msPerDay));
  }

  let recallToday = null;
  if (daysSinceLast !== null && isFinite(daysSinceLast)) {
    recallToday = calcRecall(daysSinceLast, Math.max(1, estabilidade), weibullShape);
  }
  if (!isFinite(recallToday)) {
    recallToday = 0.4;
  }
  recallToday = clamp(recallToday, 0, 1);

  const modelNEff = modelRow && modelRow.n_eff !== undefined ? parseFloat(modelRow.n_eff) : NaN;
  const hasSheetHistory = !!statsRow || !!spacedRow || !!modelRow;
  const fallbackNEffBase = historyInfo.totalCount;
  const fallbackNEff = fallbackNEffBase > 0 ? fallbackNEffBase : (hasSheetHistory ? 1 : 0);
  const nEff = isFinite(modelNEff) && modelNEff >= 0 ? modelNEff : fallbackNEff;

  const hasHistoryFlag = hasSheetHistory || historyInfo.hasHistory;
  const status = hasHistoryFlag ? 'HISTORICO' : 'NOVO';
  let stage = status === 'NOVO' ? 'D1' : 'S2';
  if (status === 'HISTORICO') {
    stage = determineGuideStage(nEff, daysSinceLast, recallToday, lapses);
  }

  const totalMinutes = budgetMinutes;
  const tempoQuest = Math.max(tempoMedioMin, 0.5);

  let planToday;
  let usesBandit = false;
  let rationaleExtra = {};

  if (status === 'NOVO') {
    const minRead = isFinite(minReadSetting) ? Math.max(5, Math.round(minReadSetting)) : 15;
    let readMin = Math.round(totalMinutes * readShare);
    if (readMin < minRead && totalMinutes >= minRead) {
      readMin = minRead;
    }
    if (readMin > totalMinutes) {
      readMin = Math.max(0, Math.min(totalMinutes, minRead));
    }

    let remaining = Math.max(0, totalMinutes - readMin);
    let blockMin = Math.round(remaining * 0.45);
    if (blockMin < 20 && remaining >= 20) {
      blockMin = 20;
    }
    if (blockMin > remaining) {
      blockMin = remaining;
    }
    remaining = Math.max(0, totalMinutes - readMin - blockMin);
    let flashMin = Math.round(remaining);
    if (readMin + blockMin + flashMin !== totalMinutes) {
      const diff = totalMinutes - (readMin + blockMin + flashMin);
      flashMin = Math.max(0, flashMin + diff);
      if (flashMin < 0) {
        blockMin = Math.max(0, blockMin + flashMin);
        flashMin = 0;
      }
      if (blockMin < 0) {
        readMin = Math.max(0, readMin + blockMin);
        blockMin = 0;
      }
    }

    const difFactor = clamp(1 + 0.1 * (difMedia - 3), 0.6, 1.4);
    let acertoFactor = 1;
    if (isFinite(acerto28)) {
      if (acerto28 < 0.6) acertoFactor = 1.1;
      else if (acerto28 > 0.8) acertoFactor = 0.9;
    }
    const flashcardsRaw = flashMin > 0 ? flashRate * flashMin * difFactor * acertoFactor : 0;
    const flashcardsCreate = flashMin > 0 ? Math.round(clamp(flashcardsRaw, 20, 120)) : 0;

    let questionsNew = 0;
    let questionsEstMin = Math.round(blockMin);
    if (blockMin > 0) {
      const maxByTime = Math.max(1, Math.floor(blockMin / tempoQuest));
      questionsNew = Math.max(5, Math.round(Math.min(blockTarget, maxByTime)));
      questionsEstMin = Math.round(questionsNew * tempoQuest);
      if (questionsEstMin > blockMin) {
        questionsEstMin = Math.round(blockMin);
      }
    }

    const deltaRpp = Math.max(0, 100 * kappaPriToDelta * (1 - recallToday));
    planToday = {
      readMin: Math.round(readMin),
      flashcardsCreate,
      flashcardsReviewMin: 0,
      questionsNew,
      questionsEstMin: Math.round(Math.max(questionsEstMin, blockMin)),
      deltaRpp,
      totalMin: totalMinutes,
      rationale: {
        base: 'novo',
        stage: 'D1',
        usesBandit: false,
        cardsRate: flashRate,
        difficultyFactor: difFactor,
        accuracyAdj: acertoFactor,
        readShare
      }
    };
    rationaleExtra = planToday.rationale;
  } else {
    let reviewMin = Math.round(Math.min(20, totalMinutes * 0.15));
    if (stage === 'S3') {
      reviewMin = Math.max(reviewMin, Math.round(Math.min(30, totalMinutes * 0.25)));
    }
    if (stage === 'S1') {
      reviewMin = Math.max(reviewMin, Math.round(Math.min(20, totalMinutes * 0.2)));
    }
    reviewMin = Math.min(reviewMin, totalMinutes);

    const remainingAfterReview = Math.max(0, totalMinutes - reviewMin);
    let questionShare = 0.5;
    if (stage === 'S1') questionShare = 0.6;
    if (stage === 'S3') questionShare = 0.35;
    let questionsMin = Math.round(remainingAfterReview * questionShare);
    if (remainingAfterReview > 0 && questionsMin < 15) {
      questionsMin = Math.min(remainingAfterReview, 15);
    }
    if (questionsMin > remainingAfterReview) {
      questionsMin = remainingAfterReview;
    }

    const creationMin = Math.max(0, remainingAfterReview - questionsMin);

    const cardsErroBase = isFinite(acerto28) ? Math.round((1 - acerto28) * 40) : 30;
    const flashcardsCreate = Math.max(10, Math.min(60, cardsErroBase));

    let questionsNew = 0;
    let questionsEstMin = Math.round(questionsMin);
    if (questionsMin > 0) {
      const possible = Math.floor(questionsMin / tempoQuest);
      questionsNew = Math.max(5, possible);
      if (questionsNew <= 0 && questionsMin > 0) {
        questionsNew = Math.max(5, Math.round(questionsMin / tempoQuest));
      }
      questionsEstMin = Math.round(questionsNew * tempoQuest);
      if (questionsEstMin > remainingAfterReview) {
        const adjusted = Math.floor(remainingAfterReview / tempoQuest);
        questionsNew = Math.max(3, adjusted);
        questionsEstMin = Math.round(questionsNew * tempoQuest);
      }
    }

    const horizonDays = determineHorizonDays(todayDate, examConfig);
    const components = guideResolveEviComponents(alvoKey, settings, statsRow, spacedRow, modelRow, reviewEntry, todayDate, horizonDays);
    let deltaPerMin = 0;
    if (guideBanditEnabled && asBoolean(settings.useAdvancedPriority)) {
      const eviLCB = components && components.eviLCBPerMin !== null && components.eviLCBPerMin !== undefined ? parseFloat(components.eviLCBPerMin) : null;
      const eviMean = components && components.eviPerMinMean !== null && components.eviPerMinMean !== undefined ? parseFloat(components.eviPerMinMean) : null;
      const candidate = asBoolean(settings.useGainLCB) ? eviLCB : eviMean;
      if (isFinite(candidate) && candidate > 0) {
        deltaPerMin = candidate;
        usesBandit = true;
      }
    }
    if (!usesBandit) {
      deltaPerMin = Math.max(0, kappaPriToDelta * (1 - recallToday) / Math.max(1, totalMinutes));
    }

    const effectiveMinutes = Math.max(1, totalMinutes);
    const deltaRpp = Math.max(0, Math.round(deltaPerMin * effectiveMinutes * 1000) / 10);

    planToday = {
      readMin: 0,
      flashcardsCreate,
      flashcardsReviewMin: Math.round(reviewMin),
      questionsNew: Math.max(0, Math.round(questionsNew)),
      questionsEstMin: Math.round(Math.max(questionsEstMin, questionsMin)),
      deltaRpp,
      totalMin: totalMinutes,
      rationale: {
        base: 'historico',
        stage,
        usesBandit,
        reviewShare: reviewMin / Math.max(1, totalMinutes),
        questionShare: questionsMin / Math.max(1, totalMinutes),
        creationShare: creationMin / Math.max(1, totalMinutes),
        fallback: !usesBandit
      }
    };
    rationaleExtra = planToday.rationale;
  }

  const perMinuteGainPP = planToday && planToday.totalMin > 0 ? (planToday.deltaRpp || 0) / Math.max(1, planToday.totalMin) : 0;
  const reviewsProjection = simulateGuideReviews(estabilidade, retentionTarget, weibullShape, perMinuteGainPP, planToday.totalMin, todayDate, spacedRow);

  return {
    alvo: alvoKey,
    area,
    subarea,
    status,
    stage,
    diagnostics: {
      S: estabilidade,
      Rhoje: recallToday,
      tempoMedio: tempoMedioMin,
      acerto_28d: acerto28,
      difMedia,
      n_eff: nEff
    },
    planToday,
    nextReviews: reviewsProjection.nextReviews,
    totalDeltaRpp7d: reviewsProjection.total7d,
    totalDeltaRpp28d: reviewsProjection.total28d,
    rationale: rationaleExtra
  };
}

function resolveStatsRow(statsMap, area, subarea) {
  if (!statsMap) return null;
  const key = `${(area || '').toString().trim()}::${(subarea || '').toString().trim()}`;
  if (statsMap[key]) return statsMap[key];
  const lower = key.toLowerCase();
  const matchKey = Object.keys(statsMap).find(k => k && k.toLowerCase() === lower);
  return matchKey ? statsMap[matchKey] : null;
}

function resolveSpacedRow(spacedMap, alvoKey) {
  if (!spacedMap) return null;
  if (spacedMap[alvoKey]) return spacedMap[alvoKey];
  const lower = alvoKey.toLowerCase();
  const matchKey = Object.keys(spacedMap).find(k => k && k.toLowerCase() === lower);
  return matchKey ? spacedMap[matchKey] : null;
}

function resolveModelRow(modelMap, alvoKey) {
  if (!modelMap) return null;
  if (modelMap[alvoKey]) return modelMap[alvoKey];
  const lower = alvoKey.toLowerCase();
  const matchKey = Object.keys(modelMap).find(k => k && k.toLowerCase() === lower);
  return matchKey ? modelMap[matchKey] : null;
}

function determineGuideStage(nEff, daysSinceLast, recallToday, lapses) {
  const eff = isFinite(nEff) ? nEff : 0;
  const days = isFinite(daysSinceLast) ? daysSinceLast : null;
  const recall = isFinite(recallToday) ? recallToday : 0.5;
  const laps = isFinite(lapses) ? lapses : 0;
  if (eff < 10 || (days !== null && days <= 7)) {
    return 'S1';
  }
  if (eff > 30 && recall >= 0.75 && laps <= 3) {
    return 'S3';
  }
  return 'S2';
}

function gatherGuideHistoryInfo(alvoKey, area, subarea, spacedRow, logRows, revisaoRows) {
  const info = {
    hasHistory: false,
    totalCount: 0,
    lastDate: null
  };

  const normalizedArea = (area || '').toString().trim().toLowerCase();
  const normalizedSub = (subarea || '').toString().trim().toLowerCase();

  const updateDate = (date) => {
    if (!date || !(date instanceof Date) || isNaN(date)) return;
    if (!info.lastDate || date > info.lastDate) {
      info.lastDate = new Date(date.getTime());
    }
  };

  if (spacedRow) {
    info.hasHistory = true;
    if (spacedRow.ultimaRevisao) {
      const ultima = parseSheetDate(spacedRow.ultimaRevisao);
      if (ultima) updateDate(ultima);
    }
  }

  if (revisaoRows && revisaoRows.length) {
    revisaoRows.forEach(row => {
      if (!row) return;
      const alvoRow = (row.alvo || '').toString().trim().toLowerCase();
      if (alvoRow && alvoRow === alvoKey.toLowerCase()) {
        info.hasHistory = true;
        info.totalCount += 1;
        const data = parseSheetDate(row.data);
        if (data) updateDate(data);
        return;
      }
      if (!normalizedArea && !normalizedSub) return;
      const parts = parseAlvoParts(row.alvo || '');
      const areaMatch = parts.area && parts.area.toLowerCase() === normalizedArea;
      const subMatch = parts.subarea && parts.subarea.toLowerCase() === normalizedSub;
      if ((normalizedArea && areaMatch) || (normalizedSub && subMatch)) {
        info.hasHistory = true;
        info.totalCount += 1;
        const data = parseSheetDate(row.data);
        if (data) updateDate(data);
      }
    });
  }

  if (logRows && logRows.length) {
    logRows.forEach(row => {
      if (!row) return;
      const areaRow = (row.area || '').toString().trim().toLowerCase();
      const subRow = (row.subarea || '').toString().trim().toLowerCase();
      if ((normalizedArea && areaRow === normalizedArea) && (normalizedSub && subRow === normalizedSub)) {
        info.hasHistory = true;
        info.totalCount += 1;
        const data = parseSheetDate(row.data);
        if (data) updateDate(data);
      }
    });
  }

  if (!info.hasHistory && info.totalCount > 0) {
    info.hasHistory = true;
  }

  if (info.totalCount === 0 && info.hasHistory) {
    info.totalCount = 1;
  }

  if (!info.hasHistory) {
    info.totalCount = 0;
  }

  return info;
}

function guideResolveEviComponents(alvoKey, settings, statsRow, spacedRow, modelRow, reviewEntry, today, horizonDays) {
  if (reviewEntry && reviewEntry.components) {
    return {
      eviLCBPerMin: reviewEntry.components.eviPerMin !== undefined ? reviewEntry.components.eviPerMin : null,
      eviPerMinMean: reviewEntry.components.eviPerMinMean !== undefined ? reviewEntry.components.eviPerMinMean : null
    };
  }

  const pseudo = spacedRow ? Object.assign({}, spacedRow) : { alvo: alvoKey };
  if (!pseudo.alvo) pseudo.alvo = alvoKey;
  if (pseudo.estabilidade === undefined || pseudo.estabilidade === '') {
    const SfromModel = modelRow && modelRow.S_atual !== undefined ? parseFloat(modelRow.S_atual) : null;
    pseudo.estabilidade = isFinite(SfromModel) ? SfromModel : settings.Smin;
  }
  if (!pseudo.ultimaRevisao && modelRow && modelRow.ultima_atualizacao) {
    pseudo.ultimaRevisao = modelRow.ultima_atualizacao;
  }

  const extras = {
    modelRow: modelRow || null,
    horizonDays: horizonDays,
    residualValue: null,
    surpriseLambda: settings.lambdaSurprise,
    coverage7d: 0,
    meta7d: settings.coverageTarget7d !== undefined ? parseFloat(settings.coverageTarget7d) : 0
  };

  const result = calculatePriorityForRow(pseudo, statsRow || null, settings, today, extras);
  if (result && result.components) {
    return {
      eviLCBPerMin: result.components.eviPerMin !== undefined ? result.components.eviPerMin : null,
      eviPerMinMean: result.components.eviPerMinMean !== undefined ? result.components.eviPerMinMean : null
    };
  }
  return {
    eviLCBPerMin: null,
    eviPerMinMean: null
  };
}

function simulateGuideReviews(S, retentionTarget, weibullK, deltaPerMinPP, totalMinutes, today, spacedRow) {
  let baseS = isFinite(S) && S > 0 ? S : DEFAULT_SETTINGS.Smin;
  const meta = isFinite(retentionTarget) && retentionTarget > 0 ? retentionTarget : DEFAULT_SETTINGS.retentionTarget;
  const shape = isFinite(weibullK) && weibullK > 0 ? weibullK : 1;
  const basePerMin = isFinite(deltaPerMinPP) ? Math.max(0, deltaPerMinPP) : 0;
  const msPerDay = 1000 * 60 * 60 * 24;
  let firstInterval = calcOptimalInterval(baseS, meta, shape);

  if (spacedRow && spacedRow.proximaRevisao) {
    const proxima = parseSheetDate(spacedRow.proximaRevisao);
    if (proxima) {
      const offset = Math.max(1, Math.round((proxima - today) / msPerDay));
      firstInterval = Math.max(1, offset);
    }
  }

  let firstOffset = isFinite(firstInterval) ? Math.round(firstInterval) : 2;
  if (!isFinite(firstOffset) || firstOffset <= 0) {
    firstOffset = 2;
  }

  const offsets = [
    firstOffset,
    Math.max(firstOffset + 3, Math.round(firstOffset * 2)),
    Math.max(firstOffset + 7, Math.round(firstOffset * 1.5))
  ];

  const uniqueOffsets = [];
  offsets.forEach(off => {
    const val = Math.max(1, Math.round(off));
    if (uniqueOffsets.indexOf(val) === -1) {
      uniqueOffsets.push(val);
    }
  });

  const nextReviews = [];
  let total7d = 0;
  let total28d = 0;
  uniqueOffsets.slice(0, 3).forEach((offset, idx) => {
    const estMin = offset <= 3 ? 15 : 20;
    const tipo = offset <= 3 ? 'curta' : 'media';
    const decay = Math.pow(0.85, idx);
    const delta = Math.max(0, Math.round(basePerMin * estMin * decay * 10) / 10);
    if (offset <= 7) total7d += delta;
    if (offset <= 28) total28d += delta;
    nextReviews.push({ diaOffset: offset, tipo, estMin, deltaRpp: delta });
  });

  return {
    nextReviews,
    total7d,
    total28d
  };
}

function apiWeeklyPlan(params) {
  try {
    const settings = apiGetSettings();
    const config = params || {};

    if (!asBoolean(settings.useBanditPlanner)) {
      return { ok: false, disabled: true };
    }

    const planningSettings = applyPlanningModeAdjustments(Object.assign({}, settings), config.mode);
    const useAdvanced = asBoolean(planningSettings.useAdvancedPriority);
    const budgetInput = parseFloat(config.budgetPerDayMin);
    const budgetPerDay = isFinite(budgetInput) && budgetInput > 0 ? budgetInput : 0;
    const roundInput = parseFloat(config.roundTo);
    const roundTo = isFinite(roundInput) && roundInput > 0 ? Math.max(1, Math.round(roundInput)) : 5;
    const maxTargetsInput = parseInt(config.maxTargets, 10);
    const maxTargets = isFinite(maxTargetsInput) && maxTargetsInput > 0 ? maxTargetsInput : 12;
    const kappaInput = planningSettings.kappaPriToDelta !== undefined && planningSettings.kappaPriToDelta !== ''
      ? parseFloat(planningSettings.kappaPriToDelta)
      : DEFAULT_SETTINGS.kappaPriToDelta;
    const kappaPriToDelta = isFinite(kappaInput) ? kappaInput : DEFAULT_SETTINGS.kappaPriToDelta;

    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);

    const gather = gatherReviewCandidates(planningSettings, hoje);
    const todayList = gather.reviewList || [];
    const upcomingList = gather.upcomingList || [];
    const reviewList = todayList.concat(upcomingList);
    const statsData = readSheetData(SHEET_NAMES.STATS);
    const statsMap = {};
    statsData.forEach(row => {
      if (!row) return;
      const key = `${row.area}::${row.subarea}`;
      statsMap[key] = row;
    });

    const candidates = reviewList.map((entry, idx) => createPlannerItem(entry, statsMap, planningSettings, idx)).filter(Boolean);
    if (candidates.length === 0) {
      return {
        ok: true,
        mode: useAdvanced ? 'advanced' : 'classic',
        budgetPerDay: budgetPerDay,
        days: [],
        carryOver: []
      };
    }

    candidates.forEach(item => {
      const due = item.dueDate instanceof Date ? item.dueDate : (item.dueDate ? parseSheetDate(item.dueDate) : null);
      if (due instanceof Date && !isNaN(due)) {
        due.setHours(0, 0, 0, 0);
        item.dueDate = due;
      } else {
        item.dueDate = null;
      }
      item._assigned = false;
    });

    candidates.sort((a, b) => {
      const dueA = a.dueDate instanceof Date ? a.dueDate.getTime() : Number.MAX_SAFE_INTEGER;
      const dueB = b.dueDate instanceof Date ? b.dueDate.getTime() : Number.MAX_SAFE_INTEGER;
      if (dueA !== dueB) return dueA - dueB;
      return (b.prioridade || 0) - (a.prioridade || 0);
    });

    const days = [];
    const msPerDay = 24 * 60 * 60 * 1000;
    for (let offset = 0; offset < 7; offset++) {
      const currentDate = new Date(hoje.getTime() + offset * msPerDay);
      const available = candidates.filter(item => !item._assigned && (item.dueDate === null || item.dueDate <= currentDate));
      let selection = available.slice();
      if (selection.length > maxTargets) {
        selection = selection.slice(0, maxTargets);
      }

      if (selection.length === 0) {
        // Mantém o planejamento sincronizado com o calendário: se não há itens vencidos
        // ou agendados para este dia, registramos o dia vazio em vez de antecipar alvos futuros.
        days.push({
          dateISO: currentDate.toISOString(),
          date: formatDateDDMMYYYY(currentDate),
          allocatedMin: 0,
          totalDeltaRpp: 0,
          targets: [],
          areas: [],
          fallbackToPriority: false
        });
        continue;
      }

      const planInputs = selection.map(item => Object.assign({}, item));
      const dayPlan = buildProportionalPlan(planInputs, {
        budgetMin: budgetPerDay,
        roundTo,
        useAdvanced,
        kappaPriToDelta
      }, planningSettings);

      dayPlan.targets.forEach(target => {
        if (!target || !target.alvo) return;
        if ((target.allocMin || 0) <= 0) return;
        const original = candidates.find(item => !item._assigned && item.alvo === target.alvo);
        if (original) {
          original._assigned = true;
        }
      });

      const areaAgg = {};
      (dayPlan.targets || []).forEach(target => {
        const alloc = target.allocMin || 0;
        if (alloc <= 0) return;
        const delta = target.deltaRpp || 0;
        const key = target.area || 'Sem área';
        if (!areaAgg[key]) {
          areaAgg[key] = { area: key, allocMin: 0, deltaRpp: 0 };
        }
        areaAgg[key].allocMin += alloc;
        areaAgg[key].deltaRpp += delta;
      });

      const areas = Object.keys(areaAgg).map(key => ({
        area: key,
        allocMin: Math.round(areaAgg[key].allocMin),
        deltaRpp: Math.round(areaAgg[key].deltaRpp * 10) / 10
      })).sort((a, b) => (b.allocMin || 0) - (a.allocMin || 0));

      days.push({
        dateISO: currentDate.toISOString(),
        date: formatDateDDMMYYYY(currentDate),
        allocatedMin: Math.round(dayPlan.totalAlloc),
        totalDeltaRpp: dayPlan.totalDelta,
        targets: dayPlan.targets,
        areas,
        fallbackToPriority: dayPlan.fallback
      });
    }

    const carryOver = candidates
      .filter(item => !item._assigned)
      .map(item => ({
        alvo: item.alvo,
        area: item.area,
        prioridade: item.prioridade,
        dueDate: item.dueDate instanceof Date ? formatDateDDMMYYYY(item.dueDate) : '',
        score: useAdvanced ? item.scoreAdvanced : item.scoreClassic
      }));

    return {
      ok: true,
      mode: useAdvanced ? 'advanced' : 'classic',
      budgetPerDay: budgetPerDay,
      days,
      carryOver
    };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function debugSpaced() {
  try {
    const spaced = readSheetData(SHEET_NAMES.SPACED);
    const modelRows = readSheetData(SHEET_NAMES.MODEL);
    const modelMap = {};
    modelRows.forEach(row => {
      if (row && row.alvo) {
        modelMap[row.alvo] = row;
      }
    });
    Logger.log('Total de registros em SPACED: ' + spaced.length);
    
    if (spaced.length > 0) {
      Logger.log('Primeiro registro: ' + JSON.stringify(spaced[0]));
      Logger.log('Colunas: ' + Object.keys(spaced[0]).join(', '));
    }
    
    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);
    
    spaced.forEach((item, idx) => {
      Logger.log(`\n--- Item ${idx} ---`);
      Logger.log('Alvo: ' + item.alvo);
      Logger.log('Próxima revisão: ' + item.proximaRevisao);
      Logger.log('Estabilidade: ' + item.estabilidade);
      
      if (item.proximaRevisao) {
        const proxRev = parseSheetDate(item.proximaRevisao);
        if (proxRev) {
          Logger.log('Próxima revisão (processada): ' + proxRev);
          Logger.log('Hoje: ' + hoje);
          Logger.log('Está vencido? ' + (proxRev <= hoje));
        }
      }
    });
    
    return 'Ver logs';
  } catch (e) {
    Logger.log('Erro: ' + errorToString(e));
    return errorToString(e);
  }
}

function apiGetDayDetails(dateISO) {
  try {
    if (!dateISO) {
      return { ok: false, error: 'Data inválida' };
    }

    const timezone = Session.getScriptTimeZone();
    let targetDate = parseIsoDateToLocal(dateISO);
    if (!targetDate) {
      const fallback = new Date(dateISO);
      if (!(fallback instanceof Date) || isNaN(fallback)) {
        return { ok: false, error: 'Data inválida' };
      }
      fallback.setHours(0, 0, 0, 0);
      targetDate = fallback;
    }
    const targetKeyDisplay = formatDateDDMMYYYY(targetDate);

    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const statsData = readSheetData(SHEET_NAMES.STATS);
    const logData = readSheetData(SHEET_NAMES.LOG);

    const makeKey = function(area, subarea) {
      const safeArea = area ? area.toString().trim() : '';
      const safeSub = subarea ? subarea.toString().trim() : '';
      return `${safeArea}::${safeSub}`;
    };

    const statsMap = {};
    statsData.forEach(function(row) {
      const key = makeKey(row.area, row.subarea);
      statsMap[key] = row;
    });

    const logsMap = {};
    logData.forEach(function(entry) {
      const key = makeKey(entry.area, entry.subarea);
      const rawDate = entry.data;
      let dateKey = '';
      const parsed = parseSheetDate(rawDate);
      if (parsed) {
        dateKey = formatDateDDMMYYYY(parsed);
      }

      if (!logsMap[key]) {
        logsMap[key] = [];
      }

      const total = Number(entry.total) || 0;
      const acertos = Number(entry.acertos) || 0;
      const pct = total > 0 ? (acertos / total) * 100 : null;

      logsMap[key].push({
        data: dateKey,
        total: total,
        acertos: acertos,
        acertoPct: pct
      });
    });

    Object.keys(logsMap).forEach(function(key) {
      logsMap[key].sort(function(a, b) {
        const dateA = parseSheetDate(a.data) || new Date(0);
        const dateB = parseSheetDate(b.data) || new Date(0);
        return dateB - dateA;
      });
    });

    const details = [];

    spacedData.forEach(function(item) {
      if (!item || !item.proximaRevisao) return;

      let prox = item.proximaRevisao;
      let proxDate = parseSheetDate(prox);
      if (!proxDate) {
        return;
      }
      if (proxDate.getTime() !== targetDate.getTime()) return;

      const alvo = item.alvo || '';
      const partes = alvo.split('::');
      const area = (item.area || partes[0] || '').toString().trim();
      const subarea = (item.subarea || partes[1] || '').toString().trim();
      const key = makeKey(area, subarea);

      const statsRow = statsMap[key] || null;
      const history = logsMap[key] || [];

      let ultimaRevisao = '';
      if (item.ultimaRevisao) {
        ultimaRevisao = formatDateDDMMYYYY(item.ultimaRevisao);
      }

      const detalhe = {
        alvo: alvo,
        area: area,
        subarea: subarea,
        prioridade: item.prioridade !== undefined ? Number(item.prioridade) : null,
        estabilidade: item.estabilidade !== undefined ? Number(item.estabilidade) : null,
        proximaRevisao: formatDateDDMMYYYY(proxDate),
        ultimaRevisao: ultimaRevisao,
        lapses: item.lapses !== undefined ? Number(item.lapses) : 0,
        history: history,
        stats: statsRow
          ? {
              acerto_28d: statsRow.acerto_28d !== undefined ? Number(statsRow.acerto_28d) : null,
              acerto_vida: statsRow.acerto_vida !== undefined ? Number(statsRow.acerto_vida) : null,
              total_blocos: statsRow.total_blocos !== undefined ? Number(statsRow.total_blocos) : null
            }
          : null
      };

      details.push(detalhe);
    });

    details.sort(function(a, b) {
      const pA = isNaN(a.prioridade) ? -Infinity : a.prioridade;
      const pB = isNaN(b.prioridade) ? -Infinity : b.prioridade;
      return pB - pA;
    });

    const formattedDetails = details.map(function(detail) {
      const history = Array.isArray(detail.history)
        ? detail.history.map(function(entry) {
            const parsedDate = parseSheetDate(entry.data);
            const formattedDate = formatDateDDMMYYYY(parsedDate || entry.data);
            return {
              data: formattedDate || (entry.data || ''),
              total: entry.total,
              acertos: entry.acertos,
              acertoPct: entry.acertoPct
            };
          })
        : [];

      return Object.assign({}, detail, { history: history });
    });

    return { ok: true, date: targetKeyDisplay, revisoes: formattedDetails };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

function setReviewHojeStatus(alvo, feito) {
  if (!alvo) return false;
  const sheet = getOrCreateSheet(SHEET_NAMES.REVER_HOJE, HEADERS.REVER_HOJE);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return false;

  const alvoIdx = HEADERS.REVER_HOJE.indexOf('alvo');
  const feitoIdx = HEADERS.REVER_HOJE.indexOf('feito');
  if (alvoIdx < 0 || feitoIdx < 0) return false;

  const range = sheet.getRange(2, 1, lastRow - 1, HEADERS.REVER_HOJE.length);
  const values = range.getValues();
  let updated = false;

  for (let i = 0; i < values.length; i++) {
    const rowAlvo = values[i][alvoIdx];
    if (rowAlvo && rowAlvo.toString().trim() === alvo) {
      // Marca ou desmarca o alvo como concluído diretamente em REVER_HOJE.
      values[i][feitoIdx] = feito ? 'TRUE' : '';
      updated = true;
    }
  }

  if (updated) {
    range.setValues(values);
  }

  return updated;
}

function apiApplyReviewDone(payload) {
  try {
    // Endpoint de conclusão de revisão protegido por try/catch para evitar respostas indefinidas.
    if (!payload || !payload.alvo) {
      return { ok: false, error: 'Alvo obrigatório.' };
    }

    const alvo = payload.alvo.toString().trim();
    if (!alvo) {
      return { ok: false, error: 'Alvo inválido.' };
    }

    if (payload.undo === true) {
      const undone = setReviewHojeStatus(alvo, false);
      SpreadsheetApp.flush();
      return { ok: true, alvo, undone: true, recomputeHint: true, updated: undone };
    }

    const total = Number(payload.total);
    const acertos = Number(payload.acertos);
    if (!isFinite(total) || total <= 0) {
      return { ok: false, error: 'Total de questões inválido.' };
    }
    if (!isFinite(acertos) || acertos < 0 || acertos > total) {
      return { ok: false, error: 'Quantidade de acertos inválida.' };
    }

    const tempoSegRaw = payload.tempoSeg !== undefined ? Number(payload.tempoSeg) : 0;
    const tempoSeg = isFinite(tempoSegRaw) && tempoSegRaw >= 0 ? tempoSegRaw : 0;
    let difPercebida = payload.difPercebida !== undefined ? Number(payload.difPercebida) : 3;
    if (!isFinite(difPercebida)) difPercebida = 3;
    difPercebida = clamp(Math.round(difPercebida), 1, 5);

    let area = (payload.area || '').toString().trim();
    let subarea = (payload.subarea || '').toString().trim();
    if (!area || !subarea) {
      const parts = parseAlvoParts(alvo);
      if (!area) area = parts.area;
      if (!subarea) subarea = parts.subarea;
    }

    const reviewPayload = {
      alvo,
      area,
      subarea,
      total,
      acertos,
      tempoSeg,
      difPercebida,
      flags: payload.flags || '',
      obs: payload.obs || '',
      tipo: payload.tipo === 'rememoracao_ativa' ? 'rememoracao_ativa' : 'questoes',
      metaOverride: payload.metaOverride,
      p_prev: payload.p_prev,
      tDias: payload.tDias
    };

    const logResult = apiLogReviewOutcome(reviewPayload);
    if (!logResult || !logResult.ok) {
      return {
        ok: false,
        error: logResult && logResult.error ? logResult.error : 'Erro ao registrar revisão.'
      };
    }

    const marked = setReviewHojeStatus(alvo, true);
    SpreadsheetApp.flush();
    return { ok: true, alvo, recomputeHint: true, marked, avaliacao: logResult.avaliacao || null };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

// ============================================================================
// API: CALENDÁRIO DE REVISÕES
// ============================================================================

function apiGetReviewCalendar(days) {
  try {
    days = days || 7;
    const spaced = readSheetData(SHEET_NAMES.SPACED);
    const modelData = readSheetData(SHEET_NAMES.MODEL);
    const modelMap = {};
    modelData.forEach(row => {
      if (row && row.alvo) {
        modelMap[row.alvo] = row;
      }
    });
    const hoje = agoraEstudo_();
    hoje.setHours(0, 0, 0, 0);

    const calendar = {};

    for (let i = 0; i < days; i++) {
      const date = new Date(hoje);
      date.setDate(date.getDate() + i);
      const dateStr = formatDateDDMMYYYY(date);
      calendar[dateStr] = 0;
    }

    spaced.forEach(item => {
      const proxRevisao = parseSheetDate(item.proximaRevisao);
      if (!proxRevisao) return;
      // Evita contar alvos congelados no calendário de revisões
      if (isTargetHidden(item, modelMap[item.alvo])) return;
      const dateStr = formatDateDDMMYYYY(proxRevisao);

      if (calendar[dateStr] !== undefined) {
        calendar[dateStr]++;
      }
    });
    
    const result = Object.keys(calendar).map(date => ({
      data: date,
      quantidade: calendar[date]
    }));
    
    return { ok: true, data: result };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  }
}

// ============================================================================
// API: REGISTRAR DESFECHO DE REVISÃO
// ============================================================================

function apiLogReviewOutcome(payload) {
  const lock = LockService.getScriptLock();
  const acquired = lock.tryLock(30000);
  if (!acquired) {
    return { ok: false, error: 'Não foi possível obter lock para registrar revisão.' };
  }

  try {
    const settings = apiGetSettings();
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const hoje = agoraEstudo_();
    const hojeSemHora = new Date(hoje);
    hojeSemHora.setHours(0, 0, 0, 0);

    let alvo = (payload.alvo || '').trim();
    let area = (payload.area || '').trim();
    let subarea = (payload.subarea || '').trim();

    if (!alvo && area && subarea) {
      alvo = `${area}::${subarea}`;
    }

    if (alvo && (!area || !subarea)) {
      const parts = parseAlvoParts(alvo);
      if (!area) area = parts.area;
      if (!subarea) subarea = parts.subarea;
    }

    if (!alvo) {
      throw new Error('Informe o alvo (Área::Subárea) da revisão.');
    }
    if (!area || !subarea) {
      throw new Error('Área e subárea são obrigatórias para registrar a revisão.');
    }

    const total = parseInt(payload.total, 10);
    const acertos = parseInt(payload.acertos, 10);

    if (!isFinite(total) || total <= 0) {
      throw new Error('Total de questões deve ser maior que zero.');
    }
    if (!isFinite(acertos) || acertos < 0) {
      throw new Error('Quantidade de acertos inválida.');
    }
    if (acertos > total) {
      throw new Error('Acertos não podem exceder o total de questões.');
    }

    const tempoSegRaw = parseFloat(payload.tempoSeg);
    const tempoSeg = isFinite(tempoSegRaw) && tempoSegRaw >= 0 ? tempoSegRaw : 0;

    let difPercebida = parseInt(payload.difPercebida, 10);
    if (!isFinite(difPercebida)) difPercebida = 3;
    difPercebida = clamp(difPercebida, 1, 5);

    const flags = payload.flags || '';
    const obs = payload.obs || '';
    const hasPprev = payload.p_prev !== undefined && payload.p_prev !== null && payload.p_prev !== '';
    const pPrev = hasPprev ? parseFloat(payload.p_prev) : '';

    const metaOverride = parseFloat(payload.metaOverride);
    let metaUsada = isFinite(metaOverride) && metaOverride > 0 && metaOverride < 1
      ? metaOverride
      : settings.retentionTarget;
    metaUsada = clamp(metaUsada, 0.01, 0.99);

    const useWeibull = asBoolean(settings.useWeibull);

    const spacedSheet = getOrCreateSheet(SHEET_NAMES.SPACED, HEADERS.SPACED);
    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const spacedIdx = spacedData.findIndex(row => row.alvo === alvo);
    const spacedRow = spacedIdx >= 0 ? spacedData[spacedIdx] : null;
    const baseEstabilidade = spacedRow ? parseFloat(spacedRow.estabilidade) : NaN;
    const estabilidadeAnterior = isFinite(baseEstabilidade) && baseEstabilidade > 0 ? baseEstabilidade : settings.Smin;
    const weibullKBefore = useWeibull ? getWeibullShape(area, settings) : 1;

    let tDias = parseFloat(payload.tDias);
    if (!isFinite(tDias) || tDias <= 0) {
      if (spacedRow && spacedRow.ultimaRevisao) {
        const ultima = parseSheetDate(spacedRow.ultimaRevisao);
        if (ultima) {
          tDias = Math.max(1, Math.floor((hojeSemHora - ultima) / (1000 * 60 * 60 * 24)));
        }
      }
    }
    if (!isFinite(tDias) || tDias <= 0) {
      const baseS = spacedRow ? (parseFloat(spacedRow.estabilidade) || settings.Smin) : settings.Smin;
      const estimativa = calcOptimalInterval(baseS, metaUsada, weibullKBefore);
      tDias = Math.max(1, Math.round(estimativa));
    }

    const acertouPredominante = total > 0 ? (acertos / total) >= 0.5 : false;

    // Previsão do modelo para ESTE bloco, gravada no servidor.
    // Antes dependia do frontend mandar p_prev de volta — e ele nunca mandava:
    // 206 das 339 linhas históricas ficaram sem previsão, o que tornava a
    // calibração impossível de medir. Agora é calculada aqui, com o estado do
    // modelo ANTES da atualização (que é o que caracteriza uma previsão).
    const pPrevFinal = hasPprev && isFinite(pPrev)
      ? pPrev
      : predictedAccuracy(tDias, estabilidadeAnterior, weibullKBefore, settings);

    garantirColunaTipoRevisaoLog();
    getOrCreateSheet(SHEET_NAMES.LOG, HEADERS.LOG);
    const tipoRevisao = payload.tipo === 'rememoracao_ativa' ? 'rememoracao_ativa' : 'questoes';

    writeSheetRow(SHEET_NAMES.REVISAO_LOG, [
      hoje,
      alvo,
      tDias,
      metaUsada,
      pPrevFinal,
      acertouPredominante ? 1 : 0,
      tempoSeg,
      difPercebida,
      flags,
      obs,
      total,
      acertos,
      tipoRevisao
    ]);

    // O espelho no LOG alimenta STATS/volume de questões. Rememoração não é
    // questão, então não espelha.
    if (tipoRevisao !== 'rememoracao_ativa') {
      const uid = Utilities.getUuid();
      writeSheetRow(SHEET_NAMES.LOG, [
        hoje,
        area,
        subarea,
        total,
        acertos,
        tempoSeg,
        difPercebida,
        flags,
        obs,
        uid
      ]);
    }

    const modelSheet = getOrCreateSheet(SHEET_NAMES.MODEL, HEADERS.MODEL);
    const modelData = readSheetData(SHEET_NAMES.MODEL);
    let modelIdx = modelData.findIndex(row => row.alvo === alvo);
    const existingModelRow = modelIdx >= 0 ? modelData[modelIdx] : null;
    let theta0;
    let theta1;
    let theta2;

    let sigmaAtual = 0.2;
    let nEffAtual = 0;
    let rlsState = null;

    if (existingModelRow) {
      const modelRow = existingModelRow;
      theta0 = parseFloat(modelRow.theta0);
      theta1 = parseFloat(modelRow.theta1);
      theta2 = parseFloat(modelRow.theta2);
      const sigmaSheet = parseFloat(modelRow.sigma);
      const nEffSheet = parseFloat(modelRow.n_eff);
      if (!isNaN(sigmaSheet) && sigmaSheet > 0) {
        sigmaAtual = sigmaSheet;
      }
      if (!isNaN(nEffSheet) && nEffSheet >= 0) {
        nEffAtual = nEffSheet;
      }
      if (asBoolean(settings.useRLSKalman)) {
        rlsState = ensureRlsState(alvo, 3, settings);
      }
    } else {
      theta0 = Math.log(settings.Smin);
      theta1 = 0;
      theta2 = 0;
      if (asBoolean(settings.useRLSKalman)) {
        rlsState = ensureRlsState(alvo, 3, settings);
      }
    }

    const statsData = readSheetData(SHEET_NAMES.STATS);
    const statsRow = statsData.find(row => `${row.area}::${row.subarea}` === alvo);
    let competencia = 0.5;
    if (statsRow) {
      const acc28 = parseFloat(statsRow.acerto_28d);
      const accVida = parseFloat(statsRow.acerto_vida);
      if (isFinite(acc28) && acc28 > 0) {
        competencia = acc28;
      } else if (isFinite(accVida) && accVida > 0) {
        competencia = accVida;
      }
    }
    competencia = clamp(competencia, 0, 1);

    const difNorm = clamp((difPercebida - 1) / 4, 0, 1);
    const x = [1, competencia, difNorm];

    // Intervalo que estava AGENDADO para este alvo: da última revisão até a
    // próxima marcada no SPACED. É contra ele que se mede atraso.
    // Antes usava calcOptimalInterval(S) — o intervalo IDEAL do modelo —, e
    // tudo que foi agendado acima do ideal parecia atraso: o piso Imin, a sonda
    // de crescimento e as folgas. Com Imin=5 e ideal de ~1,5 dia, uma revisão
    // feita no dia certo era tratada como 3x atrasada: o treino comprimia o
    // intervalo real e o cap de atraso esmagava o próximo para 1 dia, que o Imin
    // devolvia para 5 — o alvo ficava preso no piso para sempre.
    const intervaloAgendado = (function() {
      if (!spacedRow) return NaN;
      const ultimaAg = parseSheetDate(spacedRow.ultimaRevisao);
      const proximaAg = parseSheetDate(spacedRow.proximaRevisao);
      if (!ultimaAg || !proximaAg) return NaN;
      const dias = Math.round((proximaAg - ultimaAg) / (1000 * 60 * 60 * 24));
      return dias > 0 ? dias : NaN;
    })();
    const intervaloAlvoOnline = isFinite(intervaloAgendado)
      ? intervaloAgendado
      : (isFinite(estabilidadeAnterior) && estabilidadeAnterior > 0
        ? calcOptimalInterval(estabilidadeAnterior, metaUsada, weibullKBefore)
        : tDias);

    // Comprime o tDias efetivo quando há atraso (evita superestimar S)
    const overdueAlphaOnline = isFinite(settings.overdueAlpha) ? settings.overdueAlpha : 0.3;
    const safeTDias = Math.max(
      calcEffectiveTDias(tDias, intervaloAlvoOnline, overdueAlphaOnline),
      0.25
    );

    const S_obs = Math.max(
      computeBlendedSObs(safeTDias, metaUsada, weibullKBefore, acertos, total, settings, settings.Smin / 4),
      settings.Smin / 4
    );
    const lnS_obs = Math.log(S_obs);

    const learningResult = performLearningStep(alvo, [theta0, theta1, theta2], x, lnS_obs, settings, {
      total,
      sigma2: sigmaAtual * sigmaAtual,
      nEff: nEffAtual,
      state: rlsState
    });

    theta0 = learningResult.theta[0];
    theta1 = learningResult.theta[1];
    theta2 = learningResult.theta[2];
    // Sucesso nunca reduz a estabilidade já comprovada; só um lapso reduz.
    // Piso de estabilidade só protege quando o bloco atingiu a meta; abaixo dela
    // o RLS pode baixar o S (ver atingiuMeta).
    const S_pred = applySuccessFloor(learningResult.S_pred, estabilidadeAnterior,
      atingiuMeta(acertos, total, metaUsada, acertouPredominante ? 1 : 0));
    sigmaAtual = Math.sqrt(Math.max(1e-6, learningResult.sigma2));
    nEffAtual = learningResult.nEff;
    if (asBoolean(settings.useRLSKalman) && learningResult.state) {
      persistRlsState(alvo, learningResult.state);
    }

    if (useWeibull) {
      const sampleK = estimateWeibullSample(safeTDias, metaUsada, Math.max(1, estabilidadeAnterior));
      if (sampleK) {
        updateWeibullShape(area, sampleK, settings);
      }
    }

    const weibullKAfter = useWeibull ? getWeibullShape(area, settings) : 1;
    let I = calcOptimalInterval(S_pred, metaUsada, weibullKAfter);
    if (!isFinite(I)) {
      I = settings.Imin;
    }

    // Cap de intervalo para revisões atrasadas: força período de reforço
    const acertoRateOnline = total > 0 ? (acertos / total) : 0.5;
    const overdueCapFactorOnline = isFinite(settings.overdueCapFactor) ? settings.overdueCapFactor : 0.6;
    I = applyOverdueCap(I, tDias, intervaloAlvoOnline, acertoRateOnline, overdueCapFactorOnline, total);

    // Sonda de crescimento: com uma sequência de acertos, testa um intervalo
    // um pouco maior do que o modelo sugeriria, pra gerar evidência real de
    // que o alvo aguenta mais espaçamento (sem isso o modelo nunca teria como
    // "descobrir" isso sozinho).
    const revisaoLogHistorico = readSheetData(SHEET_NAMES.REVISAO_LOG)
      .filter(row => row && row.alvo === alvo)
      .sort((a, b) => (parseSheetDate(a.data) || new Date(0)) - (parseSheetDate(b.data) || new Date(0)));
    const streakAtual = computeSuccessStreak(revisaoLogHistorico);
    I = applyGrowthProbe(I, streakAtual, settings);

    // Usa teto para evitar estagnar no mesmo intervalo por arredondamento para baixo.
    // Ex.: 2.1 dia deve virar 3 (não 2) para permitir progressão do espaçamento.
    I = applyCapI(Math.ceil(I), settings.Imin, settings.Imax);

    const proximaRevisao = new Date(hojeSemHora);
    proximaRevisao.setDate(proximaRevisao.getDate() + I);
    // Caiu em folga? Vai para o próximo dia de estudo. O intervalo agendado
    // cresce junto, então a revisão seguinte não é tratada como atraso.
    proximaRevisao.setTime(proximoDiaDeEstudo(proximaRevisao, folgasDaExecucao()).getTime());

    let ultimaRevisaoValor = '';
    if (acertouPredominante) {
      ultimaRevisaoValor = hojeSemHora;
    } else if (spacedRow && spacedRow.ultimaRevisao) {
      const ultima = parseSheetDate(spacedRow.ultimaRevisao);
      if (ultima) {
        ultimaRevisaoValor = ultima;
      }
    }

    const lapsesAnterior = spacedRow ? parseInt(spacedRow.lapses) || 0 : 0;
    const lapsesAtual = acertouPredominante ? lapsesAnterior : lapsesAnterior + 1;

    const difAnterior = spacedRow ? parseFloat(spacedRow.dificuldade_media) : NaN;
    const difMedia = isNaN(difAnterior)
      ? difPercebida
      : clamp(difAnterior * 0.7 + difPercebida * 0.3, 1, 5);

    const spacedObjForPriority = {
      alvo: alvo,
      ultimaRevisao: ultimaRevisaoValor || '',
      estabilidade: S_pred,
      dificuldade_media: difMedia,
      proximaRevisao: proximaRevisao,
      lapses: lapsesAtual
    };

    const examConfig = readSheetData(SHEET_NAMES.EXAM_CONFIG);
    const horizonDays = determineHorizonDays(hojeSemHora, examConfig);
    const prioridadeInfo = calculatePriorityForRow(
      spacedObjForPriority,
      statsRow,
      settings,
      hojeSemHora,
      {
        modelRow: { sigma: sigmaAtual, n_eff: nEffAtual, weibull_k: weibullKAfter },
        horizonDays
      }
    );
    const prioridade = prioridadeInfo.score;

    const hiddenInfo = resolveHiddenState(spacedRow, existingModelRow);
    const spacedRowValues = [
      alvo,
      ultimaRevisaoValor,
      S_pred,
      difMedia,
      proximaRevisao,
      lapsesAtual,
      prioridade,
      hiddenInfo.hidden,
      hiddenInfo.hiddenSince
    ];

    if (spacedIdx >= 0) {
      updateSheetRow(SHEET_NAMES.SPACED, spacedIdx, spacedRowValues);
    } else {
      writeSheetRow(SHEET_NAMES.SPACED, spacedRowValues);
    }

    const modelRowValues = [
      alvo,
      theta0,
      theta1,
      theta2,
      S_pred,
      hoje,
      sigmaAtual,
      nEffAtual,
      weibullKAfter,
      hiddenInfo.hidden,
      hiddenInfo.hiddenSince
    ];

    if (modelIdx >= 0) {
      updateSheetRow(SHEET_NAMES.MODEL, modelIdx, modelRowValues);
      formatarColunasModel(modelSheet);
    } else {
      writeSheetRow(SHEET_NAMES.MODEL, modelRowValues);
    }

    // Removido: chamada a apiMakeReviewToday() aqui recomputava a fila do dia
    // inteira (SPACED+STATS+MODEL+REVER_HOJE, todos os alvos) a cada revisão
    // individual, e o resultado nem era usado por quem chama esta função —
    // era puro custo. O alvo revisado já teve SPACED/MODEL atualizados acima;
    // quem precisa da fila atualizada (ex.: apiApplyReviewDone, ou a UI ao
    // reabrir "Sessão de Hoje") já chama apiMakeReviewToday()/apiGetTemasHoje
    // por conta própria quando de fato precisa dela.

    return {
      ok: true,
      alvo: alvo,
      S: S_pred,
      I: I,
      pri: prioridade,
      avaliacao: tipoRevisao === 'rememoracao_ativa' ? null
        : avaliarBloco(acertos, total, metaUsada, priorAcertoAlvo(alvo, statsData, metaUsada)),
      theta: {
        theta0: theta0,
        theta1: theta1,
        theta2: theta2
      },
      updated: ['REVISAO_LOG', 'LOG', 'MODEL', 'SPACED']
    };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

// ============================================================================
// API: RECALCULAR (REPROCESSAR MODELO)
// ============================================================================

function apiRecompute() {
  let lock;
  try {
    lock = LockService.getScriptLock();
    lock.tryLock(60000);

    const settings = apiGetSettings();
    const revisaoLog = readSheetData(SHEET_NAMES.REVISAO_LOG);
    const statsData = readSheetData(SHEET_NAMES.STATS);
    const spacedData = readSheetData(SHEET_NAMES.SPACED);
    const modelData = readSheetData(SHEET_NAMES.MODEL);

    const spacedMap = {};
    spacedData.forEach(row => {
      if (row && row.alvo) {
        spacedMap[row.alvo] = row;
      }
    });

    const modelMap = {};
    modelData.forEach(row => {
      if (row && row.alvo) {
        modelMap[row.alvo] = row;
      }
    });

    const hiddenStateByTarget = {};
    const hiddenTargets = new Set([
      ...Object.keys(spacedMap),
      ...Object.keys(modelMap)
    ]);
    hiddenTargets.forEach(alvo => {
      const spacedRow = spacedMap[alvo] || null;
      const modelRow = modelMap[alvo] || null;
      hiddenStateByTarget[alvo] = resolveHiddenState(spacedRow, modelRow);
    });

    const statsMap = {};
    statsData.forEach(row => {
      if (!row) return;
      const key = `${row.area}::${row.subarea}`;
      statsMap[key] = row;
    });

    revisaoLog.sort((a, b) => {
      const dateA = parseSheetDate(a.data) || new Date(0);
      const dateB = parseSheetDate(b.data) || new Date(0);
      return dateA - dateB;
    });

    const models = {};
    const rlsStates = {};
    const useRls = asBoolean(settings.useRLSKalman);

    revisaoLog.forEach(log => {
      if (!log || !log.alvo) return;
      const alvo = log.alvo;
      const metaUsada = clamp(parseFloat(log.metaUsada) || settings.retentionTarget, 0.01, 0.99);
      const difPercebida = parseInt(log.difPercebida, 10);
      const difNorm = clamp(((isNaN(difPercebida) ? 3 : difPercebida) - 1) / 4, 0, 1);
      const totalQuestoes = Math.max(1, parseFloat(log.total) || 1);
      const tDias = Math.max(0.25, parseFloat(log.tDias) || 0.25);
      const alvoParts = parseAlvoParts(alvo);
      const weibullK = asBoolean(settings.useWeibull) ? getWeibullShape(alvoParts.area, settings) : 1;

      if (!models[alvo]) {
        models[alvo] = {
          theta: [Math.log(settings.Smin), 0, 0],
          sigma2: 0.04,
          nEff: 0,
          S_atual: settings.Smin,
          streak: 0
        };
      }

      const modelState = models[alvo];
      const statsRow = statsMap[alvo];

      let competencia = 0.5;
      if (statsRow) {
        const acc28 = parseFloat(statsRow.acerto_28d);
        const accVida = parseFloat(statsRow.acerto_vida);
        if (!isNaN(acc28) && acc28 > 0) {
          competencia = clamp(acc28, 0, 1);
        } else if (!isNaN(accVida) && accVida > 0) {
          competencia = clamp(accVida, 0, 1);
        }
      }

      const xVec = [1, competencia, difNorm];
      // Intervalo que teria sido AGENDADO antes desta revisão. O histórico não
      // guarda o agendamento de cada revisão, então é reconstruído com a mesma
      // regra do fluxo online sob os ajustes atuais: ideal do modelo -> sonda de
      // crescimento -> piso Imin. Assim uma revisão feita dentro do intervalo
      // agendado não é tratada como atraso (ver comentário no apiLogReviewOutcome).
      const modelEstRecompute = models[alvo] ? models[alvo].S_atual : settings.Smin;
      let intervaloAlvoRecompute = tDias;
      if (isFinite(modelEstRecompute) && modelEstRecompute > 0) {
        let idealRecompute = calcOptimalInterval(modelEstRecompute, metaUsada, weibullK);
        if (!isFinite(idealRecompute)) idealRecompute = settings.Imin;
        idealRecompute = applyGrowthProbe(idealRecompute, modelState.streak, settings);
        intervaloAlvoRecompute = applyCapI(Math.ceil(idealRecompute), settings.Imin, settings.Imax);
      }
      const overdueAlphaRecomp = isFinite(settings.overdueAlpha) ? settings.overdueAlpha : 0.3;
      const tDiasEfetivo = Math.max(
        calcEffectiveTDias(tDias, intervaloAlvoRecompute, overdueAlphaRecomp),
        0.25
      );
      const S_obs = Math.max(
        computeBlendedSObs(tDiasEfetivo, metaUsada, weibullK, log.acertos, log.total, settings, settings.Smin / 4),
        settings.Smin / 4
      );
      const lnS_obs = Math.log(S_obs);

      const rlsState = useRls ? (rlsStates[alvo] || ensureRlsState(alvo, xVec.length, settings)) : null;
      const learningResult = performLearningStep(alvo, modelState.theta, xVec, lnS_obs, settings, {
        total: totalQuestoes,
        sigma2: modelState.sigma2,
        nEff: modelState.nEff,
        state: rlsState
      });

      modelState.theta = learningResult.theta;
      modelState.sigma2 = learningResult.sigma2;
      modelState.nEff = learningResult.nEff;

      // Mesma regra do fluxo online: um lapso reduz a estabilidade normalmente,
      // mas uma revisão correta nunca reduz abaixo do que já estava provado
      // até este ponto do histórico — evita que ruído "puxe pra trás" o
      // progresso já testado ao longo das 17+ revisões.
      // Mesma regra do fluxo online: sucesso para crescimento = atingir a meta.
      const sucessoRow = atingiuMeta(log.acertos, log.total, metaUsada, log.acertou);
      modelState.S_atual = applySuccessFloor(learningResult.S_pred, modelState.S_atual, sucessoRow);
      if (!ehRememoracaoRow(log)) {
        const r = resultadoBloco(log.acertos, log.total, metaUsada, log.acertou);
        if (r === 'sucesso') modelState.streak += 1;
        else if (r === 'falha') modelState.streak = 0;
      }

      if (useRls && learningResult.state) {
        rlsStates[alvo] = learningResult.state;
      }
    });

    if (useRls) {
      Object.keys(rlsStates).forEach(alvo => {
        persistRlsState(alvo, rlsStates[alvo]);
      });
    }

    clearSheetData(SHEET_NAMES.MODEL);
    const modelSheet = getOrCreateSheet(SHEET_NAMES.MODEL, HEADERS.MODEL);
    const modelRows = Object.keys(models).map(alvo => {
      const state = models[alvo];
      const sigma = Math.sqrt(Math.max(1e-6, state.sigma2));
      const alvoParts = parseAlvoParts(alvo);
      const weibullK = asBoolean(settings.useWeibull) ? getWeibullShape(alvoParts.area, settings) : 1;
      const hiddenInfo = hiddenStateByTarget[alvo] || { hidden: false, hiddenSince: '' };
      return [
        alvo,
        state.theta[0],
        state.theta[1],
        state.theta[2],
        state.S_atual,
        agoraEstudo_(),
        sigma,
        state.nEff,
        weibullK,
        hiddenInfo.hidden,
        hiddenInfo.hiddenSince
      ];
    });
    if (modelRows.length > 0) {
      const startRow = modelSheet.getLastRow() + 1;
      modelSheet.getRange(startRow, 1, modelRows.length, HEADERS.MODEL.length).setValues(modelRows);
      formatarColunasModel(modelSheet);
    }

    const spacedSheet = getOrCreateSheet(SHEET_NAMES.SPACED, HEADERS.SPACED);
    const examConfig = readSheetData(SHEET_NAMES.EXAM_CONFIG);
    const horizonDays = determineHorizonDays(agoraEstudo_(), examConfig);

    spacedData.forEach((item, idx) => {
      if (!item || !item.alvo || !models[item.alvo]) return;
      const alvo = item.alvo;
      const modelState = models[alvo];
      const S_novo = modelState.S_atual;
      const alvoParts = parseAlvoParts(alvo);
      const weibullK = asBoolean(settings.useWeibull) ? getWeibullShape(alvoParts.area, settings) : 1;
      let I = calcOptimalInterval(S_novo, settings.retentionTarget, weibullK);
      if (!isFinite(I)) {
        I = settings.Imin;
      }
      // Mesma sonda de crescimento do fluxo online, usando a sequência de
      // acertos consecutivos observada ao final do replay do histórico.
      I = applyGrowthProbe(I, modelState.streak, settings);
      // Mantém a mesma regra do fluxo online: arredondar para cima evita repetição de 2 dias.
      I = applyCapI(Math.ceil(I), settings.Imin, settings.Imax);

      const ultimaRevisao = parseSheetDate(item.ultimaRevisao) || agoraEstudo_();
      const proximaRevisao = new Date(ultimaRevisao.getTime());
      proximaRevisao.setDate(proximaRevisao.getDate() + I);
      proximaRevisao.setTime(proximoDiaDeEstudo(proximaRevisao, folgasDaExecucao()).getTime());

      const statsRow = statsMap[alvo];
      const spacedObjForPriority = {
        alvo: alvo,
        ultimaRevisao: ultimaRevisao,
        estabilidade: S_novo,
        dificuldade_media: item.dificuldade_media,
        proximaRevisao: proximaRevisao,
        lapses: item.lapses
      };

      const prioridadeInfo = calculatePriorityForRow(
        spacedObjForPriority,
        statsRow,
        settings,
        agoraEstudo_(),
        {
          modelRow: {
            sigma: Math.sqrt(Math.max(1e-6, modelState.sigma2)),
            n_eff: modelState.nEff,
            weibull_k: asBoolean(settings.useWeibull)
              ? getWeibullShape(alvoParts.area, settings)
              : 1
          },
          horizonDays
        }
      );

      const hiddenInfo = hiddenStateByTarget[alvo] || { hidden: false, hiddenSince: '' };
      const updatedRow = [
        alvo,
        ultimaRevisao,
        S_novo,
        item.dificuldade_media,
        proximaRevisao,
        item.lapses,
        prioridadeInfo.score,
        hiddenInfo.hidden,
        hiddenInfo.hiddenSince
      ];
      updateSheetRow(SHEET_NAMES.SPACED, idx, updatedRow);
    });

    SpreadsheetApp.flush();
    apiMakeReviewToday();

    return { ok: true, modelsUpdated: Object.keys(models).length };
  } catch (e) {
    return { ok: false, error: errorToString(e) };
  } finally {
    if (lock) {
      try {
        lock.releaseLock();
      } catch (err) {
        // ignore
      }
    }
  }
}
// ========================================================================
// LISTA DO DIA SALVA
// A lista gerada em "Gerar lista" fica guardada (props FILA_HOJE) para não
// sumir ao recarregar a página nem ao trocar de aparelho. Só vale no mesmo
// dia de estudo (vira às 4h). Gerar de novo é sempre um pedido explícito.
// ========================================================================
function filaHojeDataISO_() {
  const hoje = agoraEstudo_();
  hoje.setHours(0, 0, 0, 0);
  return formatDateISO(hoje);
}

function apiGetFilaHoje() {
  try {
    const hojeISO = filaHojeDataISO_();
    const raw = PropertiesService.getDocumentProperties().getProperty('FILA_HOJE');
    if (!raw) return { ok: true, date: hojeISO, fila: null };
    let fila = null;
    try { fila = JSON.parse(raw); } catch (e) { fila = null; }
    if (!fila || fila.date !== hojeISO || !Array.isArray(fila.items)) {
      return { ok: true, date: hojeISO, fila: null };
    }
    return { ok: true, date: hojeISO, fila: fila };
  } catch (err) {
    return { ok: false, error: errorToString(err) };
  }
}

function apiSalvarFilaHoje(payload) {
  try {
    const hojeISO = filaHojeDataISO_();
    const p = payload || {};
    if (p.date !== hojeISO) {
      return { ok: false, error: 'A lista não é de hoje.', date: hojeISO };
    }
    const items = Array.isArray(p.items) ? p.items.slice(0, 400) : [];
    const dq = Number(p.dailyQuestions);
    const fila = {
      date: hojeISO,
      savedAt: new Date().toISOString(),
      dailyQuestions: isFinite(dq) && dq > 0 ? Math.round(dq) : null,
      policyVersion: String(p.policyVersion || ''),
      items: items.filter(it => it && typeof it === 'object' && it.alvo)
    };
    const texto = JSON.stringify(fila);
    if (texto.length > 400000) {
      return { ok: false, error: 'Lista grande demais para salvar.' };
    }
    PropertiesService.getDocumentProperties().setProperty('FILA_HOJE', texto);
    return { ok: true, date: hojeISO, count: fila.items.length };
  } catch (err) {
    return { ok: false, error: errorToString(err) };
  }
}
