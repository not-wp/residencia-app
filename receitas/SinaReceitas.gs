/************************************************************
 * Sina · Receitas — backend no Apps Script (projeto PRÓPRIO, separado do
 * app antigo). Só a Sina chama este Web App, pelo servidor (api/receitas.js),
 * com um segredo; ninguém abre isto direto pelo navegador.
 *
 * Usa os mesmos modelos do Google Docs e a mesma planilha "Mapeamento" do app
 * antigo, que continua funcionando como está.
 *
 * O que muda em relação ao app antigo:
 *  - os documentos são gerados EM PARALELO (UrlFetchApp.fetchAll: copiar,
 *    trocar os placeholders e exportar todos de uma vez), em vez de um por vez;
 *  - as cópias temporárias são APAGADAS de vez (não vão para a lixeira);
 *  - nada é salvo no Drive: os PDFs voltam para a Sina, que junta tudo num
 *    arquivo só e entrega direto para baixar/imprimir.
 *
 * Propriedades do script (⚙️ Configurações do projeto → Propriedades do script):
 *   SINA_SEGREDO      = o mesmo valor de RECEITAS_GAS_SEGREDO na Vercel
 *   ICD_CLIENT_ID     = client_id da API do CID-11 (icd.who.int/icdapi)
 *   ICD_CLIENT_SECRET = client_secret da API do CID-11
 *
 * Sem const/let no nível do arquivo: a configuração fica em rxCfg_().
 ************************************************************/

function rxCfg_() {
  return {
    planilhaId: '1Xe_4GaMJgUaSzdxc1IQqz2asZhVCz_Is-3XFhHjpAdA',
    aba: 'Mapeamento',
    fuso: 'America/Sao_Paulo',
    icdRelease: '2026-01',
    rotulos: {
      atestado: 'Atestado',
      amb: 'Encaminhamento Ambulatorial',
      sutura: 'Cuidados Pós Sutura',
      ps: 'Retorno ao PS',
      ubs: 'Carta a UBS'
    },
    // ordem = ordem no PDF final (depois das receitas)
    docs: [
      { chave: 'atestado', nome: 'Atestado' },
      { chave: 'amb',      nome: 'Encaminhamento ambulatorial' },
      { chave: 'sutura',   nome: 'Cuidados pós sutura' },
      { chave: 'ps',       nome: 'Retorno ao PS' },
      { chave: 'ubs',      nome: 'Carta à UBS' }
    ],
    sexoTexto: { M: 'Masculino', F: 'Feminino', NA: '' },
    naoInformado: 'Não informado',
    valoresAntigosExige: ['SIM', 'S', 'X', 'TRUE', 'VERDADEIRO', '1', 'YES']
  };
}

/** ---------------- Porta de entrada (só a Sina chama) ---------------- **/

function doPost(e) {
  var saida;
  try {
    var corpo = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var segredo = PropertiesService.getScriptProperties().getProperty('SINA_SEGREDO');
    if (!segredo || segredo.length < 20 || corpo.segredo !== segredo) {
      throw new Error('Acesso negado.');
    }
    var funcoes = {
      listarReceitas: rxListarReceitas,
      listarExigenciasDocumentos: rxListarExigenciasDocumentos,
      getContextoUBS: rxContextoUBS,
      buscarCID11: rxBuscarCID11,
      gerarPdfs: rxGerarPdfs,
      exportarModelos: rxExportarModelos
    };
    var fn = funcoes[corpo.fn];
    if (!fn) throw new Error('Função desconhecida.');
    var args = Array.isArray(corpo.args) ? corpo.args : [];
    saida = { ok: true, resultado: fn.apply(null, args) };
  } catch (err) {
    saida = { ok: false, erro: (err && err.message) ? err.message : String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(saida))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Abrir a URL no navegador não mostra nada (o app fica na Sina). */
function doGet() {
  return ContentService.createTextOutput('Sina · Receitas: este endereço só atende a Sina.');
}

/**
 * Rode UMA VEZ pelo editor (selecione e clique em Executar) para autorizar
 * Drive, Docs, Planilhas e chamadas externas. Mostra no log se está tudo certo.
 */
function rxTestarConfiguracao() {
  var props = PropertiesService.getScriptProperties();
  Logger.log('SINA_SEGREDO: ' + (props.getProperty('SINA_SEGREDO') ? 'ok' : 'FALTANDO'));
  Logger.log('ICD_CLIENT_ID: ' + (props.getProperty('ICD_CLIENT_ID') ? 'ok' : 'faltando (busca de CID fica desligada)'));
  var receitas = rxListarReceitas();
  Logger.log('Receitas na planilha: ' + receitas.length);
  // toca nos serviços para o Google pedir as permissões certas
  DriveApp.getRootFolder();
  UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
  });
  Logger.log('Tudo certo.');
}

/**
 * Rode UMA VEZ pelo editor: cria o segredo, guarda nas Propriedades do script
 * e mostra no log para você colar em RECEITAS_GAS_SEGREDO na Vercel.
 * (Não cole esse valor em chat nenhum.)
 */
