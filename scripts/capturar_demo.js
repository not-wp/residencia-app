// Importa o histórico fictício num usuário de demonstração e grava as respostas
// das funções de leitura em public/tutorial-demo.json (usado pelo tutorial).
const { jwt, chamar } = require('../teste/util');
const fs = require('fs');
const rpc = require('../api/rpc'), importar = require('../api/importar');
const DEMO = '33333333-3333-3333-3333-333333333333';
(async () => {
  const t = jwt(DEMO, 'demo@sina.app');
  const imp = await chamar(importar, t, JSON.parse(fs.readFileSync('/tmp/demo_export.json', 'utf8')));
  if (imp.code !== 200) throw new Error(JSON.stringify(imp.body));
  await chamar(rpc, t, { fn: 'apiRecompute', args: [] });
  await chamar(rpc, t, { fn: 'apiProcessAll', args: [] });
  const chamadas = {
    apiMakeReviewToday: [{ dailyQuestions: 50 }],
    apiGetDailyRecords: [], apiGetRevisaoRelampago: [{ offsetDias: 0 }],
    apiGetDashboardAnalytics: [{ windowDays: 28 }], apiGetSimulados: [], apiGetAreasAtivas: [],
    apiGetTemasHoje: [], apiGetTopicAnalytics: [], apiGetStats: [], apiGetReviewCalendar: [14],
    apiDashboardTotals: [], apiDashboardAreas: [], apiGetAttentionTier: [], apiGetRestDays: [],
    apiPlanDayBudget: [{}], apiChartLine: [{}], apiChartBars: [{}], apiListarEstruturaAlvos: [{}]
  };
  const g = new Date(Date.now() - 4 * 3600e3); const out = { geradoEm: `${g.getFullYear()}-${String(g.getMonth() + 1).padStart(2, '0')}-${String(g.getDate()).padStart(2, '0')}`, respostas: {} };
  for (const fn of Object.keys(chamadas)) {
    const r = await chamar(rpc, t, { fn, args: chamadas[fn] });
    if (r.code === 200) out.respostas[fn] = r.body.resultado;
    else console.warn('sem demo para', fn, r.code, JSON.stringify(r.body).slice(0, 120));
  }
  const relOntem = await chamar(rpc, t, { fn: 'apiGetRevisaoRelampago', args: [{ offsetDias: 1 }] });
  out.respostas.apiGetRevisaoRelampago_ontem = relOntem.body.resultado;
  const q = out.respostas.apiMakeReviewToday;
  console.log('fila:', (q.items || []).length, 'itens;', (q.items || []).slice(0, 8).map(i => i.alvo + ' ' + i.questoesSugeridas).join(' | '));
  console.log('hoje:', JSON.stringify(out.respostas.apiGetDailyRecords.today), 'relâmpago:', (out.respostas.apiGetRevisaoRelampago.items || []).length);
  console.log('dash vida:', out.respostas.apiGetDashboardAnalytics.resumo.questoesVida);
  fs.writeFileSync(__dirname + '/../public/tutorial-demo.json', JSON.stringify(out));
  console.log('tamanho', fs.statSync(__dirname + '/../public/tutorial-demo.json').size);
})().catch(e => { console.error(e); process.exit(1); });
