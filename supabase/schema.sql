-- ACMK - Associação Corpo e Mente de Karatê
-- Rode este SQL no Supabase: Dashboard > SQL Editor > New query > colar > Run.
-- Ordem das faixas ACMK (sem faixa azul): Branca, Branca ponta amarela, Amarela,
-- Vermelha, Laranja, Verde, Roxa, Marrom, Preta.
-- 10º Kyu Branca | 9º Branca ponta amarela | 8º Amarela | 7º Vermelha |
-- 6º Laranja | 5º Verde | 4º Roxa | 3º Marrom | Dan Preta
-- Apenas um Kyu de faixa marrom: o 3º Kyu. Depois dele vem direto o Dan.

create extension if not exists "pgcrypto";

-- ============ TABELAS ============

create table if not exists public.turmas (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  dias text not null default '',
  horario_inicio time,
  horario_fim time,
  sensei text default '',
  capacidade int default 30,
  created_at timestamptz default now()
);

create table if not exists public.alunos (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  data_nascimento date,
  telefone text default '',
  whatsapp text default '',
  email text default '',
  endereco text default '',
  cidade text default '',
  cep text default '',
  cpf_numero text default '',
  rg_numero text default '',
  foto_data_url text,
  cpf_imagem_data_url text,
  rg_imagem_data_url text,
  turma_id uuid references public.turmas(id) on delete set null,
  kyu_atual text not null default '10º Kyu',
  faixa_atual text not null default 'Branca',
  data_graduacao_atual date,
  graduacoes jsonb not null default '[]'::jsonb,
  responsavel1 jsonb not null default '{}'::jsonb,
  responsavel2 jsonb not null default '{}'::jsonb,
  mensalidade_valor numeric(10,2) not null default 150,
  ativo boolean not null default true,
  created_at timestamptz default now()
);

create table if not exists public.professores (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  telefone text default '',
  whatsapp text default '',
  email text default '',
  kyu_atual text not null default '10º Kyu',
  faixa_atual text not null default 'Branca',
  data_graduacao_atual date,
  graduacoes jsonb not null default '[]'::jsonb,
  papel text not null default 'Professor' check (papel in ('Professor', 'Estagiário')),
  ativo boolean not null default true,
  created_at timestamptz default now()
);

create table if not exists public.graduacoes (
  id uuid primary key default gen_random_uuid(),
  aluno_id uuid not null references public.alunos(id) on delete cascade,
  kyu text not null,
  faixa text not null,
  data date not null,
  created_at timestamptz default now()
);

create table if not exists public.presencas (
  id uuid primary key default gen_random_uuid(),
  turma_id uuid references public.turmas(id) on delete cascade,
  aluno_id uuid not null references public.alunos(id) on delete cascade,
  data date not null,
  presente boolean not null default true,
  unique (turma_id, aluno_id, data)
);

create table if not exists public.mensalidades (
  id uuid primary key default gen_random_uuid(),
  aluno_id uuid not null references public.alunos(id) on delete cascade,
  competencia text not null, -- YYYY-MM
  valor numeric(10,2) not null,
  vencimento date not null,
  status text not null default 'pendente' check (status in ('pendente','pago','atrasado')),
  pago_em date,
  unique (aluno_id, competencia)
);

create table if not exists public.exames_faixa (
  id uuid primary key default gen_random_uuid(),
  aluno_id uuid not null references public.alunos(id) on delete cascade,
  kyu text not null,
  faixa text not null,
  data_exame date not null,
  valor_total numeric(10,2) not null,
  parcelas int not null default 1,
  primeiro_vencimento date not null,
  created_at timestamptz default now()
);

create table if not exists public.parcelas_exame (
  id uuid primary key default gen_random_uuid(),
  exame_id uuid not null references public.exames_faixa(id) on delete cascade,
  numero int not null,
  valor numeric(10,2) not null,
  vencimento date not null,
  status text not null default 'pendente' check (status in ('pendente','pago','atrasado'))
);

create table if not exists public.convocacoes (
  id uuid primary key default gen_random_uuid(),
  aluno_id uuid not null references public.alunos(id) on delete cascade,
  kyu text not null,
  faixa text not null,
  data date not null,
  horario time,
  local text default 'Dojo ACMK',
  observacoes text default '',
  convite_enviado boolean not null default false,
  data_envio_convite date,
  status_confirmacao text not null default 'aguardando'
    check (status_confirmacao in ('aguardando','confirmado','nao_vai')),
  info_confirmacao text default '',
  data_confirmacao date,
  created_at timestamptz default now()
);

-- Índices úteis
create index if not exists idx_alunos_turma on public.alunos(turma_id);
create index if not exists idx_alunos_nome on public.alunos(nome);
create index if not exists idx_professores_nome on public.professores(nome);
create index if not exists idx_mensalidades_comp on public.mensalidades(competencia);
create index if not exists idx_presencas_data on public.presencas(data);

