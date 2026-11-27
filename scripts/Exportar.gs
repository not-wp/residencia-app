/**
 * Exportar.gs — cole como um arquivo novo no MESMO projeto do Apps Script.
 *
 * Rode a função exportarParaPlataforma() pelo editor (botão ▶ Executar).
 * Ela gera um arquivo .json no seu Google Drive com todas as abas do app e o
 * estado interno do modelo (propriedades do script), e mostra o link no log.
 * Baixe o arquivo e envie em Ajustes → Conta → Importar da planilha, no site.
 *
 * Não grava nada na planilha. Chaves de API (Perplexity etc.) ficam de fora.
 */
function exportarParaPlataforma() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var nomes = ['LOG', 'STATS', 'SPACED', 'REVER_HOJE', 'MODEL', 'REVISAO_LOG', 'SETTINGS',
               'EXAM_CONFIG', 'REST_DAYS', 'FRASES', 'SIMULADOS', 'CALIBRACAO_HIST'];
  var saida = { versao: 1, exportadoEm: new Date().toISOString(), planilha: ss.getName(), abas: {}, props: {} };

  nomes.forEach(function (nome) {
    var sh = ss.getSheetByName(nome);
    if (!sh || sh.getLastRow() < 1 || sh.getLastColumn() < 1) return;
    var valores = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    saida.abas[nome] = valores.map(function (linha) {
      return linha.map(function (c) {
        if (c instanceof Date) return isNaN(c.getTime()) ? '' : c.toISOString();
        return c;
      });
    });
  });

  var secreto = /(KEY|TOKEN|SECRET|SENHA|PASSWORD|PPLX|PERPLEXITY)/i;
  [PropertiesService.getScriptProperties(), PropertiesService.getDocumentProperties()].forEach(function (p) {
    var todas = p.getProperties();
    Object.keys(todas).forEach(function (k) {
      if (!secreto.test(k)) saida.props[k] = todas[k];
    });
  });

  var nomeArquivo = 'residencia-exportacao-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd-HHmm') + '.json';
  var arquivo = DriveApp.createFile(nomeArquivo, JSON.stringify(saida), 'application/json');

  var resumo = Object.keys(saida.abas).map(function (n) { return n + ': ' + Math.max(0, saida.abas[n].length - 1); }).join(', ');
  Logger.log('Exportado: ' + resumo + ' | propriedades: ' + Object.keys(saida.props).length);
  Logger.log('Arquivo no Drive: ' + arquivo.getUrl());
  return arquivo.getUrl();
}
