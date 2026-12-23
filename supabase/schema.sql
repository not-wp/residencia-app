-- =============================================================================
-- Residência — schema da plataforma (Supabase / Postgres)
-- Versão fechada: cadastro só por convite, cada usuário vê só os próprios dados.
--
-- Cada tabela espelha uma aba da planilha (mesmas colunas, nomes em snake_case),
-- mais `id` e `user_id`. Assim o Code.gs roda quase sem mudança no servidor:
-- uma camada fina simula SpreadsheetApp/PropertiesService em cima destas tabelas.
--
-- Rodar inteiro no SQL Editor do Supabase (é idempotente: pode rodar de novo).
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- Perfis e convites
-- -----------------------------------------------------------------------------
create table if not exists public.perfis (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null,
  nome          text,
  is_admin      boolean not null default false,
  criado_em     timestamptz not null default now()
);

create table if not exists public.convites (
  email         text primary key check (email = lower(email)),
  convidado_por uuid references auth.users(id) on delete set null,
  criado_em     timestamptz not null default now(),
  usado_em      timestamptz
);

-- Bloqueia qualquer cadastro cujo e-mail não esteja em `convites`.
create or replace function public.checar_convite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.convites c where c.email = lower(new.email)) then
    raise exception 'Cadastro só por convite.' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Depois do cadastro: cria o perfil, marca o convite como usado e grava os
