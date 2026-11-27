# Gera um histórico fictício (≈10 semanas, 24 temas) no formato do Exportar.gs.
import json, random, datetime
random.seed(7)
HOJE = (datetime.datetime.now() - datetime.timedelta(hours=4)).date()
def iso(d): return datetime.datetime(d.year, d.month, d.day, 3, 0).strftime('%Y-%m-%dT%H:%M:%S.000Z')
TEMAS = {
  'PED': ['Bronquiolite', 'Diarreia aguda', 'Icterícia neonatal', 'Imunizações', 'Doenças exantemáticas', 'Sala de parto'],
  'CM': ['Diabetes', 'Hipertensão', 'Insuficiência cardíaca', 'Pneumonia', 'Tireoide', 'Sepse'],
  'CX': ['Trauma (ABCDE)', 'Abdome agudo', 'Hérnias', 'Hemorragia digestiva'],
  'GO': ['Pré-natal', 'Sangramento 1º trimestre', 'Síndromes hipertensivas', 'Rastreio de colo'],
  'MEDPREV': ['Vigilância epidemiológica', 'Princípios do SUS', 'Medidas de associação', 'Atenção primária'],
}
FRASES_EX = {
  'Bronquiolite': 'Bronquiolite é clínica: não pede RX nem beta-2 de rotina, o tratamento é suporte.',
  'Diabetes': 'DM2 com doença cardiovascular entra com iSGLT2 ou GLP-1, independentemente da HbA1c.',
  'Pré-natal': 'Sífilis no pré-natal se trata com penicilina benzatina, e o parceiro trata junto.',
  'Trauma (ABCDE)': 'Choque no trauma é hemorrágico até prova em contrário.',
  'Hipertensão': 'Urgência hipertensiva sem lesão de órgão-alvo reduz a PA em horas a dias, por via oral.',
}
temas = [(a, t) for a in TEMAS for t in TEMAS[a]]
random.shuffle(temas)
LOG = [['data','area','subarea','total','acertos','tempoMedioSeg','difPercebida','flags','obs','uid']]
REV = [['data','alvo','tDias','metaUsada','p_prev','acertou','tempoSeg','difPercebida','flags','obs','total','acertos','tipo']]
FRASES = [['data','alvo','texto','atualizadoEm']]
habilidade = {}
for k, (area, tema) in enumerate(temas):
  aberto = HOJE - datetime.timedelta(days=int(70 - k * 70 / len(temas)))
  base = random.uniform(0.62, 0.84); habilidade[(area, tema)] = base
  n = random.choice([15, 18, 20, 25])
  a = max(1, min(n, round(n * base + random.uniform(-2, 2))))
  LOG.append([iso(aberto), area, tema, n, a, random.choice([60, 75, 90]), 3, '', '', f'demo-{k}-0'])
  alvo = f'{area}::{tema}'
  # rememoração ativa no dia seguinte
  d = aberto + datetime.timedelta(days=1)
  if d < HOJE:
    REV.append([iso(d), alvo, 1, 0.85, 0.9, 1, 300, 3, '', '', 10, random.choice([6, 9]), 'rememoracao_ativa'])
  intervalo = 3; d = d + datetime.timedelta(days=intervalo); j = 1
  while d < HOJE:
    hab = min(0.95, habilidade[(area, tema)] + 0.02 * j)
    nq = random.choice([4, 5, 5, 6])
    ac = max(0, min(nq, round(nq * hab + random.uniform(-1.2, 1.2))))
    REV.append([iso(d), alvo, intervalo, 0.85, round(random.uniform(0.7, 0.9), 3), 1 if ac / nq >= 0.7 else 0, 60, 3, '', '', nq, ac, 'questoes'])
    LOG.append([iso(d), area, tema, nq, ac, 60, 3, '', '', f'demo-{k}-{j}'])
    intervalo = max(2, round(intervalo * (2.3 if ac / nq >= 0.8 else 1.4 if ac / nq >= 0.6 else 0.7)))
    d = d + datetime.timedelta(days=intervalo); j += 1
# hoje: um tema novo e duas revisões já feitas, com frases para o relâmpago
LOG.append([iso(HOJE), 'PED', 'Asma', 20, 16, 60, 3, '', '', 'demo-hoje-0'])
FRASES.append([iso(HOJE), 'PED::Asma', 'Crise de asma: SABA a cada 20 min na 1ª hora e corticoide oral cedo.\nTórax silencioso é sinal de gravidade, não de melhora.', iso(HOJE)])
feitos = 0
for (area, tema) in temas:
  if tema in FRASES_EX and feitos < 2:
    alvo = f'{area}::{tema}'
    REV.append([iso(HOJE), alvo, 9, 0.85, 0.8, 1, 60, 3, '', '', 5, 4, 'questoes'])
    LOG.append([iso(HOJE), area, tema, 5, 4, 60, 3, '', '', f'demo-hoje-{alvo}'])
    FRASES.append([iso(HOJE), alvo, FRASES_EX[tema], iso(HOJE)])
    feitos += 1
SIM = [['id','data','nome','banca','area','questoes','acertos','tempoMin','obs','criadoEm']]
for i, (dias, nome, banca, accs) in enumerate([(52, 'Simulado 1', 'MEDWAY', [0.66, 0.70, 0.62, 0.68, 0.71]), (24, 'SUS-SP 2025', 'SUS-SP', [0.72, 0.74, 0.66, 0.70, 0.75]), (6, 'USP-SP 2025', 'USP-SP', [0.76, 0.79, 0.71, 0.74, 0.80])]):
  d = HOJE - datetime.timedelta(days=dias)
  for area, acc in zip(['CM', 'PED', 'CX', 'GO', 'MEDPREV'], accs):
    q = 20
    SIM.append([f'demo_sim_{i}', iso(d), nome, banca, area, q, round(q * acc), 240, '', iso(d)])
print(json.dumps({'abas': {'LOG': LOG, 'REVISAO_LOG': REV, 'FRASES': FRASES, 'SIMULADOS': SIM, 'SETTINGS': [['retentionTarget'], [0.85]]}, 'props': {}}))