function rxGerarSegredo() {
  var s = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('SINA_SEGREDO', s);
  Logger.log('Cole este valor em RECEITAS_GAS_SEGREDO na Vercel: ' + s);
}

/** ---------------- Listas ---------------- **/

function rxListarExigenciasDocumentos() {
  var cfg = rxCfg_();
  var map = rxMapeamento_();
  return cfg.docs.map(function (d) {
    var m = map[cfg.rotulos[d.chave]];
    return { chave: d.chave, nome: d.nome, exigeCPF: !!(m && m.exigeCPF), exigeEnd: !!(m && m.exigeEnd) };
  });
}

function rxListarReceitas() {
  var cfg = rxCfg_();
  var map = rxMapeamento_();
  var excluir = {};
  Object.keys(cfg.rotulos).forEach(function (k) { excluir[cfg.rotulos[k]] = true; });
  return Object.keys(map)
    .filter(function (k) { return !excluir[k]; })
    .sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); })
    .map(function (k) { return { nome: k, exigeCPF: !!map[k].exigeCPF, exigeEnd: !!map[k].exigeEnd }; });
}

/** ---------------- Geração ---------------- **/

/**
 * Valida o pedido (mesmas regras e MESMAS mensagens de erro do app antigo: o
 * front depende delas) e gera um PDF por documento, na ordem final.
 * Devolve { pdfs: [base64...], nomeArquivo }.
 */
