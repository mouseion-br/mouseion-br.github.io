-- Mouseion: tabelas de visitas e lista, protegidas por RLS (cada pessoa só enxerga as próprias linhas).
-- Cole no SQL Editor do Supabase e execute. Pode rodar de novo sem problema.

create table if not exists public.visitas (
  user_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id        text not null default gen_random_uuid()::text check (char_length(id) <= 64),
  n         integer not null check (n > 0),
  museu     text not null check (char_length(museu) <= 80),
  nome      text not null default '' check (char_length(nome) <= 200),
  municipio text not null default '' check (char_length(municipio) <= 200),
  uf        text not null default '' check (char_length(uf) <= 2),
  data      text,
  nota      smallint not null default 0 check (nota between 0 and 5),
  obs       text not null default '' check (char_length(obs) <= 4000),
  primary key (user_id, id)
);

-- Quem criou a tabela na versão anterior (chave por número de ordem): cada visita ganha um id próprio.
alter table public.visitas add column if not exists id text not null default gen_random_uuid()::text check (char_length(id) <= 64);
alter table public.visitas drop constraint if exists visitas_pkey;
alter table public.visitas add constraint visitas_pkey primary key (user_id, id);

-- A data pode ser parcial ('2019', '2019-05' ou '2019-05-04'), por isso é texto.
alter table public.visitas alter column data type text using data::text;
alter table public.visitas drop constraint if exists visitas_data_formato;
alter table public.visitas add constraint visitas_data_formato check (data ~ '^\d{4}(-\d{2}(-\d{2})?)?$');

create table if not exists public.lista (
  user_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  museu     text not null check (char_length(museu) <= 80),
  nome      text not null default '' check (char_length(nome) <= 200),
  municipio text not null default '' check (char_length(municipio) <= 200),
  uf        text not null default '' check (char_length(uf) <= 2),
  primary key (user_id, museu)
);

alter table public.visitas enable row level security;
alter table public.lista   enable row level security;

-- Sem acesso para visitantes anônimos; só quem está logado, e só às próprias linhas.
revoke all on public.visitas, public.lista from anon;
grant select, insert, update, delete on public.visitas, public.lista to authenticated;

drop policy if exists "visitas: dono" on public.visitas;
create policy "visitas: dono" on public.visitas
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "lista: dono" on public.lista;
create policy "lista: dono" on public.lista
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
