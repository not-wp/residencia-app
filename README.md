# Revisão Espaçada · Residência — plataforma

O mesmo app do Apps Script, agora com login e um banco por usuário.

- `public/` — o app (index.html) + `ponte.js` (login e ligação com o servidor)
- `api/` — funções da Vercel: `rpc` (chama as funções do Code.gs), `importar`, `config`
- `gas/` — Code.gs e Calibrador.gs **sem alteração** + `shim.js` (imita a planilha em cima do banco)
- `lib/` — carregar/gravar no Supabase e o mapeamento aba ↔ tabela
- `supabase/schema.sql` — estrutura do banco (rodar no SQL Editor)
- `scripts/Exportar.gs` — colar no Apps Script para exportar os dados da planilha

## Variáveis de ambiente (Vercel)

| Nome | Onde achar no Supabase |
|---|---|
| `SUPABASE_URL` | Project Settings → Data API → Project URL |
| `SUPABASE_ANON_KEY` | Project Settings → API Keys → chave `anon` / `publishable` |

## Atualizar o app

Para mudar a lógica, edite `gas/Code.gs` como sempre e faça commit: a Vercel publica sozinha.
