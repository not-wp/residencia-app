// PDF dos modelos de receita criados pelo usuário em /receitas.
// Layout fixo: cabeçalho (logo à esquerda e/ou à direita, dados do paciente e data ao lado), texto do
// modelo, linha para carimbo e assinatura e rodapé (endereço/contato do local). Receita de duas vias: as duas na
// mesma A4 deitada (cada via em meia folha) ou em duas A4 separadas.
// Texto do modelo:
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
 * cab: { logo1, logo2 (data URL PNG/JPEG), rodape }
 * opcoes: { via: '1ª via' } para marcar a via no canto
 * paciente: { NOME, DATA, CPF, END, SEXO, nomeComSexo }
 * Devolve os bytes (Uint8Array) do PDF.
 */
async function embutirImagem(doc, url) {
  const m = String(url || '').match(/^data:image\/(png|jpe?g);base64,(.+)$/i);
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  try { return /png/i.test(m[1]) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes); } catch (e) { return null; }
}

const QUEBRA = /^[ \t]*\[\[\s*nova\s+p[aá]gina\s*\]\][ \t]*$/im;
const IMAGEM = /^\s*\[\[\s*imagem\s*\]\]\s*$/i;
const DUAS_VIAS = /^[ \t]*\[\[\s*duas\s+vias\s*\]\][ \t]*\n?/gim;
const DEITADA = /^[ \t]*\[\[\s*folha\s+deitada\s*\]\][ \t]*\n?/gim;
const tem = (re, t) => { re.lastIndex = 0; const r = re.test(t); re.lastIndex = 0; return r; };
const sem = (re, t) => t.replace(re, '');
// o texto monta as folhas sozinho (aí o "duas vias" do modelo inteiro não vale)
const temLayoutNoTexto = t => /\[\[\s*(nova\s+p[aá]gina|duas\s+vias|folha\s+deitada)\s*\]\]/i.test(String(t || ''));

// [[folha deitada]] com [[imagem]]: A4 deitada, imagem na metade esquerda e o
// texto (com cabeçalho e assinatura, como meia folha A5) na metade direita.
async function folhaDeitada(modelo, texto, cab, paciente, opcoes) {
  const final = await PDFDocument.create();
  const [A4W, A4H] = [TAMANHOS.A4[1], TAMANHOS.A4[0]];
  const figura = await embutirImagem(final, modelo.imagem);
  const direita = await PDFDocument.load(await pdfDoModelo(Object.assign({}, modelo, {
    texto: texto.split('\n').filter(l => !IMAGEM.test(l)).join('\n'), tamanho: 'A5', imagem: null
  }), cab, paciente, opcoes));
  for (let i = 0; i < direita.getPageCount(); i++) {
    const pg = final.addPage([A4W, A4H]);
    if (i === 0 && figura) {
      const M = 28;
      const k = Math.min((A4W / 2 - 2 * M) / figura.width, (A4H - 2 * M) / figura.height);
      const w = figura.width * k, h = figura.height * k;
      pg.drawImage(figura, { x: (A4W / 2 - w) / 2, y: (A4H - h) / 2, width: w, height: h });
    }
    pg.drawPage(await final.embedPage(direita.getPage(i)), { x: A4W / 2, y: 0, width: A4W / 2, height: A4H });
    for (let y = 12; y < A4H - 12; y += 8) {
      pg.drawLine({ start: { x: A4W / 2, y }, end: { x: A4W / 2, y: y + 4 }, thickness: 0.5, color: rgb(0.7, 0.72, 0.78) });
    }
  }
  return final.save();
}

