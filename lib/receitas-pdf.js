// PDF dos modelos de receita criados pelo usuário em /receitas.
// Layout fixo: cabeçalho (título + linhas), dados do paciente, texto do modelo,
// data e linha de assinatura. Texto do modelo:
//  - <<NOME>>, <<DATA>>, <<CPF>>, <<END>>, <<SEXO>> são trocados (com ou sem espaços);
//  - linha inteira entre ** ** sai em negrito; linhas em branco são mantidas.
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const TAMANHOS = { A4: [595.28, 841.89], A5: [419.53, 595.28] };
const TINTA = rgb(0.078, 0.086, 0.125);
const APAGADO = rgb(0.42, 0.44, 0.52);

function dataHoje() {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
}

function trocarCampos(texto, campos) {
  return String(texto || '').replace(/<<\s*([A-Z_]+)\s*>>/g, (m, k) => (Object.prototype.hasOwnProperty.call(campos, k) ? campos[k] : m));
}

// Fontes padrão do PDF usam WinAnsi: troca o que não dá para desenhar.
function limpador(fonte) {
  const cache = new Map();
  const trocas = { '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '•': '•', '…': '...', '≥': '>=', '≤': '<=', ' ': ' ', '\t': '    ' };
  return function (s) {
    let out = '';
    for (const ch of String(s)) {
      if (cache.has(ch)) { out += cache.get(ch); continue; }
      let r = trocas[ch] !== undefined ? trocas[ch] : ch;
      try { fonte.encodeText(r); } catch (e) { r = '?'; }
      cache.set(ch, r);
      out += r;
    }
    return out;
  };
}

function quebrar(texto, fonte, tamanho, largura) {
  const linhas = [];
  for (const paragrafo of String(texto).split('\n')) {
    if (!paragrafo.trim()) { linhas.push(''); continue; }
    const recuo = paragrafo.match(/^\s*/)[0];
    let atual = recuo;
    for (const palavra of paragrafo.trim().split(/\s+/)) {
      const tentativa = atual.trim() ? atual + ' ' + palavra : recuo + palavra;
      if (fonte.widthOfTextAtSize(tentativa, tamanho) <= largura) { atual = tentativa; continue; }
      if (atual.trim()) linhas.push(atual);
      // palavra maior que a linha: corta
      let resto = palavra;
      while (fonte.widthOfTextAtSize(recuo + resto, tamanho) > largura && resto.length > 1) {
        let n = resto.length - 1;
        while (n > 1 && fonte.widthOfTextAtSize(recuo + resto.slice(0, n), tamanho) > largura) n--;
        linhas.push(recuo + resto.slice(0, n));
        resto = resto.slice(n);
      }
      atual = recuo + resto;
    }
    if (atual.trim()) linhas.push(atual);
  }
  return linhas;
}

/**
 * modelo: { nome, texto, exigeCPF, exigeEnd, tamanho }
 * cab: { titulo, linhas }
 * paciente: { NOME, DATA, CPF, END, SEXO, nomeComSexo }
 * Devolve os bytes (Uint8Array) do PDF.
 */
async function pdfDoModelo(modelo, cab, paciente) {
  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  const limpa = limpador(normal);
  const [W, H] = TAMANHOS[modelo.tamanho] || TAMANHOS.A4;
  const a5 = W < 500;
  const M = a5 ? 34 : 50;
  const corpo = a5 ? 10.5 : 11.5;
  const passo = corpo * 1.45;
  const largura = W - 2 * M;
  const exige = !!(modelo.exigeCPF || modelo.exigeEnd);

  let pg = doc.addPage([W, H]);
  let y = H - M;
  const centro = (txt, f, t, cor) => {
    txt = limpa(txt);
    pg.drawText(txt, { x: (W - f.widthOfTextAtSize(txt, t)) / 2, y, size: t, font: f, color: cor || TINTA });
  };

  // cabeçalho
  const titulo = String((cab && cab.titulo) || '').trim();
  const linhasCab = String((cab && cab.linhas) || '').split('\n').map(s => s.trim()).filter(Boolean);
  if (titulo || linhasCab.length) {
    if (titulo) { y -= 14; centro(titulo, negrito, a5 ? 13 : 15); y -= 6; }
    for (const l of linhasCab) {
      for (const q of quebrar(limpa(l), normal, 9, largura)) { y -= 12; centro(q, normal, 9, APAGADO); }
    }
    y -= 12;
    pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: rgb(0.82, 0.84, 0.89) });
    y -= 8;
  }

  // paciente
  const linhaRotulo = (rotulo, valor) => {
    const r = limpa(rotulo + ': ');
    const linhas = quebrar(limpa(valor || '-'), normal, corpo, largura - negrito.widthOfTextAtSize(r, corpo));
    linhas.forEach((l, i) => {
      y -= passo;
      if (i === 0) pg.drawText(r, { x: M, y, size: corpo, font: negrito, color: TINTA });
      pg.drawText(l, { x: M + negrito.widthOfTextAtSize(r, corpo), y, size: corpo, font: normal, color: TINTA });
    });
  };
  linhaRotulo('Paciente', exige ? paciente.nomeComSexo : paciente.NOME);
  if (modelo.exigeCPF) linhaRotulo('CPF', paciente.CPF);
  if (modelo.exigeEnd) linhaRotulo('Endereço', paciente.END);
  y -= passo * 0.8;

  // texto do modelo
  const reservaRodape = (a5 ? 70 : 90);
  const texto = trocarCampos(modelo.texto, paciente).replace(/\r\n?/g, '\n');
  for (const bruta of texto.split('\n')) {
    const m = bruta.match(/^\s*\*\*(.+)\*\*\s*$/);
    const f = m ? negrito : normal;
    const linhas = bruta.trim() ? quebrar(limpa(m ? m[1] : bruta), f, corpo, largura) : [''];
    for (const l of linhas) {
      y -= passo;
      if (y < M + reservaRodape) { pg = doc.addPage([W, H]); y = H - M - passo; }
      if (l) pg.drawText(l, { x: M, y, size: corpo, font: f, color: TINTA });
    }
  }

  // data e assinatura (na última página, ao pé)
  const yAss = M + (a5 ? 34 : 44);
  const data = limpa(paciente.DATA || dataHoje());
  pg.drawText(data, { x: M, y: yAss + 4, size: corpo - 1, font: normal, color: TINTA });
  const lw = Math.min(220, largura * 0.55);
  const x0 = W - M - lw;
  pg.drawLine({ start: { x: x0, y: yAss }, end: { x: W - M, y: yAss }, thickness: 0.8, color: TINTA });
  const sob = limpa(titulo || 'Assinatura e carimbo');
  const t = a5 ? 8.5 : 9;
  pg.drawText(sob, { x: x0 + (lw - normal.widthOfTextAtSize(sob, t)) / 2, y: yAss - 12, size: t, font: normal, color: APAGADO });

  doc.setTitle(limpa(modelo.nome || 'Receita'));
  return doc.save();
}

module.exports = { pdfDoModelo, trocarCampos, dataHoje };
