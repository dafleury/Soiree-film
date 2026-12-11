-- Séances de cinéma près de chez nous (API Cinéma), rafraîchies chaque matin par le robot pour les envies en salle
create table if not exists seances (
  id bigserial primary key,
  tmdb_id integer not null,
  cinema text not null,
  cinema_id text,
  debut text not null,          -- heure locale du cinéma, AAAA-MM-JJTHH:MM
  version text,                 -- VF, VOST, VO…
  format text,
  lien text,
  maj_le timestamptz not null default now()
);
create index if not exists seances_tmdb on seances (tmdb_id, debut);
alter table seances enable row level security;
drop policy if exists famille on seances;
create policy famille on seances for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on seances to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