async function pdfDoModelo(modelo, cab, paciente, opcoes) {
  // Folhas montadas pelo texto: [[nova página]] separa as folhas; numa folha,
  // [[duas vias]] = A4 deitada com 1ª e 2ª via lado a lado; [[folha deitada]] +
  // [[imagem]] = imagem à esquerda e texto à direita. Cada folha tem cabeçalho e assinatura.
  const textoTodo = String(modelo.texto || '');
  const partes = textoTodo.split(new RegExp(QUEBRA.source, 'gim')).filter(t => t.trim());
  if (partes.length > 1 || tem(DUAS_VIAS, textoTodo) || tem(DEITADA, textoTodo)) {
    const final = await PDFDocument.create();
    for (const t of partes) {
      let bytes;
      if (tem(DUAS_VIAS, t)) {
        bytes = await pdfDoModeloComVias(Object.assign({}, modelo, { texto: sem(DUAS_VIAS, t), vias: 2, viasLayout: 'lado' }), cab, paciente);
      } else if (tem(DEITADA, t) && modelo.imagem && t.split('\n').some(l => IMAGEM.test(l))) {
        bytes = await folhaDeitada(modelo, sem(DEITADA, t), cab, paciente, opcoes);
      } else {
        bytes = await pdfDoModelo(Object.assign({}, modelo, { texto: sem(DEITADA, t) }), cab, paciente, opcoes);
      }
      const d = await PDFDocument.load(bytes);
      (await final.copyPages(d, d.getPageIndices())).forEach(pg => final.addPage(pg));
    }
    final.setTitle(String(modelo.nome || 'Receita'));
    return final.save();
  }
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

  // cabeçalho: logo 1 à esquerda, logo 2 à direita, e os dados do paciente
  // (nome, CPF/endereço quando exigidos, data) ao lado, entre as logos.
  const alturaMax = a5 ? 46 : 60;
  const larguraMax = largura * 0.26;
  const medir = img => {
    if (!img) return null;
    const k = Math.min(alturaMax / img.height, larguraMax / img.width);
    return { img, w: img.width * k, h: img.height * k };
  };
  const esq = medir(await embutirImagem(doc, cab && cab.logo1));
  const dir = medir(await embutirImagem(doc, cab && cab.logo2));
  const vao = 12;
  const xTexto = M + (esq ? esq.w + vao : 0);
  const larguraTexto = W - M - (dir ? dir.w + vao : 0) - xTexto;
  const tam = corpo - (a5 ? 1 : 0.5);
  const pas = tam * 1.4;

  const linhasPac = [];
  const rotulo = (r, v) => {
    r = limpa(r + ': ');
    const lr = negrito.widthOfTextAtSize(r, tam);
    quebrar(limpa(v || '-'), normal, tam, larguraTexto - lr).forEach((l, i) => linhasPac.push({ r: i === 0 ? r : '', lr, l }));
  };
  rotulo('Paciente', exige ? paciente.nomeComSexo : paciente.NOME);
  if (modelo.exigeCPF) rotulo('CPF', paciente.CPF);
  if (modelo.exigeEnd) rotulo('Endereço', paciente.END);
  rotulo('Data', paciente.DATA || dataHoje());

  const altoTexto = linhasPac.length * pas;
  const altoBloco = Math.max(altoTexto, esq ? esq.h : 0, dir ? dir.h : 0);
  const topo = y;
  [esq, dir].forEach((m, i) => {
    if (!m) return;
    const x = i === 0 ? M : W - M - m.w;
    pg.drawImage(m.img, { x, y: topo - altoBloco + (altoBloco - m.h) / 2, width: m.w, height: m.h });
  });
  let yt = topo - (altoBloco - altoTexto) / 2;
  for (const ln of linhasPac) {
    yt -= pas;
    if (ln.r) pg.drawText(ln.r, { x: xTexto, y: yt + (pas - tam) / 2, size: tam, font: negrito, color: TINTA });
    pg.drawText(ln.l, { x: xTexto + ln.lr, y: yt + (pas - tam) / 2, size: tam, font: normal, color: TINTA });
  }
  y = topo - altoBloco - 10;
  pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: rgb(0.82, 0.84, 0.89) });
  y -= passo * 0.6;
  if (opcoes && opcoes.via) {
    const t = limpa(opcoes.via);
    pg.drawText(t, { x: W - M - negrito.widthOfTextAtSize(t, 8.5), y: H - M + 14, size: 8.5, font: negrito, color: APAGADO });
  }

  // texto do modelo
  // rodapé (endereço, contato do local): linhas pequenas no pé de cada página
  const tRod = a5 ? 7 : 7.5;
  const rod = String((cab && cab.rodape) || '').split('\n').map(l => l.trim()).filter(Boolean)
    .flatMap(l => quebrar(limpa(l), normal, tRod, largura));
  const baseRod = a5 ? 16 : 22;
  const topoRod = rod.length ? baseRod + rod.length * (tRod + 2.5) + 6 : M - 10;
  const yAss = topoRod + (a5 ? 34 : 40);
  const reservaRodape = yAss + 30 - M;
  const texto = trocarCampos(modelo.texto, exige ? Object.assign({}, paciente, { NOME: paciente.nomeComSexo || paciente.NOME }) : paciente).replace(/\r\n?/g, '\n');
  // [[imagem]]: a imagem do modelo fica à esquerda e o texto seguinte corre ao lado dela
  const figura = await embutirImagem(doc, modelo.imagem);
  let xCol = M, fimCol = Infinity;
  const larguraAgora = () => (y - passo > fimCol ? W - M - xCol : largura);
  for (const bruta of texto.split('\n')) {
    if (IMAGEM.test(bruta)) {
      if (!figura) continue;
      const lw = largura * 0.45;
      const altoLivre = y - (M + reservaRodape) - 4;
      if (altoLivre < 60) continue;
      const k = Math.min(lw / figura.width, altoLivre / figura.height);
      const iw = figura.width * k, ih = figura.height * k;
      pg.drawImage(figura, { x: M, y: y - ih - 4, width: iw, height: ih });
      xCol = M + iw + 14; fimCol = y - ih - 4;
      continue;
    }
    const m = bruta.match(/^\s*\*\*(.+)\*\*\s*$/);
    const f = m ? negrito : normal;
    const linhas = bruta.trim() ? quebrar(limpa(m ? m[1] : bruta), f, corpo, larguraAgora()) : [''];
    for (const l of linhas) {
      y -= passo;
      if (y < M + reservaRodape) { pg = doc.addPage([W, H]); y = H - M - passo; fimCol = Infinity; }
      if (l) pg.drawText(l, { x: y > fimCol ? xCol : M, y, size: corpo, font: f, color: TINTA });
    }
  }
  // o que vem depois da imagem começa abaixo dela
  if (fimCol !== Infinity && y > fimCol) y = fimCol;

  // linha para carimbo e assinatura (na última página, ao pé)
  const lw = Math.min(240, largura * 0.7);
  const x0 = (W - lw) / 2;
  pg.drawLine({ start: { x: x0, y: yAss }, end: { x: x0 + lw, y: yAss }, thickness: 0.8, color: TINTA });
  const sob = 'Carimbo e assinatura';
  const t = a5 ? 8.5 : 9;
  pg.drawText(sob, { x: (W - normal.widthOfTextAtSize(sob, t)) / 2, y: yAss - 12, size: t, font: normal, color: APAGADO });

  if (rod.length) {
    for (const p of doc.getPages()) {
      p.drawLine({ start: { x: M, y: topoRod - 2 }, end: { x: W - M, y: topoRod - 2 }, thickness: 0.6, color: rgb(0.82, 0.84, 0.89) });
      rod.forEach((l, i) => {
        const yl = topoRod - 6 - (i + 1) * (tRod + 2.5) + 2.5;
        p.drawText(l, { x: (W - normal.widthOfTextAtSize(l, tRod)) / 2, y: yl, size: tRod, font: normal, color: APAGADO });
      });
    }
  }

  doc.setTitle(limpa(modelo.nome || 'Receita'));
  return doc.save();
}