-- SETTINGS padrão (a camada do servidor completa o que faltar no 1º acesso).
create or replace function public.novo_usuario()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.perfis (id, email, nome)
  values (new.id, lower(new.email), coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;

  update public.convites set usado_em = now()
   where email = lower(new.email) and usado_em is null;

  insert into public.settings (user_id, valores) values (new.id, '{}'::jsonb)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Abas da planilha
-- -----------------------------------------------------------------------------

-- LOG: blocos de questões (novos e espelhos de revisão)
create table if not exists public.log_blocos (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data             date not null,
  area             text not null,
  subarea          text not null,
  total            integer not null check (total >= 0),
  acertos          integer not null check (acertos >= 0),
  tempo_medio_seg  numeric,
  dif_percebida    numeric,
  flags            text,
  obs              text,
  uid              text,
  ordem            bigint generated always as identity,
  check (acertos <= total)
);
create index if not exists log_blocos_user_data on public.log_blocos (user_id, data);
create index if not exists log_blocos_user_alvo on public.log_blocos (user_id, area, subarea);

-- STATS: agregado por subárea (derivado do LOG)
create table if not exists public.stats (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  area          text not null,
  subarea       text not null,
  total_blocos  integer,
  questoes      integer,
  acertos       integer,
  acerto_vida   numeric,
  acerto_28d    numeric,
  acerto_7d     numeric,
  tempo_medio   numeric,
  flags_28d     numeric,
  dif_media     numeric,
  ultima_data   date,
  ordem         bigint generated always as identity
);
create index if not exists stats_user on public.stats (user_id, area, subarea);

-- SPACED: estado de agendamento por alvo (AREA::subarea)
create table if not exists public.spaced (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null default auth.uid() references auth.users(id) on delete cascade,
  alvo               text not null,
  ultima_revisao     date,
  estabilidade       numeric,
  dificuldade_media  numeric,
  proxima_revisao    date,
  lapses             integer,
  prioridade         numeric,
  hidden             boolean not null default false,
  hidden_since       date,
  ordem              bigint generated always as identity
);
create index if not exists spaced_user_alvo on public.spaced (user_id, alvo);

-- REVER_HOJE: fila do dia
create table if not exists public.rever_hoje (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  alvo             text not null,
  prioridade       numeric,
  proxima_revisao  date,
  estabilidade     numeric,
  feito            boolean not null default false,
  ordem            bigint generated always as identity
);
create index if not exists rever_hoje_user on public.rever_hoje (user_id);

-- MODEL: parâmetros do modelo por alvo
create table if not exists public.model (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references auth.users(id) on delete cascade,
  alvo                text not null,
  theta0              numeric,
  theta1              numeric,
  theta2              numeric,
  s_atual             numeric,
  ultima_atualizacao  timestamptz,
  sigma               numeric,
  n_eff               numeric,
  weibull_k           numeric,
  hidden              boolean not null default false,
  hidden_since        date,
  ordem               bigint generated always as identity
);
create index if not exists model_user_alvo on public.model (user_id, alvo);

-- REVISAO_LOG: cada revisão registrada
create table if not exists public.revisao_log (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data           date not null,
  alvo           text not null,
  t_dias         numeric,
  meta_usada     numeric,
  p_prev         numeric,
  acertou        smallint,
  tempo_seg      numeric,
  dif_percebida  numeric,
  flags          text,
  obs            text,
  total          integer,
  acertos        integer,
  tipo           text not null default 'questoes' check (tipo in ('questoes', 'rememoracao_ativa')),
  ordem          bigint generated always as identity
);
create index if not exists revisao_log_user_data on public.revisao_log (user_id, data);
create index if not exists revisao_log_user_alvo on public.revisao_log (user_id, alvo);

-- REST_DAYS: folgas
create table if not exists public.rest_days (
  id       uuid primary key default gen_random_uuid(),
  user_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date     date not null,
  note     text,
  ordem    bigint generated always as identity,
  unique (user_id, date)
);

-- FRASES: frases da noite (uma linha por dia + tema)
create table if not exists public.frases (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data           date not null,
  alvo           text not null,
  texto          text not null,
  atualizado_em  timestamptz not null default now(),
  ordem          bigint generated always as identity,
  unique (user_id, data, alvo)
);

-- SIMULADOS: uma linha por (simulado, grande área) — igual à aba
create table if not exists public.simulados (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sim_id      text not null,
  data        date not null,
  nome        text,
  banca       text,
  area        text not null,
  questoes    integer not null check (questoes > 0),
  acertos     integer not null check (acertos >= 0),
  tempo_min   numeric,
  obs         text,
  criado_em   timestamptz not null default now(),
  ordem       bigint generated always as identity,
  check (acertos <= questoes)
);
create index if not exists simulados_user on public.simulados (user_id, sim_id);

-- EXAM_CONFIG
create table if not exists public.exam_config (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  area        text not null,
  peso        numeric,
  data_prova  date,
  ordem       bigint generated always as identity
);

-- SETTINGS: uma linha por usuário; as ~45 chaves ficam num jsonb
-- (o servidor completa com DEFAULT_SETTINGS o que estiver faltando).
create table if not exists public.settings (
  user_id     uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  valores     jsonb not null default '{}'::jsonb,
  atualizado  timestamptz not null default now()
);

-- PropertiesService: RLS_<alvo>, WEIBULL_SHAPE_<area>, AREA_CORES,
-- USER_DISPLAY_NAME, REST_WEEKDAYS… — chave/valor por usuário.
create table if not exists public.props (
  user_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  chave    text not null,
  valor    text not null,
  primary key (user_id, chave)
);

-- Calibrador
create table if not exists public.calibracao_hist (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data        timestamptz not null default now(),
  tipo        text,
  parametro   text,
  atual       text,
  sugerido    text,
  confianca   text,
  porque      text,
  ordem       bigint generated always as identity
);
create index if not exists calibracao_hist_user on public.calibracao_hist (user_id, data);

create table if not exists public.calibracao_relatorio (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  gerado_em  timestamptz not null default now(),
  conteudo   jsonb not null default '[]'::jsonb
);

-- -----------------------------------------------------------------------------
-- Gatilhos em auth.users (criados depois das tabelas que eles usam)
-- -----------------------------------------------------------------------------
drop trigger if exists antes_cadastro_checar_convite on auth.users;
create trigger antes_cadastro_checar_convite
  before insert on auth.users
  for each row execute function public.checar_convite();

drop trigger if exists depois_cadastro_novo_usuario on auth.users;
create trigger depois_cadastro_novo_usuario
  after insert on auth.users
  for each row execute function public.novo_usuario();

-- -----------------------------------------------------------------------------
-- Segurança por linha (RLS): cada um só enxerga e altera o que é seu
-- -----------------------------------------------------------------------------
create or replace function public.eh_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select is_admin from public.perfis where id = auth.uid()), false);
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'log_blocos', 'stats', 'spaced', 'rever_hoje', 'model', 'revisao_log',
    'rest_days', 'frases', 'simulados', 'exam_config', 'settings', 'props',
    'calibracao_hist', 'calibracao_relatorio'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists dono on public.%I', t);
    execute format(
      'create policy dono on public.%I for all to authenticated
         using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end;
$$;

alter table public.perfis enable row level security;
drop policy if exists perfil_proprio on public.perfis;
create policy perfil_proprio on public.perfis for select to authenticated
  using (id = auth.uid() or public.eh_admin());
drop policy if exists perfil_editar_nome on public.perfis;
create policy perfil_editar_nome on public.perfis for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
-- is_admin não pode ser alterado pelo próprio usuário:
revoke update on public.perfis from authenticated;
grant update (nome) on public.perfis to authenticated;

alter table public.convites enable row level security;
drop policy if exists convites_admin on public.convites;
create policy convites_admin on public.convites for all to authenticated
  using (public.eh_admin()) with check (public.eh_admin());

-- -----------------------------------------------------------------------------
-- Permissões da API (projetos novos do Supabase não liberam tabelas novas
-- automaticamente). Quem pode ver cada linha continua sendo decidido pelo RLS.
-- -----------------------------------------------------------------------------
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.log_blocos, public.stats, public.spaced, public.rever_hoje, public.model,
  public.revisao_log, public.rest_days, public.frases, public.simulados,
  public.exam_config, public.settings, public.props,
  public.calibracao_hist, public.calibracao_relatorio, public.convites
  to authenticated;
grant select on public.perfis to authenticated;
grant update (nome) on public.perfis to authenticated;
grant execute on function public.eh_admin() to authenticated;

-- Calibrador semanal (api/calibrar-semanal.js): roda no servidor com a chave de
-- serviço, que ignora o RLS; o código filtra tudo por user_id.
grant usage on schema public to service_role;
grant select, insert, update, delete on
  public.log_blocos, public.stats, public.spaced, public.rever_hoje, public.model,
  public.revisao_log, public.rest_days, public.frases, public.simulados,
  public.exam_config, public.settings, public.props,
  public.calibracao_hist, public.calibracao_relatorio
  to service_role;
grant select on public.perfis to service_role;

-- ---------------------------------------------------------------------------
-- Lista de espera (página pública /espera). Só o servidor grava, pela
-- api/espera.js com a chave de serviço; quem administra lê e marca como
-- convidado pelo app (Ajustes → Perfil → Lista de espera).
-- ---------------------------------------------------------------------------
create table if not exists public.lista_espera (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  nome text not null check (char_length(nome) between 2 and 80),
  email text not null unique check (char_length(email) <= 254),
  ano_prova text,
  banco text,
  origem text,
  utm jsonb,
  consentimento boolean not null default false,
  convidado_em timestamptz
);
alter table public.lista_espera enable row level security;
drop policy if exists "admin lê lista" on public.lista_espera;
create policy "admin lê lista" on public.lista_espera
  for select to authenticated using (public.eh_admin());
drop policy if exists "admin marca convidado" on public.lista_espera;
create policy "admin marca convidado" on public.lista_espera
  for update to authenticated using (public.eh_admin()) with check (public.eh_admin());
grant select on public.lista_espera to authenticated;
grant update (convidado_em) on public.lista_espera to authenticated;
grant select, insert, update on public.lista_espera to service_role;

-- -----------------------------------------------------------------------------
-- Receitas e documentos clínicos (página /receitas). Mesma conta da Sina, mas
-- só entra quem está nesta lista (por e-mail; quem administra libera/retira).
-- Nenhum dado de paciente é gravado no banco.
-- -----------------------------------------------------------------------------
create table if not exists public.receitas_acesso (
  email         text primary key check (email = lower(email)),
  liberado_por  uuid references auth.users(id) on delete set null,
  criado_em     timestamptz not null default now()
);
alter table public.receitas_acesso enable row level security;
drop policy if exists receitas_acesso_admin on public.receitas_acesso;
create policy receitas_acesso_admin on public.receitas_acesso for all to authenticated
  using (public.eh_admin()) with check (public.eh_admin());
grant select, insert, update, delete on public.receitas_acesso to authenticated;

-- O usuário logado está liberado? (compara com o e-mail da conta, não do token)
create or replace function public.tem_acesso_receitas()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.receitas_acesso r
      join auth.users u on lower(u.email) = r.email
     where u.id = auth.uid()
  );