-- ============ RLS (Row Level Security) ============
-- Política simples e adequada para 3 administradores autenticados:
-- qualquer usuário autenticado pode ler/escrever todas as tabelas.
-- NÃO use a chave service_role no frontend. Use apenas a anon key pública.
-- Se no futuro houver perfis com menos acesso (ex.: só leitura), crie uma
-- tabela profiles (id uuid references auth.users, role text) e restrinja
-- por role em vez de apenas authenticated.

alter table public.turmas enable row level security;
alter table public.alunos enable row level security;
alter table public.professores enable row level security;
alter table public.graduacoes enable row level security;
alter table public.presencas enable row level security;
alter table public.mensalidades enable row level security;
alter table public.exames_faixa enable row level security;
alter table public.parcelas_exame enable row level security;
alter table public.convocacoes enable row level security;

drop policy if exists "admins_all" on public.turmas;
create policy "admins_all" on public.turmas for all to authenticated using (true) with check (true);
drop policy if exists "admins_all" on public.alunos;
create policy "admins_all" on public.alunos for all to authenticated using (true) with check (true);
drop policy if exists "admins_all" on public.professores;
create policy "admins_all" on public.professores for all to authenticated using (true) with check (true);
drop policy if exists "admins_all" on public.graduacoes;
create policy "admins_all" on public.graduacoes for all to authenticated using (true) with check (true);
drop policy if exists "admins_all" on public.presencas;
create policy "admins_all" on public.presencas for all to authenticated using (true) with check (true);
drop policy if exists "admins_all" on public.mensalidades;
create policy "admins_all" on public.mensalidades for all to authenticated using (true) with check (true);
drop policy if exists "admins_all" on public.exames_faixa;
create policy "admins_all" on public.exames_faixa for all to authenticated using (true) with check (true);
drop policy if exists "admins_all" on public.parcelas_exame;
create policy "admins_all" on public.parcelas_exame for all to authenticated using (true) with check (true);
drop policy if exists "admins_all" on public.convocacoes;
create policy "admins_all" on public.convocacoes for all to authenticated using (true) with check (true);

-- ============ MIGRAÇÃO — KYU MARROM ÚNICO (3º Kyu) ============
-- A ACMK tem apenas um Kyu de faixa marrom: o 3º Kyu. Registros antigos
-- com 2º ou 1º Kyu (também marrom) passam a 3º Kyu Marrom. Pode rodar
-- de novo sem efeito: depois da primeira execução não resta 2º/1º Kyu.
update public.alunos set kyu_atual = '3º Kyu' where kyu_atual in ('2º Kyu', '1º Kyu');
update public.professores set kyu_atual = '3º Kyu' where kyu_atual in ('2º Kyu', '1º Kyu');
update public.graduacoes set kyu = '3º Kyu' where kyu in ('2º Kyu', '1º Kyu');
update public.exames_faixa set kyu = '3º Kyu' where kyu in ('2º Kyu', '1º Kyu');
update public.convocacoes set kyu = '3º Kyu' where kyu in ('2º Kyu', '1º Kyu');
-- Históricos guardados em jsonb (coluna graduacoes de alunos/professores):
update public.alunos set graduacoes = (
  select coalesce(jsonb_agg(case when (elem->>'kyu') in ('2º Kyu', '1º Kyu')
    then jsonb_set(elem, '{kyu}', '"3º Kyu"') else elem end), '[]'::jsonb)
  from jsonb_array_elements(graduacoes) as elem
) where graduacoes::text like '%2º Kyu%' or graduacoes::text like '%1º Kyu%';
update public.professores set graduacoes = (
  select coalesce(jsonb_agg(case when (elem->>'kyu') in ('2º Kyu', '1º Kyu')
    then jsonb_set(elem, '{kyu}', '"3º Kyu"') else elem end), '[]'::jsonb)
  from jsonb_array_elements(graduacoes) as elem
) where graduacoes::text like '%2º Kyu%' or graduacoes::text like '%1º Kyu%';

-- ============ AUTH — 3 ADMINISTRADORES ============
-- O Supabase Auth NÃO é criado por SQL. Faça no painel:
-- Authentication > Users > Add user, um por vez, com e-mail e senha:
--   1. diegoqjim@gmail.com
--   2. digovysk@gmail.com
--   3. digovysk@hotmail.com
-- Marque "Auto Confirm User" (ou confirme pelo e-mail enviado) para cada um.
-- O app só deixa entrar quem estiver nesta lista (ADMIN_EMAILS em src/types.ts).
-- Para remover um administrador no futuro: apague o usuário em Authentication
-- e retire o e-mail da lista ADMIN_EMAILS, depois faça novo deploy.
