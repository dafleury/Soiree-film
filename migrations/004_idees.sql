-- Soirée films — v4 : idées de film à regarder ensemble (sans vote ni date)
create table if not exists idees (
  id uuid primary key default gen_random_uuid(),
  tmdb_id integer not null,
  type text not null default 'film',
  de uuid references profils(id) on delete cascade,
  pour jsonb not null default '[]',
  reponses jsonb not null default '{}',
  message text,
  test boolean not null default false,
  cree_le timestamptz not null default now()
);
alter table idees enable row level security;
drop policy if exists famille on idees;
create policy famille on idees for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on idees to anon, authenticated;