$$;
revoke execute on function public.tem_acesso_receitas() from public, anon;
grant execute on function public.tem_acesso_receitas() to authenticated;

-- quem administra a Sina já começa liberado
insert into public.receitas_acesso (email)
  select lower(email) from public.perfis where is_admin
  on conflict (email) do nothing;

-- Modelos de receita criados pelo próprio usuário em /receitas (cada um vê só
-- os seus) e o cabeçalho que vai no PDF desses modelos. Não têm dado de paciente:
-- os campos <<NOME>>, <<DATA>>, <<CPF>>, <<END>> e <<SEXO>> são trocados na hora.
create table if not exists public.receitas_modelos (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome           text not null check (length(trim(nome)) between 1 and 120),
  texto          text not null check (length(texto) <= 20000),
  exige_cpf      boolean not null default false,
  exige_end      boolean not null default false,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  unique (user_id, nome)
);
alter table public.receitas_modelos add column if not exists tamanho text not null default 'A4';
alter table public.receitas_modelos drop constraint if exists receitas_modelos_tamanho;
alter table public.receitas_modelos add constraint receitas_modelos_tamanho check (tamanho in ('A4', 'A5'));
-- receita de duas vias: 'lado' = as duas na mesma A4 deitada; 'separadas' = duas A4
alter table public.receitas_modelos add column if not exists vias smallint not null default 1;
alter table public.receitas_modelos add column if not exists vias_layout text not null default 'lado';
alter table public.receitas_modelos drop constraint if exists receitas_modelos_vias;
alter table public.receitas_modelos add constraint receitas_modelos_vias
  check (vias in (1, 2) and vias_layout in ('lado', 'separadas'));
