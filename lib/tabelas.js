// Mapeamento aba da planilha <-> tabela do Postgres.
// `colunas`: [cabeçalho na aba, coluna no banco, tipo]
// tipos: text | int | num | bool | date | ts
// `padroes`: valor usado quando a célula está vazia numa coluna NOT NULL.

const ABAS = {
  LOG: {
    tabela: 'log_blocos',
    colunas: [
      ['data', 'data', 'date'],
      ['area', 'area', 'text'],
      ['subarea', 'subarea', 'text'],
      ['total', 'total', 'int'],
      ['acertos', 'acertos', 'int'],
      ['tempoMedioSeg', 'tempo_medio_seg', 'num'],
      ['difPercebida', 'dif_percebida', 'num'],
      ['flags', 'flags', 'text'],
      ['obs', 'obs', 'text'],
      ['uid', 'uid', 'text']
    ],
    obrigatorias: ['data', 'area', 'subarea'],
    padroes: { total: 0, acertos: 0 }
  },
  STATS: {
    tabela: 'stats',
    colunas: [
      ['area', 'area', 'text'],
      ['subarea', 'subarea', 'text'],
      ['total_blocos', 'total_blocos', 'int'],
      ['questoes', 'questoes', 'int'],
      ['acertos', 'acertos', 'int'],
      ['acerto_vida', 'acerto_vida', 'num'],
      ['acerto_28d', 'acerto_28d', 'num'],
      ['acerto_7d', 'acerto_7d', 'num'],
      ['tempo_medio', 'tempo_medio', 'num'],
      ['flags_28d', 'flags_28d', 'num'],
      ['dif_media', 'dif_media', 'num'],
      ['ultimaData', 'ultima_data', 'date']
    ],
    obrigatorias: ['area', 'subarea']
  },
  SPACED: {
    tabela: 'spaced',
    colunas: [
      ['alvo', 'alvo', 'text'],
      ['ultimaRevisao', 'ultima_revisao', 'date'],
      ['estabilidade', 'estabilidade', 'num'],
      ['dificuldade_media', 'dificuldade_media', 'num'],
      ['proximaRevisao', 'proxima_revisao', 'date'],
      ['lapses', 'lapses', 'int'],
      ['prioridade', 'prioridade', 'num'],
      ['hidden', 'hidden', 'bool'],
      ['hidden_since', 'hidden_since', 'date']
    ],
    obrigatorias: ['alvo'],
    padroes: { hidden: false }
  },
  REVER_HOJE: {
    tabela: 'rever_hoje',
    colunas: [
      ['alvo', 'alvo', 'text'],
      ['prioridade', 'prioridade', 'num'],
      ['proximaRevisao', 'proxima_revisao', 'date'],
      ['estabilidade', 'estabilidade', 'num'],
      ['feito', 'feito', 'bool']
    ],
    obrigatorias: ['alvo'],
    padroes: { feito: false }
  },
  MODEL: {
    tabela: 'model',
    colunas: [
      ['alvo', 'alvo', 'text'],
      ['theta0', 'theta0', 'num'],
      ['theta1', 'theta1', 'num'],
      ['theta2', 'theta2', 'num'],
      ['S_atual', 's_atual', 'num'],
      ['ultima_atualizacao', 'ultima_atualizacao', 'ts'],
      ['sigma', 'sigma', 'num'],
      ['n_eff', 'n_eff', 'num'],
      ['weibull_k', 'weibull_k', 'num'],
      ['hidden', 'hidden', 'bool'],
      ['hidden_since', 'hidden_since', 'date']
    ],
    obrigatorias: ['alvo'],
    padroes: { hidden: false }
  },
  REVISAO_LOG: {
    tabela: 'revisao_log',
    colunas: [
      ['data', 'data', 'date'],
      ['alvo', 'alvo', 'text'],
      ['tDias', 't_dias', 'num'],
      ['metaUsada', 'meta_usada', 'num'],
      ['p_prev', 'p_prev', 'num'],
      ['acertou', 'acertou', 'int'],
      ['tempoSeg', 'tempo_seg', 'num'],
      ['difPercebida', 'dif_percebida', 'num'],
      ['flags', 'flags', 'text'],
      ['obs', 'obs', 'text'],
      ['total', 'total', 'int'],
      ['acertos', 'acertos', 'int'],
      ['tipo', 'tipo', 'text']
    ],
    obrigatorias: ['data', 'alvo'],
    padroes: { tipo: 'questoes' }
  },
  REST_DAYS: {
    tabela: 'rest_days',
    colunas: [
      ['date', 'date', 'date'],
      ['note', 'note', 'text']
    ],
    obrigatorias: ['date']
  },
  FRASES: {
    tabela: 'frases',
    colunas: [
      ['data', 'data', 'date'],
      ['alvo', 'alvo', 'text'],
      ['texto', 'texto', 'text'],
      ['atualizadoEm', 'atualizado_em', 'ts']
    ],
    obrigatorias: ['data', 'alvo'],
    padroes: { texto: '', atualizado_em: '__agora__' }
  },
  SIMULADOS: {
    tabela: 'simulados',
    colunas: [
      ['id', 'sim_id', 'text'],
      ['data', 'data', 'date'],
      ['nome', 'nome', 'text'],
      ['banca', 'banca', 'text'],
      ['area', 'area', 'text'],
      ['questoes', 'questoes', 'int'],
      ['acertos', 'acertos', 'int'],
      ['tempoMin', 'tempo_min', 'num'],
      ['obs', 'obs', 'text'],
      ['criadoEm', 'criado_em', 'ts']
    ],
    obrigatorias: ['sim_id', 'data', 'area'],
    padroes: { criado_em: '__agora__', acertos: 0 }
  },
  EXAM_CONFIG: {
    tabela: 'exam_config',
    colunas: [
      ['area', 'area', 'text'],
      ['peso', 'peso', 'num'],
      ['dataProva', 'data_prova', 'date']
    ],
    obrigatorias: ['area']
  },
  CALIBRACAO_HIST: {
    tabela: 'calibracao_hist',
    colunas: [
      ['data', 'data', 'ts'],
      ['tipo', 'tipo', 'text'],
      ['parametro', 'parametro', 'text'],
      ['atual', 'atual', 'text'],
      ['sugerido', 'sugerido', 'text'],
      ['confianca', 'confianca', 'text'],
      ['porque', 'porque', 'text']
    ],
    obrigatorias: [],
    padroes: { data: '__agora__' }
  }
};

// Abas especiais (não são uma tabela linha-a-linha):
//  SETTINGS   -> settings.valores (jsonb, uma linha por usuário)
//  CALIBRACAO -> calibracao_relatorio.conteudo (matriz de células, jsonb)
const ESPECIAIS = { SETTINGS: 'settings', CALIBRACAO: 'calibracao_relatorio' };

module.exports = { ABAS, ESPECIAIS };
