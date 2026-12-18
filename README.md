# Sina — revisão espaçada para residência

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
| `SUPABASE_SERVICE_ROLE_KEY` | Project Settings → API Keys → chave `service_role` / `secret` (**secreta**: só aqui, nunca no código; usada para os e-mails de convite e para o calibrador semanal) |
| `SITE_URL` (opcional) | endereço público do site, usado no link do convite: `https://sina.med.br` |
| `CRON_SECRET` | qualquer texto longo e aleatório (ex.: 40 letras e números). A Vercel manda esse segredo ao chamar o calibrador semanal (`/api/calibrar-semanal`, todo dia às 6h; cada pessoa é calibrada uma vez por semana) |

## Atualizar o app

Para mudar a lógica, edite `gas/Code.gs` como sempre e faça commit: a Vercel publica sozinha.

## E-mails de convite

Modelos em `supabase/email-convite.html` e `supabase/email-recuperar-senha.html` (colar em Authentication → Emails → Templates). Para enviar a qualquer e-mail, configure um SMTP próprio em Authentication → Emails → SMTP Settings.

## Flashcards (página /flashcards)

Cada conteúdo do @sina.estudos vira `flashcards/fontes/<slug>.json` (5 a 10 cartões). Depois rode
`pip install genanki && python3 scripts/gerar_flashcards.py`: ele gera `public/flashcards/<slug>.apkg`
e atualiza `public/flashcards/index.json`, que a página lê. Commit e push publicam.