-- documentos opcionais próprios (atestado, encaminhamento, sutura, retorno ao PS,
-- carta à UBS): `chave` preenchida, um de cada por usuário, fora da lista de receitas
alter table public.receitas_modelos add column if not exists chave text;
alter table public.receitas_modelos drop constraint if exists receitas_modelos_chave;
alter table public.receitas_modelos add constraint receitas_modelos_chave
  check (chave is null or chave in ('atestado', 'amb', 'sutura', 'ps', 'ubs'));
create unique index if not exists receitas_modelos_user_chave
  on public.receitas_modelos (user_id, chave) where chave is not null;
-- imagem do modelo (marcador [[imagem]] no texto), ex.: desenho dos cuidados com a ferida
alter table public.receitas_modelos add column if not exists imagem text;
alter table public.receitas_modelos drop constraint if exists receitas_modelos_imagem;
alter table public.receitas_modelos add constraint receitas_modelos_imagem
  check (imagem is null or (length(imagem) <= 2000000 and imagem ~ '^data:image/(png|jpe?g);base64,'));
alter table public.receitas_modelos enable row level security;
drop policy if exists receitas_modelos_dono on public.receitas_modelos;
create policy receitas_modelos_dono on public.receitas_modelos for all to authenticated
  using (user_id = auth.uid() and public.tem_acesso_receitas())
  with check (user_id = auth.uid() and public.tem_acesso_receitas());
grant select, insert, update, delete on public.receitas_modelos to authenticated;

create table if not exists public.receitas_cabecalho (
  user_id        uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  titulo         text not null default '' check (length(titulo) <= 200),
  linhas         text not null default '' check (length(linhas) <= 1000),
  atualizado_em  timestamptz not null default now()
);
-- até 2 logos (imagem PNG/JPEG em data URL, já reduzida no navegador)
alter table public.receitas_cabecalho add column if not exists logo1 text;
alter table public.receitas_cabecalho add column if not exists logo2 text;
alter table public.receitas_cabecalho drop constraint if exists receitas_cabecalho_logos;
alter table public.receitas_cabecalho add constraint receitas_cabecalho_logos check (
  (logo1 is null or (logo1 like 'data:image/%' and length(logo1) <= 400000)) and
  (logo2 is null or (logo2 like 'data:image/%' and length(logo2) <= 400000)));
-- true = não consulta a planilha do Google (tudo sai dos modelos próprios)
alter table public.receitas_cabecalho add column if not exists so_meus boolean not null default false;
alter table public.receitas_cabecalho enable row level security;
drop policy if exists receitas_cabecalho_dono on public.receitas_cabecalho;
create policy receitas_cabecalho_dono on public.receitas_cabecalho for all to authenticated
  using (user_id = auth.uid() and public.tem_acesso_receitas())
  with check (user_id = auth.uid() and public.tem_acesso_receitas());
grant select, insert, update, delete on public.receitas_cabecalho to authenticated;

-- Pastas de especialidade (ex.: "Cirurgia Geral"): modelos compartilhados com
-- todos os membros. Papéis: membro (usa), editor (cria/edita na pasta),
-- admin (também libera e tira pessoas). Quem administra a Sina cria as pastas.
-- Estar numa pasta já libera o acesso às receitas.
create table if not exists public.receitas_pastas (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null unique check (length(trim(nome)) between 1 and 60),
  criado_em  timestamptz not null default now()
);
create table if not exists public.receitas_membros (
  pasta_id   uuid not null references public.receitas_pastas(id) on delete cascade,
  email      text not null check (email = lower(email)),
  papel      text not null default 'membro' check (papel in ('membro', 'editor', 'admin')),
  criado_em  timestamptz not null default now(),
  primary key (pasta_id, email)
);

