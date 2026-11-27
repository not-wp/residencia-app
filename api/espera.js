// POST /api/espera  { nome, email, ano_prova, banco, consentimento, origem, utm, site }
// Inscrição na lista de espera (página pública /espera). Grava com a chave de
// serviço (SUPABASE_SERVICE_ROLE_KEY, só no servidor); o navegador nunca lê a lista.
// "site" é um campo escondido: robôs preenchem, pessoas não.
const { createClient } = require('@supabase/supabase-js');
const { lerCorpo, urlSupabase } = require('../lib/http');

const ANOS = ['2026', '2027', '2028', '2029+', 'nao-sei'];
const limpar = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ erro: 'Use POST.' }); return; }
  let corpo;
  try { corpo = lerCorpo(req) || {}; } catch (e) { res.status(400).json({ erro: 'Pedido inválido.' }); return; }

  const nome = limpar(corpo.nome, 80);
  const email = limpar(corpo.email, 254).toLowerCase();
  const ano = limpar(corpo.ano_prova, 10);
  const banco = limpar(corpo.banco, 40);
  const origem = limpar(corpo.origem, 60);
  const utm = {};
  if (corpo.utm && typeof corpo.utm === 'object') {
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref'].forEach(k => {
      const v = limpar(corpo.utm[k], 80); if (v) utm[k] = v;
    });
  }

  if (limpar(corpo.site, 200)) { res.status(200).json({ resultado: { ok: true, posicao: null } }); return; } // robô
  if (nome.length < 2) { res.status(400).json({ erro: 'Escreva seu nome.' }); return; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) { res.status(400).json({ erro: 'Confira o seu e-mail.' }); return; }
  if (ano && !ANOS.includes(ano)) { res.status(400).json({ erro: 'Escolha o ano da prova na lista.' }); return; }
  if (corpo.consentimento !== true) { res.status(400).json({ erro: 'Marque que aceita receber o convite por e-mail.' }); return; }

  const chave = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!chave) { console.error('espera: falta SUPABASE_SERVICE_ROLE_KEY'); res.status(503).json({ erro: 'A lista de espera está fora do ar agora. Tente de novo mais tarde.' }); return; }
  const admin = createClient(urlSupabase(), chave, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    let jaInscrito = false;
    const ins = await admin.from('lista_espera').insert({
      nome, email, ano_prova: ano || null, banco: banco || null, origem: origem || null,
      utm: Object.keys(utm).length ? utm : null, consentimento: true
    });
    if (ins.error) {
      if (ins.error.code === '23505' || /duplicate|unique/i.test(ins.error.message)) jaInscrito = true;
      else throw ins.error;
    }
    // posição na fila = quantas inscrições vieram até a desta pessoa
    const { data: eu, error: e1 } = await admin.from('lista_espera').select('criado_em').eq('email', email).maybeSingle();
    if (e1) throw e1;
    let posicao = null;
    if (eu) {
      const { count, error: e2 } = await admin.from('lista_espera').select('id', { count: 'exact', head: true }).lte('criado_em', eu.criado_em);
      if (e2) throw e2;
      posicao = count;
    }
    res.status(200).json({ resultado: { ok: true, jaInscrito, posicao } });
  } catch (e) {
    console.error('espera', e);
    res.status(500).json({ erro: 'Não consegui salvar agora. Tente de novo em instantes.' });
  }
};