function rxGerarPdfs(payload) {
  var cfg = rxCfg_();
  var p = payload || {};
  var nomePaciente = String(p.nome || '').trim();
  var receitasSel = Array.isArray(p.receitas) ? p.receitas : [];
  var cidOpcional = String(p.cid || '').trim();

  var cpfDigitos = rxDigitos_(p.cpf);
  var enderecoPaciente = String(p.endereco || '').replace(/\s+/g, ' ').trim();
  var cpfNaoInformado = p.cpfNaoInformado === true;
  var endNaoInformado = p.endNaoInformado === true;
  var sexo = String(p.sexo || '').toUpperCase();
  var sexoValido = Object.prototype.hasOwnProperty.call(cfg.sexoTexto, sexo);

  var diasAtestadoRaw = String(p.diasAtestado == null ? '' : p.diasAtestado).trim();
  var atestadoMarcado = /^\d+$/.test(diasAtestadoRaw) && parseInt(diasAtestadoRaw, 10) >= 1;
  var diasAtestado = atestadoMarcado ? parseInt(diasAtestadoRaw, 10) : 0;

  var ambEspecialidade = String(p.ambEspecialidade || '').trim();
  var temAmb = ambEspecialidade.length > 0;
  var ambSemanasRaw = String(p.ambSemanas == null ? '' : p.ambSemanas).trim();
  var ambSemanasNum = ambSemanasRaw === '' ? NaN : parseInt(ambSemanasRaw, 10);

  var diasSuturaRaw = String(p.diasRetiradaPontos == null ? '' : p.diasRetiradaPontos).trim();
  var temSutura = /^\d+$/.test(diasSuturaRaw) && parseInt(diasSuturaRaw, 10) >= 1;
  var diasSutura = temSutura ? parseInt(diasSuturaRaw, 10) : 0;

  var psEspecialidade = String(p.psEspecialidade || '').trim();
  var temPS = psEspecialidade.length > 0;
  var psDataRaw = String(p.psData || '').trim();
  var psHoraRaw = String(p.psHora || '').trim();

  var motivoUBS = String(p.motivoUBS || '').trim();
  var temUBS = motivoUBS.length > 0;

  if (!nomePaciente) throw new Error('Informe o nome do paciente.');
  if (!receitasSel.length && !atestadoMarcado && !temAmb && !temSutura && !temPS && !temUBS) {
    throw new Error('Selecione ao menos um documento: receita(s), atestado, encaminhamento, cuidados pós sutura, retorno ao PS ou carta à UBS.');
  }
  if (temAmb && !(/^-?\d+$/.test(ambSemanasRaw) && ambSemanasNum >= 0)) {
    throw new Error('Informe as semanas do retorno (use 0 se for na vaga).');
  }
  var psDataFormatada = '';
  if (temPS) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(psDataRaw) || !/^\d{2}:\d{2}$/.test(psHoraRaw)) {
      throw new Error('Informe a data e a hora do retorno ao PS.');
    }
    var pd = psDataRaw.split('-');
    psDataFormatada = pd[2] + '/' + pd[1] + '/' + pd[0];
  }

  var mapa = rxMapeamento_();
  if (!Object.keys(mapa).length) throw new Error('A aba "' + cfg.aba + '" está vazia ou ausente.');

  var ativos = { atestado: atestadoMarcado, amb: temAmb, sutura: temSutura, ps: temPS, ubs: temUBS };
  var gerados = receitasSel
    .filter(function (op) { return mapa[op]; })
    .map(function (op) { return { nome: op, m: mapa[op] }; })
    .concat(cfg.docs
      .filter(function (d) { return ativos[d.chave] && mapa[cfg.rotulos[d.chave]]; })
      .map(function (d) { return { nome: d.nome, m: mapa[cfg.rotulos[d.chave]] }; }));
  var nomesQue = function (f) { return gerados.filter(function (x) { return f(x.m); }).map(function (x) { return x.nome; }); };
  var exigemCPF = nomesQue(function (m) { return m.exigeCPF; });
  var exigemEnd = nomesQue(function (m) { return m.exigeEnd; });
  var exigemAlgo = nomesQue(function (m) { return m.exigeCPF || m.exigeEnd; });
  if (exigemAlgo.length && !sexoValido) {
    throw new Error('Sexo do paciente obrigatório para: ' + exigemAlgo.join(', ') + '.');
  }
  if (exigemCPF.length && !cpfNaoInformado && !rxCpfValido_(cpfDigitos)) {
    throw new Error('CPF inválido ou ausente. Obrigatório para: ' + exigemCPF.join(', ') + '.');
  }
  if (!cpfNaoInformado && cpfDigitos && !rxCpfValido_(cpfDigitos)) {
    throw new Error('O CPF informado é inválido.');
  }
  if (exigemEnd.length && !endNaoInformado && !enderecoPaciente) {
    throw new Error('Endereço do paciente obrigatório para: ' + exigemEnd.join(', ') + '.');
  }

  var hoje = new Date();
  var fmt = function (d, f) { return Utilities.formatDate(d, cfg.fuso, f || 'dd/MM/yyyy'); };
  var maisDias = function (n) { var d = new Date(hoje.getTime()); d.setDate(d.getDate() + n); return fmt(d); };
  var comuns = {
    NOME: nomePaciente,
    DATA: fmt(hoje),
    CPF: cpfNaoInformado ? cfg.naoInformado : (cpfDigitos ? rxFormatarCpf_(cpfDigitos) : ''),
    END: endNaoInformado ? cfg.naoInformado : enderecoPaciente,
    SEXO: sexoValido ? cfg.sexoTexto[sexo] : ''
  };
  var nomeComSexo = (sexoValido && cfg.sexoTexto[sexo]) ? nomePaciente + ' (' + cfg.sexoTexto[sexo] + ')' : nomePaciente;
  var baseDe = function (m, extra) {
    var r = Object.assign({}, comuns, (m.exigeCPF || m.exigeEnd) ? { NOME: nomeComSexo } : {});
    return Object.assign(r, extra || {});
  };

  var trabalhos = [];
  receitasSel.forEach(function (op) {
    if (mapa[op]) trabalhos.push({ id: mapa[op].id, rep: baseDe(mapa[op]) });
  });
  var extras = {
    atestado: function () {
      return { DIAS_ATESTADO: String(diasAtestado), DATA_FIM_ATESTADO: maisDias(diasAtestado - 1), CID: cidOpcional };
    },
    amb: function () {
      var t = ambSemanasNum === 0 ? 'na vaga.' : (ambSemanasNum === 1 ? 'em 1 semana' : 'em ' + ambSemanasNum + ' semanas');
      return { ESPECIALIDADE: ambEspecialidade, RETORNO_SEMANAS: t };
    },
    sutura: function () {
      return { DIAS_RETIRADA_PONTOS: String(diasSutura), DATA_RETIRADA_PONTOS: maisDias(diasSutura) };
    },
    ps: function () {
      return {
        PS_DATA: psDataFormatada, PS_HORA: psHoraRaw, PS_ESPECIALIDADE: psEspecialidade,
        PS_RETORNO_TEXTO: 'no dia ' + psDataFormatada + ' às ' + psHoraRaw + ' na ' + psEspecialidade
      };
    },
    ubs: function () { return { MOTIVO_UBS: motivoUBS }; }
  };
  cfg.docs.forEach(function (d) {
    var m = mapa[cfg.rotulos[d.chave]];
    if (ativos[d.chave] && m) trabalhos.push({ id: m.id, rep: baseDe(m, extras[d.chave]()) });
  });
  if (!trabalhos.length) throw new Error('Nenhum documento pôde ser gerado. Verifique o mapeamento na planilha.');

  var pdfs = rxGerarEmParalelo_(trabalhos);
  return {
    pdfs: pdfs.map(function (b) { return Utilities.base64Encode(b); }),
    // quantos dos primeiros PDFs são receitas (o resto são os documentos opcionais)
    receitasGeradas: receitasSel.filter(function (op) { return mapa[op]; }),
    nomeArquivo: 'Documentos - ' + nomePaciente + ' - ' + fmt(hoje, 'yyyy-MM-dd HHmm') + '.pdf'
  };
}

/**
 * Gera os PDFs em 3 rodadas paralelas (copiar → trocar placeholders → exportar)
 * e apaga as cópias no fim, mesmo se der erro. Devolve os bytes de cada PDF,
 * na mesma ordem de `trabalhos`.
 *
 * Plano B: se o Google recusar alguma chamada rápida (ex.: API do Docs não
 * ativada no projeto), aquele documento é feito do jeito antigo (DriveApp /
 * DocumentApp), um por vez. Fica mais lento, mas funciona.
 */