// Junta as vias conforme o modelo. Devolve os bytes do PDF final do modelo.
// Controle especial: 1ª via fica na farmácia, 2ª via com o paciente.
function rotulosDasVias(modelo) {
  return /controle\s+especial/i.test(String(modelo.texto || '')) ? ['1ª via - Farmácia', '2ª via - Paciente'] : ['1ª via', '2ª via'];
}

async function pdfDoModeloComVias(modelo, cab, paciente) {
  if (Number(modelo.vias) !== 2 || temLayoutNoTexto(modelo.texto)) return pdfDoModelo(modelo, cab, paciente);
  const final = await PDFDocument.create();
  if (modelo.viasLayout === 'separadas') {
    for (const via of rotulosDasVias(modelo)) {
      const d = await PDFDocument.load(await pdfDoModelo(Object.assign({}, modelo, { tamanho: 'A4' }), cab, paciente, { via }));
      (await final.copyPages(d, d.getPageIndices())).forEach(p => final.addPage(p));
    }
    return final.save();
  }
  // lado a lado: cada via em meia folha (A5) numa A4 deitada, com linha de corte
  const vias = [];
  for (const via of rotulosDasVias(modelo)) {
    vias.push(await PDFDocument.load(await pdfDoModelo(Object.assign({}, modelo, { tamanho: 'A5' }), cab, paciente, { via })));
  }
  const [A4W, A4H] = [TAMANHOS.A4[1], TAMANHOS.A4[0]];
  const n = vias[0].getPageCount();
  for (let i = 0; i < n; i++) {
    const pg = final.addPage([A4W, A4H]);
    const e1 = await final.embedPage(vias[0].getPage(i));
    const e2 = await final.embedPage(vias[1].getPage(i));
    pg.drawPage(e1, { x: 0, y: 0, width: A4W / 2, height: A4H });
    pg.drawPage(e2, { x: A4W / 2, y: 0, width: A4W / 2, height: A4H });
    for (let y = 12; y < A4H - 12; y += 8) {
      pg.drawLine({ start: { x: A4W / 2, y }, end: { x: A4W / 2, y: y + 4 }, thickness: 0.5, color: rgb(0.7, 0.72, 0.78) });
    }
  }
  return final.save();
}

module.exports = { pdfDoModelo, pdfDoModeloComVias, trocarCampos, dataHoje };