-- papel do usuário logado na pasta (quem administra a Sina conta como admin)
create or replace function public.receitas_papel(p_pasta uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_pasta is null then null
    when public.eh_admin() then 'admin'
    else (select m.papel from public.receitas_membros m
            join auth.users u on lower(u.email) = m.email
           where u.id = auth.uid() and m.pasta_id = p_pasta)
  end;
$$;
revoke execute on function public.receitas_papel(uuid) from public, anon;
grant execute on function public.receitas_papel(uuid) to authenticated;

-- e-mail da conta logada (auth.users não é legível direto pelo usuário)
create or replace function public.receitas_meu_email()
returns text
language sql
stable
security definer
set search_path = public
as $$ select lower(email) from auth.users where id = auth.uid(); $$;
revoke execute on function public.receitas_meu_email() from public, anon;
grant execute on function public.receitas_meu_email() to authenticated;

-- pastas que o usuário logado enxerga, com o papel dele em cada uma
create or replace function public.receitas_minhas_pastas()
returns table (id uuid, nome text, papel text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.nome, public.receitas_papel(p.id)
    from public.receitas_pastas p
   where public.receitas_papel(p.id) is not null
   order by p.nome;
$$;
revoke execute on function public.receitas_minhas_pastas() from public, anon;
grant execute on function public.receitas_minhas_pastas() to authenticated;

-- membro de alguma pasta também entra nas receitas
create or replace function public.tem_acesso_receitas()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from auth.users u
     where u.id = auth.uid()
       and (exists (select 1 from public.receitas_acesso r where r.email = lower(u.email))
         or exists (select 1 from public.receitas_membros m where m.email = lower(u.email)))
  );
$$;

alter table public.receitas_pastas enable row level security;
drop policy if exists receitas_pastas_ver on public.receitas_pastas;
create policy receitas_pastas_ver on public.receitas_pastas for select to authenticated
  using (public.receitas_papel(id) is not null);
drop policy if exists receitas_pastas_admin on public.receitas_pastas;
create policy receitas_pastas_admin on public.receitas_pastas for all to authenticated
  using (public.eh_admin()) with check (public.eh_admin());
grant select, insert, update, delete on public.receitas_pastas to authenticated;

alter table public.receitas_membros enable row level security;
drop policy if exists receitas_membros_ver on public.receitas_membros;
create policy receitas_membros_ver on public.receitas_membros for select to authenticated
  using (public.receitas_papel(pasta_id) = 'admin'
      or email = public.receitas_meu_email());
drop policy if exists receitas_membros_admin on public.receitas_membros;
create policy receitas_membros_admin on public.receitas_membros for all to authenticated
  using (public.receitas_papel(pasta_id) = 'admin') with check (public.receitas_papel(pasta_id) = 'admin');
grant select, insert, update, delete on public.receitas_membros to authenticated;

-- modelo com pasta_id = compartilhado na pasta; sem pasta = só do dono
alter table public.receitas_modelos add column if not exists pasta_id uuid references public.receitas_pastas(id) on delete cascade;
alter table public.receitas_modelos drop constraint if exists receitas_modelos_user_id_nome_key;
drop index if exists public.receitas_modelos_user_chave;
create unique index if not exists receitas_modelos_nome_pessoal on public.receitas_modelos (user_id, nome) where pasta_id is null;
create unique index if not exists receitas_modelos_nome_pasta on public.receitas_modelos (pasta_id, nome) where pasta_id is not null;
create unique index if not exists receitas_modelos_chave_pessoal on public.receitas_modelos (user_id, chave) where chave is not null and pasta_id is null;
create unique index if not exists receitas_modelos_chave_pasta on public.receitas_modelos (pasta_id, chave) where chave is not null and pasta_id is not null;
drop policy if exists receitas_modelos_dono on public.receitas_modelos;
drop policy if exists receitas_modelos_ver on public.receitas_modelos;
create policy receitas_modelos_ver on public.receitas_modelos for select to authenticated
  using (public.tem_acesso_receitas() and (
    (pasta_id is null and user_id = auth.uid()) or public.receitas_papel(pasta_id) is not null));
drop policy if exists receitas_modelos_criar on public.receitas_modelos;
create policy receitas_modelos_criar on public.receitas_modelos for insert to authenticated
  with check (public.tem_acesso_receitas() and user_id = auth.uid() and (
    pasta_id is null or public.receitas_papel(pasta_id) in ('editor', 'admin')));
drop policy if exists receitas_modelos_mudar on public.receitas_modelos;
create policy receitas_modelos_mudar on public.receitas_modelos for update to authenticated
  using (public.tem_acesso_receitas() and (
    (pasta_id is null and user_id = auth.uid()) or public.receitas_papel(pasta_id) in ('editor', 'admin')))
  with check (public.tem_acesso_receitas() and (
    (pasta_id is null and user_id = auth.uid()) or public.receitas_papel(pasta_id) in ('editor', 'admin')));
drop policy if exists receitas_modelos_apagar on public.receitas_modelos;
create policy receitas_modelos_apagar on public.receitas_modelos for delete to authenticated
  using (public.tem_acesso_receitas() and (
    (pasta_id is null and user_id = auth.uid()) or public.receitas_papel(pasta_id) in ('editor', 'admin')));

-- comunidades (produto aberto): qualquer pessoa com acesso às receitas cria
-- uma comunidade e vira admin dela. Pode rodar de novo sem quebrar.

-- nomes podem repetir entre grupos diferentes (duas residências com "Cirurgia Geral")
alter table public.receitas_pastas drop constraint if exists receitas_pastas_nome_key;
alter table public.receitas_pastas add column if not exists criado_por uuid default auth.uid();

-- cria a comunidade e põe quem criou como admin, num passo só
create or replace function public.receitas_criar_comunidade(p_nome text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome text := regexp_replace(trim(coalesce(p_nome, '')), '\s+', ' ', 'g');
  v_email text := public.receitas_meu_email();
  v_id uuid;
begin
  if auth.uid() is null or not (public.tem_acesso_receitas() or public.eh_admin()) then
    raise exception 'sem acesso às receitas';
  end if;
  if length(v_nome) not between 1 and 60 then
    raise exception 'nome da comunidade: de 1 a 60 caracteres';
  end if;
  if (select count(*) from public.receitas_pastas where criado_por = auth.uid()) >= 20 then
    raise exception 'limite de 20 comunidades criadas por pessoa';
  end if;
  if exists (select 1 from public.receitas_pastas p
              where lower(p.nome) = lower(v_nome) and public.receitas_papel(p.id) is not null) then
    raise exception 'você já está numa comunidade com esse nome';
  end if;
  insert into public.receitas_pastas (nome, criado_por) values (v_nome, auth.uid()) returning id into v_id;
  insert into public.receitas_membros (pasta_id, email, papel) values (v_id, v_email, 'admin')
    on conflict (pasta_id, email) do update set papel = 'admin';
  return v_id;
end;
$$;
revoke execute on function public.receitas_criar_comunidade(text) from public, anon;
grant execute on function public.receitas_criar_comunidade(text) to authenticated;

-- receitas_minhas_comunidades(): mais abaixo, junto com a cor da comunidade


-- Um modelo em mais de uma comunidade (ex.: atestado e encaminhamento da Cirurgia Geral
-- também na Ortopedia). É o MESMO modelo: mudou numa, mudou em todas.
-- O modelo tem uma comunidade "de origem" (receitas_modelos.pasta_id): só editor/admin
-- de lá muda ou apaga o texto. Editor/admin de outra comunidade pode tirar o modelo da
-- comunidade dele. Pode rodar de novo sem quebrar.

create table if not exists public.receitas_modelo_comunidades (
  modelo_id  uuid not null references public.receitas_modelos(id) on delete cascade,
  pasta_id   uuid not null references public.receitas_pastas(id) on delete cascade,
  criado_em  timestamptz not null default now(),
  primary key (modelo_id, pasta_id)
);
create index if not exists receitas_modelo_comunidades_pasta on public.receitas_modelo_comunidades (pasta_id);

-- comunidade de origem do modelo (função para as regras não se chamarem em círculo)
create or replace function public.receitas_modelo_origem(p_modelo uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$ select pasta_id from public.receitas_modelos where id = p_modelo; $$;
revoke execute on function public.receitas_modelo_origem(uuid) from public, anon;
grant execute on function public.receitas_modelo_origem(uuid) to authenticated;

-- a pessoa vê o modelo por estar numa das outras comunidades dele?
create or replace function public.receitas_ve_compartilhado(p_modelo uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.receitas_modelo_comunidades c
                  where c.modelo_id = p_modelo and public.receitas_papel(c.pasta_id) is not null);
$$;
revoke execute on function public.receitas_ve_compartilhado(uuid) from public, anon;
grant execute on function public.receitas_ve_compartilhado(uuid) to authenticated;

alter table public.receitas_modelo_comunidades enable row level security;
drop policy if exists receitas_mc_ver on public.receitas_modelo_comunidades;
create policy receitas_mc_ver on public.receitas_modelo_comunidades for select to authenticated
  using (public.receitas_papel(pasta_id) is not null
      or public.receitas_papel(public.receitas_modelo_origem(modelo_id)) in ('editor', 'admin'));
drop policy if exists receitas_mc_criar on public.receitas_modelo_comunidades;
create policy receitas_mc_criar on public.receitas_modelo_comunidades for insert to authenticated
  with check (public.receitas_papel(pasta_id) in ('editor', 'admin')
          and public.receitas_papel(public.receitas_modelo_origem(modelo_id)) in ('editor', 'admin')
          and pasta_id is distinct from public.receitas_modelo_origem(modelo_id));
drop policy if exists receitas_mc_tirar on public.receitas_modelo_comunidades;
create policy receitas_mc_tirar on public.receitas_modelo_comunidades for delete to authenticated
  using (public.receitas_papel(pasta_id) in ('editor', 'admin')
      or public.receitas_papel(public.receitas_modelo_origem(modelo_id)) in ('editor', 'admin'));
grant select, insert, delete on public.receitas_modelo_comunidades to authenticated;

-- quem está numa das outras comunidades também vê (e usa) o modelo
drop policy if exists receitas_modelos_ver on public.receitas_modelos;
create policy receitas_modelos_ver on public.receitas_modelos for select to authenticated
  using (public.tem_acesso_receitas() and (
    (pasta_id is null and user_id = auth.uid())
    or public.receitas_papel(pasta_id) is not null
    or public.receitas_ve_compartilhado(id)));


-- Cor da tag da comunidade e exclusão da comunidade (só quem administra a comunidade).
-- Ao excluir: modelo que também está em outra comunidade continua lá (passa a ter
-- origem na outra); modelo só desta comunidade vai para a conta de quem excluiu
-- (ou é apagado, se a pessoa escolher). Pode rodar de novo sem quebrar.
-- Depende de receitas-comunidades.sql e receitas-modelo-varias-comunidades.sql.

alter table public.receitas_pastas add column if not exists cor text not null default 'verde';
alter table public.receitas_pastas drop constraint if exists receitas_pastas_cor;
alter table public.receitas_pastas add constraint receitas_pastas_cor
  check (cor in ('verde', 'azul', 'roxo', 'rosa', 'vermelho', 'laranja', 'amarelo', 'cinza'));

-- comunidades da pessoa, agora com a cor
drop function if exists public.receitas_minhas_comunidades();
create function public.receitas_minhas_comunidades()
returns table (id uuid, nome text, papel text, pessoas int, cor text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.nome, public.receitas_papel(p.id),
         (select count(*)::int from public.receitas_membros m where m.pasta_id = p.id), p.cor
    from public.receitas_pastas p
   where public.receitas_papel(p.id) is not null
   order by p.nome;
$$;
revoke execute on function public.receitas_minhas_comunidades() from public, anon;
grant execute on function public.receitas_minhas_comunidades() to authenticated;

create or replace function public.receitas_cor_comunidade(p_pasta uuid, p_cor text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.receitas_papel(p_pasta) is distinct from 'admin' then
    raise exception 'só quem administra a comunidade muda a cor';
  end if;
  update public.receitas_pastas set cor = p_cor where id = p_pasta;
end;
$$;
revoke execute on function public.receitas_cor_comunidade(uuid, text) from public, anon;
grant execute on function public.receitas_cor_comunidade(uuid, text) to authenticated;

create or replace function public.receitas_excluir_comunidade(p_pasta uuid, p_guardar boolean default true)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome text;
  m record;
  v_nova uuid;
  v_ficaram int := 0;
  v_guardados int := 0;
  v_apagados int := 0;
  v_nome_novo text;
begin
  select nome into v_nome from public.receitas_pastas where id = p_pasta;
  if v_nome is null then raise exception 'comunidade não encontrada'; end if;
  if public.receitas_papel(p_pasta) is distinct from 'admin' then
    raise exception 'só quem administra a comunidade pode excluí-la';
  end if;

  for m in select * from public.receitas_modelos where pasta_id = p_pasta loop
    -- também está em outra comunidade: a origem passa para ela, e ele continua lá
    select c.pasta_id into v_nova
      from public.receitas_modelo_comunidades c
      join public.receitas_pastas p on p.id = c.pasta_id
     where c.modelo_id = m.id and c.pasta_id <> p_pasta
       and not exists (select 1 from public.receitas_modelos x
                        where x.pasta_id = c.pasta_id and x.id <> m.id
                          and (x.nome = m.nome or (m.chave is not null and x.chave = m.chave)))
     order by p.nome limit 1;
    if v_nova is not null then
      delete from public.receitas_modelo_comunidades where modelo_id = m.id and pasta_id = v_nova;
      update public.receitas_modelos set pasta_id = v_nova where id = m.id;
      v_ficaram := v_ficaram + 1;
    elsif p_guardar then
      -- só desta comunidade: vai para a conta de quem exclui
      delete from public.receitas_modelo_comunidades where modelo_id = m.id;
      if m.chave is not null and exists (select 1 from public.receitas_modelos x
            where x.pasta_id is null and x.user_id = auth.uid() and x.chave = m.chave) then
        delete from public.receitas_modelos where id = m.id;  -- você já tem esse documento
        v_apagados := v_apagados + 1;
      else
        v_nome_novo := m.nome;
        if exists (select 1 from public.receitas_modelos x
                    where x.pasta_id is null and x.user_id = auth.uid() and x.nome = m.nome) then
          v_nome_novo := left(m.nome || ' · ' || v_nome, 120);
        end if;
        update public.receitas_modelos set pasta_id = null, user_id = auth.uid(), nome = v_nome_novo where id = m.id;
        v_guardados := v_guardados + 1;
      end if;
    else
      delete from public.receitas_modelos where id = m.id;
      v_apagados := v_apagados + 1;
    end if;
  end loop;

  delete from public.receitas_pastas where id = p_pasta;  -- leva junto membros e compartilhamentos
  return json_build_object('ficaram', v_ficaram, 'guardados', v_guardados, 'apagados', v_apagados);
end;
$$;
revoke execute on function public.receitas_excluir_comunidade(uuid, boolean) from public, anon;
grant execute on function public.receitas_excluir_comunidade(uuid, boolean) to authenticated;


-- Logos e rodapé passam a ser da comunidade: o PDF de um modelo da comunidade sai
-- com o cabeçalho dela, para qualquer pessoa que gere. Só quem administra muda.
-- Modelos de "Minhas receitas" continuam com o cabeçalho da conta (receitas_cabecalho,
-- que fica como está). Comunidade sem logo nem rodapé usa o da conta de quem gera.
-- Pode rodar de novo sem quebrar.

alter table public.receitas_pastas add column if not exists logo1 text;
alter table public.receitas_pastas add column if not exists logo2 text;
alter table public.receitas_pastas add column if not exists rodape text;

create or replace function public.receitas_salvar_cabecalho_comunidade(p_pasta uuid, p_logo1 text, p_logo2 text, p_rodape text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.receitas_papel(p_pasta) is distinct from 'admin' then
    raise exception 'só quem administra a comunidade muda o cabeçalho';
  end if;
  if coalesce(length(p_logo1), 0) > 400000 or coalesce(length(p_logo2), 0) > 400000 then
    raise exception 'logo grande demais';
  end if;
  update public.receitas_pastas
     set logo1 = nullif(p_logo1, ''), logo2 = nullif(p_logo2, ''), rodape = left(coalesce(p_rodape, ''), 1000)
   where id = p_pasta;
end;
$$;
revoke execute on function public.receitas_salvar_cabecalho_comunidade(uuid, text, text, text) from public, anon;
grant execute on function public.receitas_salvar_cabecalho_comunidade(uuid, text, text, text) to authenticated;

-- As comunidades que já existem são do mesmo hospital: começam com as logos e o
-- rodapé da conta de quem administra a Sina. Só preenche comunidade que ainda não
-- tem nada (rodar de novo não apaga o que alguém já mudou).
update public.receitas_pastas p
   set logo1 = c.logo1, logo2 = c.logo2, rodape = coalesce(c.linhas, '')
  from (select rc.logo1, rc.logo2, rc.linhas
          from public.receitas_cabecalho rc
          join public.perfis pf on pf.id = rc.user_id
         where pf.is_admin and (rc.logo1 is not null or rc.logo2 is not null or coalesce(rc.linhas, '') <> '')
         order by rc.atualizado_em desc nulls last
         limit 1) c
 where p.logo1 is null and p.logo2 is null and coalesce(p.rodape, '') = '';


-- avisa a API do Supabase que há tabelas novas
notify pgrst, 'reload schema';