function rxGerarEmParalelo_(trabalhos) {
  var auth = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  var ok = function (r) { return r.getResponseCode() >= 200 && r.getResponseCode() < 300; };
  var motivo = function (r) {
    try { var e = JSON.parse(r.getContentText()).error; return (e && e.message) || ('HTTP ' + r.getResponseCode()); }
    catch (x) { return 'HTTP ' + r.getResponseCode(); }
  };
  var lote = function (pedidos) {
    var resps = UrlFetchApp.fetchAll(pedidos);
    var refazer = [];
    resps.forEach(function (r, i) { if (r.getResponseCode() === 429 || r.getResponseCode() >= 500) refazer.push(i); });
    if (refazer.length) {
      Utilities.sleep(1500);
      var novas = UrlFetchApp.fetchAll(refazer.map(function (i) { return pedidos[i]; }));
      refazer.forEach(function (i, k) { resps[i] = novas[k]; });
    }
    return resps;
  };
  var avisos = [];
  var ids = [];

  try {
    // Rodada A: copiar todos os modelos
    var respA = lote(trabalhos.map(function (t) {
      return {
        url: 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(t.id) + '/copy?supportsAllDrives=true&fields=id',
        method: 'post', contentType: 'application/json', headers: auth, muteHttpExceptions: true,
        payload: JSON.stringify({ name: '_tmp_sina_' + Utilities.getUuid() })
      };
    }));
    respA.forEach(function (r, i) {
      if (ok(r)) { ids[i] = JSON.parse(r.getContentText()).id; return; }
      avisos.push('copiar: ' + motivo(r));
      ids[i] = DriveApp.getFileById(trabalhos[i].id).makeCopy('_tmp_sina_' + Utilities.getUuid()).getId();
    });

    // Rodada B: trocar os placeholders (corpo, cabeçalho e rodapé numa chamada só).
    // replaceAllText não aceita regex: mandamos <<CHAVE>> e << CHAVE >>.
    var respB = lote(trabalhos.map(function (t, i) {
      var reqs = [];
      Object.keys(t.rep).forEach(function (k) {
        var valor = t.rep[k] == null ? '' : String(t.rep[k]);
        ['<<' + k + '>>', '<< ' + k + ' >>'].forEach(function (alvo) {
          reqs.push({ replaceAllText: { containsText: { text: alvo, matchCase: true }, replaceText: valor } });
        });
      });
      return {
        url: 'https://docs.googleapis.com/v1/documents/' + ids[i] + ':batchUpdate',
        method: 'post', contentType: 'application/json', headers: auth, muteHttpExceptions: true,
        payload: JSON.stringify({ requests: reqs })
      };
    }));
    respB.forEach(function (r, i) {
      if (ok(r)) return;
      avisos.push('preencher: ' + motivo(r));
      rxPreencherDoJeitoAntigo_(ids[i], trabalhos[i].rep);
    });

    // Rodada C: exportar como PDF
    var respC = lote(ids.map(function (id) {
      return {
        url: 'https://www.googleapis.com/drive/v3/files/' + id + '/export?mimeType=application/pdf',
        method: 'get', headers: auth, muteHttpExceptions: true
      };
    }));
    var pdfs = respC.map(function (r, i) {
      if (ok(r)) return r.getContent();
      avisos.push('exportar: ' + motivo(r));
      return DriveApp.getFileById(ids[i]).getAs('application/pdf').getBytes();
    });
    if (avisos.length) Logger.log('Plano B usado: ' + avisos.join(' | '));
    return pdfs;
  } finally {
    // Limpeza: apaga de vez (não fica na lixeira com dados do paciente)
    var criadas = ids.filter(function (x) { return x; });
    if (criadas.length) {
      var respD = [];
      try {
        respD = UrlFetchApp.fetchAll(criadas.map(function (id) {
          return {
            url: 'https://www.googleapis.com/drive/v3/files/' + id + '?supportsAllDrives=true',
            method: 'delete', headers: auth, muteHttpExceptions: true
          };
        }));
      } catch (e) { /* cai no plano B abaixo */ }
      criadas.forEach(function (id, i) {
        if (respD[i] && ok(respD[i])) return;
        try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* ignora */ }
      });
    }
  }
}

// Troca os placeholders <<CHAVE>> (com espaços opcionais) no corpo, cabeçalho e rodapé.
function rxPreencherDoJeitoAntigo_(docId, rep) {
  var doc = DocumentApp.openById(docId);
  var partes = [doc.getBody()];
  try { if (doc.getHeader()) partes.push(doc.getHeader()); } catch (e) { /* sem cabeçalho */ }
  try { if (doc.getFooter()) partes.push(doc.getFooter()); } catch (e) { /* sem rodapé */ }
  partes.forEach(function (el) {
    Object.keys(rep).forEach(function (k) {
      var valor = (rep[k] == null ? '' : String(rep[k])).replace(/\$/g, '\\$');
      el.replaceText('<<\\s*' + k + '\\s*>>', valor);
    });
  });
  doc.saveAndClose();
}

/** ---------------- Prévia da Carta à UBS ---------------- **/

