// =============================================================================
// Camada que imita o Apps Script (SpreadsheetApp, PropertiesService, …) dentro
// da VM do servidor. Roda no MESMO script que o Code.gs e o Calibrador.gs, então
// as datas criadas aqui são do mesmo "realm" (instanceof Date funciona).
//
// Entrada: globalThis.__ENTRADA (string JSON) com as linhas do banco.
// Saída:   __exportar() devolve o estado original e o atual, já convertidos para
//          os tipos do banco; o servidor compara e grava só o que mudou.
// =============================================================================
var __SHIM = (function () {
  'use strict';
  const ENTRADA = JSON.parse(globalThis.__ENTRADA);
  const TZ = 'America/Sao_Paulo';
  const logs = [];

  // ---------------------------------------------------------------------------
  // Conversões célula <-> banco
  // ---------------------------------------------------------------------------
  function vazio(v) {
    return v === '' || v === null || v === undefined || (typeof v === 'number' && isNaN(v));
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function dataLocalISO(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function serialParaData(n) {
    // série do Sheets: dias desde 30/12/1899
    const base = new Date(1899, 11, 30);
    return new Date(base.getTime() + Math.round(n * 86400000));
  }
  function dataParaSerialLocal(d) {
    const base = new Date(1899, 11, 30);
    return (d.getTime() - base.getTime()) / 86400000;
  }
  function textoParaData(s) {
    const t = String(s).trim();
    let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(t);
    return isNaN(d.getTime()) ? null : d;
  }
  function paraNumero(v) {
    if (vazio(v)) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Date) return dataParaSerialLocal(v);
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
      // célula numérica que a planilha formatou como data (vem como ISO na exportação)
      const d = new Date(v);
      if (!isNaN(d.getTime())) return dataParaSerialLocal(d);
    }
    const n = Number(String(v).trim().replace(/\s/g, '').replace(',', '.'));
    return isFinite(n) ? n : null;
  }

  function celulaParaBanco(v, tipo) {
    switch (tipo) {
      case 'text':
        if (vazio(v)) return null;
        if (v instanceof Date) return v.toISOString();
        return String(v);
      case 'int': {
        const n = paraNumero(v);
        return n === null ? null : Math.round(n);
      }
      case 'num':
        return paraNumero(v);
      case 'bool':
        if (vazio(v)) return null;
        if (typeof v === 'boolean') return v;
        if (typeof v === 'number') return v !== 0;
        return /^(true|verdadeiro|sim|1|x)$/i.test(String(v).trim());
      case 'date': {
        if (vazio(v)) return null;
        let d = null;
        if (v instanceof Date) d = v;
        else if (typeof v === 'number') d = serialParaData(v);
        else d = textoParaData(v);
        return d && !isNaN(d.getTime()) ? dataLocalISO(d) : null;
      }
      case 'ts': {
        if (vazio(v)) return null;
        let d = null;
        if (v instanceof Date) d = v;
        else if (typeof v === 'number') d = serialParaData(v);
        else d = textoParaData(v);
        return d && !isNaN(d.getTime()) ? d.toISOString() : null;
      }
      default:
        return vazio(v) ? null : v;
    }
  }

  function bancoParaCelula(v, tipo) {
    if (v === null || v === undefined) return '';
    switch (tipo) {
      case 'date': {
        const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
        return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : '';
      }
      case 'ts': {
        const d = new Date(v);
        return isNaN(d.getTime()) ? '' : d;
      }
      case 'int':
      case 'num':
        return Number(v);
      case 'bool':
        return !!v;
      default:
        return String(v);
    }
  }

  // ---------------------------------------------------------------------------
  // Aba e intervalo
  // ---------------------------------------------------------------------------
  function criarAba(nome, linhas) {
    const aba = { nome, linhas }; // linhas[i] = { id, v: [] } ; linhas[0] = cabeçalho
    const api = {
      getName: () => nome,
      getSheetName: () => nome,
      getLastRow() {
        for (let i = aba.linhas.length - 1; i >= 0; i--) {
          if (aba.linhas[i].v.some(c => !vazio(c))) return i + 1;
        }
        return 0;
      },
      getLastColumn() {
        let max = 0;
        aba.linhas.forEach(l => {
          for (let j = l.v.length - 1; j >= 0; j--) {
            if (!vazio(l.v[j])) { max = Math.max(max, j + 1); break; }
          }
        });
        return max;
      },
      getMaxRows() { return Math.max(1000, aba.linhas.length); },
      getMaxColumns() { return Math.max(26, api.getLastColumn()); },
      getRange(a, b, c, d) {
        if (typeof a === 'string') return intervaloA1(a);
        return criarIntervalo(Number(a), Number(b), c === undefined ? 1 : Number(c), d === undefined ? 1 : Number(d));
      },
      getDataRange() {
        return criarIntervalo(1, 1, Math.max(1, api.getLastRow()), Math.max(1, api.getLastColumn()));
      },
      appendRow(valores) {
        const ultima = api.getLastRow();
        aba.linhas.length = Math.max(ultima, 0);
        aba.linhas.push({ id: null, v: (valores || []).map(normalizarEntrada) });
        return proxyAba;
      },
      deleteRow(n) {
        if (n >= 1 && n <= aba.linhas.length) aba.linhas.splice(n - 1, 1);
        return proxyAba;
      },
      deleteRows(n, qtd) {
        if (n >= 1) aba.linhas.splice(n - 1, qtd);
        return proxyAba;
      },
      insertRowBefore(n) { aba.linhas.splice(n - 1, 0, { id: null, v: [] }); return proxyAba; },
      insertRowAfter(n) { aba.linhas.splice(n, 0, { id: null, v: [] }); return proxyAba; },
      clear() { aba.linhas = []; return proxyAba; },
      clearContents() { aba.linhas = []; return proxyAba; },
      getParent: () => planilha
    };

    function intervaloA1(a1) {
      const m = String(a1).replace(/^.*!/, '').match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i);
      if (!m) throw new Error('Intervalo A1 não suportado: ' + a1);
      const col = s => s.toUpperCase().split('').reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0);
      const r1 = Number(m[2]), c1 = col(m[1]);
      const r2 = m[4] ? Number(m[4]) : r1, c2 = m[3] ? col(m[3]) : c1;
      return criarIntervalo(r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    }

    function garantirLinha(i) {
      while (aba.linhas.length <= i) aba.linhas.push({ id: null, v: [] });
      return aba.linhas[i];
    }

    function criarIntervalo(r, c, nr, nc) {
      if (!(r >= 1) || !(c >= 1) || !(nr >= 1) || !(nc >= 1)) {
        throw new Error(`Intervalo inválido em ${nome}: (${r}, ${c}, ${nr}, ${nc})`);
      }
      const rg = {
        getRow: () => r,
        getColumn: () => c,
        getNumRows: () => nr,
        getNumColumns: () => nc,
        getLastRow: () => r + nr - 1,
        getSheet: () => proxyAba,
        getValues() {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const linha = aba.linhas[r - 1 + i];
            const vals = [];
            for (let j = 0; j < nc; j++) {
              const v = linha ? linha.v[c - 1 + j] : undefined;
              vals.push(v === undefined || v === null ? '' : v);
            }
            out.push(vals);
          }
          return out;
        },
        getDisplayValues() {
          return rg.getValues().map(l => l.map(v => (v instanceof Date ? Utilities.formatDate(v, TZ, 'dd/MM/yyyy') : String(v))));
        },
        getValue() { return rg.getValues()[0][0]; },
        setValues(vals) {
          if (!Array.isArray(vals) || vals.length !== nr) {
            throw new Error(`setValues em ${nome}: esperado ${nr} linha(s), recebido ${vals && vals.length}`);
          }
          for (let i = 0; i < nr; i++) {
            const linha = garantirLinha(r - 1 + i);
            const src = vals[i] || [];
            if (src.length !== nc) {
              throw new Error(`setValues em ${nome}: esperado ${nc} coluna(s), recebido ${src.length}`);
            }
            for (let j = 0; j < nc; j++) linha.v[c - 1 + j] = normalizarEntrada(src[j]);
          }
          return proxyRg;
        },
        setValue(v) {
          for (let i = 0; i < nr; i++) {
            const linha = garantirLinha(r - 1 + i);
            for (let j = 0; j < nc; j++) linha.v[c - 1 + j] = normalizarEntrada(v);
          }
          return proxyRg;
        },
        clearContent() {
          for (let i = 0; i < nr; i++) {
            const linha = aba.linhas[r - 1 + i];
            if (!linha) continue;
            for (let j = 0; j < nc; j++) linha.v[c - 1 + j] = '';
          }
          return proxyRg;
        },
        clear() { return rg.clearContent(); }
      };
      const proxyRg = comFallbackSimples(rg);
      return proxyRg;
    }

    const proxyAba = comFallbackSimples(api);
    aba.api = proxyAba;
    aba.raw = () => aba.linhas;
    return aba;
  }

  function comFallbackSimples(obj) {
    const p = new Proxy(obj, {
      get(o, prop) {
        if (prop in o) return o[prop];
        if (typeof prop !== 'string' || prop === 'then') return undefined;
        return function () { return p; };
      }
    });
    return p;
  }

  function normalizarEntrada(v) {
    if (v === undefined || v === null) return '';
    return v;
  }

  // ---------------------------------------------------------------------------
  // Montagem das abas a partir da entrada
  // ---------------------------------------------------------------------------
  const abas = {};       // nome -> aba
  const defs = ENTRADA.abas || {};
  Object.keys(defs).forEach(nome => {
    const def = defs[nome];
    const linhas = [{ id: null, v: def.cabecalho.slice() }];
    (def.linhas || []).forEach(l => {
      linhas.push({ id: l.id, v: l.v.map((x, j) => bancoParaCelula(x, def.tipos[j])) });
    });
    abas[nome] = criarAba(nome, linhas);
  });

  // SETTINGS: cabeçalho + 1 linha; montada só na 1ª chamada (precisa de HEADERS do Code.gs)
  const settingsEntrada = (ENTRADA.especiais && ENTRADA.especiais.SETTINGS) || {};
  let settingsMontado = false;
  function montarSettings() {
    if (settingsMontado) return;
    settingsMontado = true;
    const chaves = Object.keys(settingsEntrada);
    const cab = (typeof HEADERS !== 'undefined' && HEADERS.SETTINGS) ? HEADERS.SETTINGS.slice() : chaves;
    const padroes = (typeof DEFAULT_SETTINGS !== 'undefined') ? DEFAULT_SETTINGS : {};
    const linhas = [{ id: null, v: cab.slice() }];
    if (chaves.length) {
      linhas.push({ id: null, v: cab.map(k => (k in settingsEntrada ? settingsEntrada[k] : (k in padroes ? padroes[k] : ''))) });
    }
    abas.SETTINGS = criarAba('SETTINGS', linhas);
  }

  // CALIBRACAO: relatório livre do calibrador (matriz de células)
  const calibEntrada = ENTRADA.especiais && ENTRADA.especiais.CALIBRACAO;
  if (Array.isArray(calibEntrada) && calibEntrada.length) {
    abas.CALIBRACAO = criarAba('CALIBRACAO', calibEntrada.map(l => ({ id: null, v: l.slice() })));
  }

  // ---------------------------------------------------------------------------
  // Exportação (para o servidor gravar o que mudou)
  // ---------------------------------------------------------------------------
  function exportarAba(nome) {
    const def = defs[nome];
    const aba = abas[nome];
    if (!def || !aba) return null;
    const linhas = aba.raw();
    const cab = (linhas[0] ? linhas[0].v : []).map(h => String(h || '').trim());
    const idx = def.cabecalho.map(h => cab.indexOf(h));
    const out = [];
    for (let i = 1; i < linhas.length; i++) {
      const l = linhas[i];
      if (!l.v.some(c => !vazio(c))) continue; // linha vazia = apagada
      out.push({ id: l.id, v: def.tipos.map((t, j) => (idx[j] < 0 ? null : celulaParaBanco(l.v[idx[j]], t))) });
    }
    return out;
  }

  function exportarTudo() {
    const r = { abas: {} };
    Object.keys(defs).forEach(n => { r.abas[n] = exportarAba(n); });
    if (abas.SETTINGS && settingsMontado) {
      const l = abas.SETTINGS.raw();
      if (l.length >= 2) {
        const obj = {};
        l[0].v.forEach((h, j) => {
          const k = String(h || '').trim();
          if (!k) return;
          const v = l[1].v[j];
          obj[k] = v instanceof Date ? v.toISOString() : (vazio(v) ? null : v);
        });
        r.settings = obj;
      } else {
        r.settings = {};
      }
    } else {
      r.settings = settingsEntrada;
    }
    r.calibracao = abas.CALIBRACAO
      ? abas.CALIBRACAO.raw().map(l => l.v.map(c => (c instanceof Date ? c.toISOString() : (vazio(c) ? '' : c))))
      : (calibEntrada || null);
    r.props = Object.assign({}, props);
    return r;
  }

  // ---------------------------------------------------------------------------
  // Serviços do Apps Script
  // ---------------------------------------------------------------------------
  const planilha = comFallbackSimples({
    getSheetByName(n) {
      if (n === 'SETTINGS') montarSettings();
      return abas[n] ? abas[n].api : null;
    },
    insertSheet(n) {
      if (n === 'SETTINGS') { montarSettings(); return abas.SETTINGS.api; }
      if (!abas[n]) abas[n] = criarAba(n, []);
      return abas[n].api;
    },
    getSheets() { montarSettings(); return Object.keys(abas).map(n => abas[n].api); },
    getName: () => 'Residência',
    getId: () => ENTRADA.userId || '',
    getUrl: () => '',
    getSpreadsheetTimeZone: () => TZ
  });

  const props = Object.assign({}, ENTRADA.props || {});
  const servicoProps = comFallbackSimples({
    getProperty: k => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
    setProperty(k, v) { props[String(k)] = String(v); return servicoProps; },
    deleteProperty(k) { delete props[k]; return servicoProps; },
    getProperties: () => Object.assign({}, props),
    getKeys: () => Object.keys(props),
    setProperties(obj, apagarOutras) {
      if (apagarOutras) Object.keys(props).forEach(k => delete props[k]);
      Object.keys(obj || {}).forEach(k => { props[k] = String(obj[k]); });
      return servicoProps;
    },
    deleteAllProperties() { Object.keys(props).forEach(k => delete props[k]); return servicoProps; }
  });

  const trava = { waitLock() {}, tryLock() { return true; }, releaseLock() {}, hasLock() { return true; } };

  function formatarData(d, _tz, fmt) {
    const data = d instanceof Date ? d : new Date(d);
    const map = {
      yyyy: String(data.getFullYear()),
      yy: String(data.getFullYear()).slice(-2),
      MM: pad(data.getMonth() + 1),
      M: String(data.getMonth() + 1),
      dd: pad(data.getDate()),
      d: String(data.getDate()),
      HH: pad(data.getHours()),
      H: String(data.getHours()),
      mm: pad(data.getMinutes()),
      ss: pad(data.getSeconds()),
      SSS: String(data.getMilliseconds()).padStart(3, '0')
    };
    return String(fmt).replace(/'([^']*)'|yyyy|yy|SSS|MM|M|dd|d|HH|H|mm|ss/g, (t, lit) => (lit !== undefined ? lit : map[t]));
  }

  globalThis.SpreadsheetApp = comFallbackSimples({
    getActiveSpreadsheet: () => planilha,
    getActive: () => planilha,
    openById: () => planilha,
    flush() {}
  });
  globalThis.PropertiesService = {
    getScriptProperties: () => servicoProps,
    getDocumentProperties: () => servicoProps,
    getUserProperties: () => servicoProps
  };
  globalThis.LockService = {
    getScriptLock: () => trava,
    getDocumentLock: () => trava,
    getUserLock: () => trava
  };
  globalThis.Utilities = comFallbackSimples({
    getUuid: () => globalThis.__uuid(),
    formatDate: formatarData,
    sleep() {}
  });
  globalThis.Session = comFallbackSimples({
    getScriptTimeZone: () => TZ,
    getActiveUser: () => ({ getEmail: () => ENTRADA.email || '' }),
    getEffectiveUser: () => ({ getEmail: () => ENTRADA.email || '' })
  });
  globalThis.Logger = { log() { logs.push(Array.prototype.slice.call(arguments).map(String).join(' ')); } };
  const construtorGatilho = comFallbackSimples({ create: () => ({ getUniqueId: () => '' }) });
  globalThis.ScriptApp = comFallbackSimples({
    getProjectTriggers: () => [],
    newTrigger: () => construtorGatilho,
    deleteTrigger() {},
    WeekDay: { MONDAY: 'MONDAY', TUESDAY: 'TUESDAY', WEDNESDAY: 'WEDNESDAY', THURSDAY: 'THURSDAY', FRIDAY: 'FRIDAY', SATURDAY: 'SATURDAY', SUNDAY: 'SUNDAY' }
  });
  globalThis.HtmlService = comFallbackSimples({ XFrameOptionsMode: { ALLOWALL: 'ALLOWALL', DEFAULT: 'DEFAULT' } });

  let original = null;
  return {
    iniciar() {
      montarSettings();
      original = JSON.stringify(exportarTudo());
    },
    chamar(nome, argsJson) {
      const fn = globalThis[nome];
      if (typeof fn !== 'function') throw new Error('Função não encontrada: ' + nome);
      const args = JSON.parse(argsJson);
      const r = fn.apply(null, args);
      return JSON.stringify(r === undefined ? null : r);
    },
    // Importação: substitui o conteúdo das abas pelo que veio da planilha antiga.
    // dados = { abas: { NOME: [[cabeçalho...], [linha...], ...] }, props: {...} }
    importar(json) {
      const dados = JSON.parse(json);
      const resumo = {};
      Object.keys(dados.abas || {}).forEach(nome => {
        const matriz = dados.abas[nome] || [];
        if (!matriz.length) return;
        const cab = matriz[0].map(h => String(h === null || h === undefined ? '' : h).trim());
        if (nome === 'SETTINGS') {
          montarSettings();
          const alvo = abas.SETTINGS.raw();
          const linha = matriz[1] || [];
          const padroes = (typeof DEFAULT_SETTINGS !== 'undefined') ? DEFAULT_SETTINGS : {};
          const chaves = alvo[0].v;
          const v = chaves.map(k => {
            const j = cab.indexOf(k);
            const x = j >= 0 ? linha[j] : null;
            return vazio(x) ? (k in padroes ? padroes[k] : '') : x;
          });
          alvo.length = 1;
          alvo.push({ id: null, v });
          resumo.SETTINGS = 1;
          return;
        }
        const def = defs[nome];
        if (!def) return;
        const idx = def.cabecalho.map(h => cab.indexOf(h));
        const linhas = [{ id: null, v: def.cabecalho.slice() }];
        for (let i = 1; i < matriz.length; i++) {
          const src = matriz[i] || [];
          const v = idx.map(j => (j < 0 || src[j] === null || src[j] === undefined ? '' : src[j]));
          if (!v.some(c => !vazio(c))) continue;
          // volta para célula (Date etc.) passando pelo mesmo conversor do banco
          linhas.push({ id: null, v: v.map((c, j) => bancoParaCelula(celulaParaBanco(c, def.tipos[j]), def.tipos[j])) });
        }
        const aba = abas[nome];
        const raw = aba.raw();
        raw.length = 0;
        linhas.forEach(l => raw.push(l));
        resumo[nome] = linhas.length - 1;
      });
      if (dados.props && typeof dados.props === 'object') {
        Object.keys(props).forEach(k => delete props[k]);
        Object.keys(dados.props).forEach(k => { props[k] = String(dados.props[k]); });
        resumo.props = Object.keys(props).length;
      }
      return JSON.stringify(resumo);
    },
    exportar() {
      return JSON.stringify({ original: JSON.parse(original), atual: exportarTudo(), logs });
    }
  };
})();
