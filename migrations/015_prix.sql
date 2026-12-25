-- Prix de location et d'achat par plateforme (lus chez JustWatch, car TMDB ne donne pas les prix).
-- offres : { "<plateforme normalisée>": { "n": "Apple TV", "rent": 3.99, "buy": 9.99, "url": "…" } }
create table if not exists prix (
  tmdb_id integer primary key,
  offres jsonb not null default '{}',
  maj timestamptz not null default now()
);
alter table prix enable row level security;
drop policy if exists famille on prix;
create policy famille on prix for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on prix to anon, authenticated;