function rxContextoUBS() {
  try {
    var cfg = rxCfg_();
    var m = rxMapeamento_()[cfg.rotulos.ubs];
    if (!m) return { ok: false, erro: 'Modelo de "Carta à UBS" não encontrado no mapeamento.' };
    var texto = DocumentApp.openById(m.id).getBody().getText();
    var match = /<<\s*MOTIVO_UBS\s*>>/.exec(texto);
    if (!match) return { ok: false, erro: 'Placeholder <<MOTIVO_UBS>> não encontrado no modelo.' };
    var idx = match.index, fim = idx + match[0].length;
    var antes = texto.substring(Math.max(0, idx - 250), idx);
    var depois = texto.substring(fim, fim + 250);
    var corteA = Math.max(antes.lastIndexOf('.'), antes.lastIndexOf('\n'));
    if (corteA !== -1) antes = antes.substring(corteA + 1);
    antes = antes.replace(/^\s+/, '');
    var cands = [depois.indexOf('.'), depois.indexOf('\n')].filter(function (i) { return i !== -1; });
    depois = depois.substring(0, cands.length ? Math.min.apply(null, cands) + 1 : depois.length);
    var hoje = Utilities.formatDate(new Date(), cfg.fuso, 'dd/MM/yyyy');
    antes = antes.replace(/<<\s*DATA\s*>>/g, hoje);
    depois = depois.replace(/<<\s*DATA\s*>>/g, hoje);
    return { ok: true, antes: antes, depois: depois };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

/** ---------------- Exportar modelos para a Sina ---------------- **/

/**
 * Devolve o texto dos modelos da planilha, em lotes (para caber no tempo de
 * uma chamada). opcoes: { inicio, qtd }.
 * Cada item: { nome, chave (atestado|amb|sutura|ps|ubs|null), texto, exigeCPF,
 *              exigeEnd, deitado, a5, erro? }
 * Texto: parágrafo todo em negrito vira **linha**; listas numeradas ganham "1.".
 */
function rxExportarModelos(opcoes) {
  var cfg = rxCfg_();
  CacheService.getScriptCache().remove('rx_mapa');
  var mapa = rxMapeamento_();
  var chaves = {};
  Object.keys(cfg.rotulos).forEach(function (k) { chaves[cfg.rotulos[k]] = k; });
  var nomes = Object.keys(mapa).sort(function (a, b) {
    // documentos opcionais primeiro, depois as receitas em ordem alfabética
    var ca = chaves[a] ? 0 : 1, cb = chaves[b] ? 0 : 1;
    return ca - cb || a.localeCompare(b, 'pt-BR');
  });
  var inicio = Math.max(0, parseInt((opcoes && opcoes.inicio) || 0, 10));
  var qtd = Math.min(15, Math.max(1, parseInt((opcoes && opcoes.qtd) || 6, 10)));
  var itens = nomes.slice(inicio, inicio + qtd).map(function (nome) {
    var m = mapa[nome];
    var item = { nome: nome, chave: chaves[nome] || null, exigeCPF: !!m.exigeCPF, exigeEnd: !!m.exigeEnd };
    try {
      var doc = DocumentApp.openById(m.id);
      var corpo = doc.getBody();
      var w = corpo.getPageWidth(), h = corpo.getPageHeight();
      item.deitado = w > h;
      item.a5 = Math.min(w, h) < 480;
      var extra = {};
      item.texto = rxTextoDoCorpo_(corpo, extra);
      item.duasVias = !!extra.duasVias;
      if (extra.imagem) item.imagem = extra.imagem;
    } catch (e) {
      item.erro = e.message;
      item.texto = '';
    }
    return item;
  });
  return { total: nomes.length, inicio: inicio, itens: itens, proximo: inicio + itens.length < nomes.length ? inicio + itens.length : null };
}

function rxTextoDoCorpo_(corpo, extra) {
  extra = extra || {};
  var linhas = [];
  var contadores = {};
  var tipos = DocumentApp.ElementType;
  var negritoTotal = function (el) {
    try { var t = el.editAsText(); return t.getText().trim() && t.isBold() === true; } catch (e) { return false; }
  };
  var porParagrafo = function (el) {
    // imagens e quebras de página dentro do parágrafo viram marcadores
    var temImagem = false, temQuebra = false;
    for (var k = 0; k < el.getNumChildren(); k++) {
      var filho = el.getChild(k), tf = filho.getType();
      if (tf === tipos.PAGE_BREAK) temQuebra = true;
      if (tf === tipos.INLINE_IMAGE) { temImagem = true; rxGuardarImagem_(filho, extra); }
    }
    try {
      var soltas = el.getPositionedImages();
      if (soltas && soltas.length) { temImagem = true; rxGuardarImagem_(soltas[0], extra); }
    } catch (e) { /* parágrafo sem imagens posicionadas */ }
    if (temImagem) linhas.push('[[imagem]]');
    var txt = el.getText().replace(/\u000b/g, '\n').replace(/\s+$/, '');
    if (el.getType() === tipos.LIST_ITEM) {
      var id = el.getListId(), nivel = el.getNestingLevel();
      var chave = id + ':' + nivel;
      var recuo = new Array(nivel + 1).join('   ');
      var glifo = el.getGlyphType();
      var numerado = [DocumentApp.GlyphType.NUMBER, DocumentApp.GlyphType.LATIN_LOWER, DocumentApp.GlyphType.LATIN_UPPER,
        DocumentApp.GlyphType.ROMAN_LOWER, DocumentApp.GlyphType.ROMAN_UPPER].indexOf(glifo) !== -1;
      contadores[chave] = (contadores[chave] || 0) + 1;
      txt = recuo + (numerado ? contadores[chave] + '. ' : '• ') + txt.trim();
    }
    if (txt.trim() && negritoTotal(el)) txt = '**' + txt.trim() + '**';
    if (txt.trim() || !temImagem) linhas.push(txt);
    if (temQuebra) linhas.push('[[nova página]]');
  };
  for (var i = 0; i < corpo.getNumChildren(); i++) {
    var el = corpo.getChild(i);
    var tipo = el.getType();
    if (tipo === tipos.PARAGRAPH || tipo === tipos.LIST_ITEM) porParagrafo(el);
    else if (tipo === tipos.TABLE) rxTabelaEmTexto_(el, linhas, porParagrafo, tipos, extra);
  }
  // tira linhas em branco repetidas e as das pontas
  var out = [];
  linhas.forEach(function (l) { if (l.trim() || (out.length && out[out.length - 1].trim())) out.push(l); });
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.join('\n');
}

// Guarda a 1ª imagem do documento como data URL (PNG/JPEG, até ~1,4 MB).
function rxGuardarImagem_(img, extra) {
  if (extra.imagem || extra.imagemErro) return;
  try {
    var blob = img.getBlob();
    var tipo = String(blob.getContentType() || '').toLowerCase();
    if (tipo !== 'image/png' && tipo !== 'image/jpeg') { blob = blob.getAs('image/png'); tipo = 'image/png'; }
    var b64 = Utilities.base64Encode(blob.getBytes());
    if (b64.length > 1950000) { extra.imagemErro = 'grande demais'; return; }
    extra.imagem = 'data:' + tipo + ';base64,' + b64;
  } catch (e) {
    extra.imagemErro = e.message;
  }
}

// Tabela: cada célula vira o seu bloco de linhas (mantém as quebras de parágrafo).
// Duas colunas iguais (1ª e 2ª via lado a lado) viram uma só, e marca extra.duasVias.
function rxTabelaEmTexto_(tab, linhas, porParagrafo, tipos, extra) {
  var celulaEmLinhas = function (cel) {
    var antes = linhas.length;
    for (var k = 0; k < cel.getNumChildren(); k++) {
      var f = cel.getChild(k), t = f.getType();
      if (t === tipos.PARAGRAPH || t === tipos.LIST_ITEM) porParagrafo(f);
      else if (t === tipos.TABLE) rxTabelaEmTexto_(f, linhas, porParagrafo, tipos, extra);
    }
    return linhas.splice(antes, linhas.length - antes);
  };
  var colunas = [];
  for (var r = 0; r < tab.getNumRows(); r++) {
    var linha = tab.getRow(r);
    for (var c = 0; c < linha.getNumCells(); c++) {
      colunas[c] = colunas[c] || [];
      colunas[c].push(celulaEmLinhas(linha.getCell(c)));
    }
  }
  // compara as colunas sem as linhas "1ª via…/2ª via…", que mudam de uma para a outra
  var texto = function (col) {
    return col.map(function (b) {
      return b.filter(function (l) { return !/^\W*\d\s*[ªa°º.]?\s*via\b/i.test(l.replace(/\*\*/g, '').trim()); }).join('\n');
    }).join('\n').replace(/\s+/g, ' ').trim();
  };
  if (colunas.length === 2 && texto(colunas[0]) && texto(colunas[0]) === texto(colunas[1])) {
    extra.duasVias = true;
    colunas = [colunas[0]];
    linhas.push('[[duas vias]]'); // a Sina põe as duas vias lado a lado nesta folha
  }
  // linha a linha da tabela; dentro da linha, célula por célula
  var nLinhas = colunas.length ? colunas[0].length : 0;
  for (var i = 0; i < nLinhas; i++) {
    for (var j = 0; j < colunas.length; j++) {
      var bloco = (colunas[j][i] || []).filter(function (x, n, a) { return x.trim() || (n > 0 && a[n - 1].trim()); });
      if (bloco.length) { Array.prototype.push.apply(linhas, bloco); }
    }
  }
}

/** ---------------- Mapeamento (planilha) ---------------- **/

// Colunas: A OpcaoForms | B DocID (ID ou URL) | C título (não usado) | D Exige
// Fica 5 min em cache para não ler a planilha a cada chamada.
function rxMapeamento_() {
  var cache = CacheService.getScriptCache();
  var emCache = cache.get('rx_mapa');
  if (emCache) return JSON.parse(emCache);
  var cfg = rxCfg_();
  var sh = SpreadsheetApp.openById(cfg.planilhaId).getSheetByName(cfg.aba);
  if (!sh) throw new Error('Crie a aba "' + cfg.aba + '" com as colunas: OpcaoForms | DocID | TituloOpcionalNoDocumento | Exige');
  var last = sh.getLastRow();
  var map = {};
  if (last >= 2) {
    var numCols = Math.max(3, Math.min(4, sh.getLastColumn()));
    sh.getRange(2, 1, last - 1, numCols).getValues().forEach(function (r) {
      var opc = String(r[0] || '').trim();
      var id = rxDocId_(r[1]);
      var ex = numCols >= 4 ? rxExige_(r[3]) : { cpf: false, end: false };
      if (opc && id) map[opc] = { id: id, exigeCPF: ex.cpf, exigeEnd: ex.end };
    });
  }
  try { cache.put('rx_mapa', JSON.stringify(map), 300); } catch (e) { /* grande demais: sem cache */ }
  return map;
}

/** Rode pelo editor depois de mexer na planilha, se não quiser esperar 5 min. */
function rxLimparCache() {
  CacheService.getScriptCache().remove('rx_mapa');
}

function rxDocId_(val) {
  val = String(val || '').trim();
  if (!val) return '';
  var m = val.match(/\/d\/([a-zA-Z0-9_-]+)/); if (m) return m[1];
  m = val.match(/[?&]id=([a-zA-Z0-9_-]+)/); if (m) return m[1];
  return val;
}

function rxExige_(v) {
  if (v === true) return { cpf: true, end: true };
  var s = String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
  if (!s || s === 'FALSE' || s === 'FALSO') return { cpf: false, end: false };
  var cpf = s.indexOf('CPF') !== -1, end = s.indexOf('END') !== -1;
  if (cpf || end) return { cpf: cpf, end: end };
  if (rxCfg_().valoresAntigosExige.indexOf(s) !== -1) return { cpf: true, end: true };
  return { cpf: false, end: false };
}

/** ---------------- CPF ---------------- **/

function rxDigitos_(v) { return String(v || '').replace(/\D/g, ''); }

function rxCpfValido_(cpf) {
  cpf = rxDigitos_(cpf);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  var dv = function (base, peso) {
    var soma = 0;
    for (var i = 0; i < base.length; i++) soma += parseInt(base[i], 10) * (peso - i);
    var resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return dv(cpf.substring(0, 9), 10) === parseInt(cpf[9], 10) && dv(cpf.substring(0, 10), 11) === parseInt(cpf[10], 10);
}

function rxFormatarCpf_(cpf) {
  cpf = rxDigitos_(cpf);
  return cpf.length === 11 ? cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : cpf;
}

/** ---------------- CID-11 (API da OMS) ---------------- **/

function rxIcdToken_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('icd_token');
  if (cached) return cached;

  const props = PropertiesService.getScriptProperties();
  const clientId = props.getProperty('ICD_CLIENT_ID');
  const clientSecret = props.getProperty('ICD_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    throw new Error('Credenciais da API do CID-11 não configuradas (ICD_CLIENT_ID / ICD_CLIENT_SECRET nas Propriedades do script).');
  }

  const response = UrlFetchApp.fetch('https://icdaccessmanagement.who.int/connect/token', {
    method: 'post',
    payload: {
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'icdapi_access',
      grant_type: 'client_credentials'
    },
    muteHttpExceptions: true
  });

  const data = JSON.parse(response.getContentText());
  if (!data.access_token) {
    throw new Error('Falha ao autenticar na API do CID-11: ' + response.getContentText());
  }
  cache.put('icd_token', data.access_token, 55 * 60);
  return data.access_token;
}

/**
 * Busca a patologia digitada na API do CID-11 e retorna uma lista de
 * { titulo, codigo } pronta para exibir na barra de busca do front-end.
 * Chamada pela Sina (doPost).
 */
function rxBuscarCID11(termo) {
  termo = (termo || '').toString().trim();
  if (termo.length < 3) return { ok: true, resultados: [] };

  let token;
  try {
    token = rxIcdToken_();
  } catch (e) {
    Logger.log('Erro CID-11: ' + e.message);
    return { ok: false, erro: e.message, resultados: [] };
  }

  // Se o termo parece um código CID (ex.: "ND56.2", "1A00"), tenta achar
  // a patologia correspondente pelo endpoint de código antes de buscar por nome.
  const pareceCodigo = /^[A-Za-z0-9]{2,4}(\.[A-Za-z0-9]{1,4})?$/.test(termo) && /\d/.test(termo);
  if (pareceCodigo) {
    let porCodigo = rxCidPorCodigo_(termo, token, 'pt');
    if (porCodigo && porCodigo.httpStatus === 404) {
      porCodigo = rxCidPorCodigo_(termo, token, 'en');
    }
    if (porCodigo && porCodigo.ok) {
      return { ok: true, resultados: [porCodigo.resultado] };
    }
    // Se não achou como código válido, cai para a busca normal por nome abaixo.
  }

  // Tenta em português primeiro; se a API não tiver tradução disponível (404),
  // repete a mesma busca em inglês para não deixar a busca travada.
  let resp = rxCidBusca_(termo, token, 'pt');
  if (resp.httpStatus === 404) {
    Logger.log('CID-11: sem tradução PT para "' + termo + '", tentando em EN.');
    resp = rxCidBusca_(termo, token, 'en');
  }

  if (!resp.ok) {
    return { ok: false, erro: resp.erro, resultados: [] };
  }

  const resultados = (resp.data.destinationEntities || [])
    .map(item => ({
      titulo: String(item.title || '').replace(/<[^>]*>/g, ''), // remove <em> de destaque
      codigo: (item.theCode || '').split('&')[0] // remove extensão de pós-coordenação (ex.: "&XA0NK8"), mantém só o código principal
    }))
    .filter(item => item.codigo); // só mostra itens realmente codificáveis

  return { ok: true, resultados: resultados };
}

/**
 * Busca a patologia a partir de um código CID-11 exato usando o endpoint
 * "codeinfo" (localiza o código) seguido de uma consulta à entidade (pega o título).
 * Retorna { ok:false, httpStatus:404 } se o código não existir na base,
 * permitindo que rxBuscarCID11 caia de volta para a busca por nome.
 */
function rxCidPorCodigo_(codigo, token, idioma) {
  const urlCodeinfo = 'https://id.who.int/icd/release/11/' + rxCfg_().icdRelease + '/mms/codeinfo/' + encodeURIComponent(codigo);

  const respCodeinfo = UrlFetchApp.fetch(urlCodeinfo, {
    method: 'get',
    headers: {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json',
      'Accept-Language': idioma,
      'API-Version': 'v2'
    },
    muteHttpExceptions: true
  });

  const statusCodeinfo = respCodeinfo.getResponseCode();
  if (statusCodeinfo !== 200) {
    return { ok: false, httpStatus: statusCodeinfo };
  }

  let dataCodeinfo;
  try {
    dataCodeinfo = JSON.parse(respCodeinfo.getContentText());
  } catch (e) {
    return { ok: false, httpStatus: statusCodeinfo, erro: 'Resposta inválida da API do CID-11 (codeinfo).' };
  }

  const stemId = (dataCodeinfo.stemId || '').replace(/^http:\/\//, 'https://');
  if (!stemId) {
    return { ok: false, httpStatus: statusCodeinfo, erro: 'Código não retornou entidade correspondente.' };
  }

  const respEntidade = UrlFetchApp.fetch(stemId, {
    method: 'get',
    headers: {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json',
      'Accept-Language': idioma,
      'API-Version': 'v2'
    },
    muteHttpExceptions: true
  });

  if (respEntidade.getResponseCode() !== 200) {
    return { ok: false, httpStatus: respEntidade.getResponseCode(), erro: 'Falha ao buscar detalhes do código.' };
  }

  let dataEntidade;
  try {
    dataEntidade = JSON.parse(respEntidade.getContentText());
  } catch (e) {
    return { ok: false, erro: 'Resposta inválida da API do CID-11 (entidade).' };
  }

  // O título pode vir como string simples ou como objeto {"@value": "..."} dependendo do endpoint.
  let titulo = dataEntidade.title;
  if (titulo && typeof titulo === 'object' && titulo['@value']) titulo = titulo['@value'];
  titulo = String(titulo || '').replace(/<[^>]*>/g, '');

  return {
    ok: true,
    resultado: {
      titulo: titulo || codigo,
      codigo: (dataCodeinfo.stemCode || dataCodeinfo.code || codigo).split('&')[0]
    }
  };
}

/** Chama o endpoint de busca do CID-11 num idioma específico. Uso interno de rxBuscarCID11. */
function rxCidBusca_(termo, token, idioma) {
  // O "%" no final ativa busca por completação de palavra na API do CID-11,
  // permitindo achar resultados mesmo com o termo ainda incompleto (ex.: "fra" -> "fratura").
  const termoBusca = termo + '%';

  const url = 'https://id.who.int/icd/release/11/' + rxCfg_().icdRelease + '/mms/search'
    + '?q=' + encodeURIComponent(termoBusca)
    + '&useFlexisearch=false'
    + '&flatResults=true'
    + '&medicalCodingMode=true';

  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: {
      'Authorization': 'Bearer ' + token,
      'Accept': 'application/json',
      'Accept-Language': idioma,
      'API-Version': 'v2'
    },
    muteHttpExceptions: true
  });

  const status = response.getResponseCode();
  if (status !== 200) {
    Logger.log('Erro HTTP CID-11 (' + status + ', idioma=' + idioma + '): ' + response.getContentText());
    return { ok: false, httpStatus: status, erro: 'Erro HTTP ' + status + ' na API do CID-11.' };
  }

  try {
    return { ok: true, httpStatus: status, data: JSON.parse(response.getContentText()) };
  } catch (e) {
    Logger.log('Resposta inesperada da API do CID-11: ' + response.getContentText());
    return { ok: false, httpStatus: status, erro: 'Resposta inválida da API do CID-11.' };
  }
}
