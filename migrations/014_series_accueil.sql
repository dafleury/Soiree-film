-- Séries sur l'accueil : date du dernier changement de statut (« je viens de commencer ») et historique des nouveautés
-- (nouvel épisode, nouvelle saison, arrivée sur une plateforme), rempli par le robot quotidien.

alter table liste_series add column if not exists maj_le timestamptz;
update liste_series set maj_le = ajoute_le where maj_le is null;
alter table liste_series alter column maj_le set default now();

create or replace function liste_series_maj() returns trigger language plpgsql as $$
begin
  if new.statut is distinct from old.statut then new.maj_le := now(); end if;
  return new;
end $$;
drop trigger if exists liste_series_maj on liste_series;
create trigger liste_series_maj before update on liste_series for each row execute function liste_series_maj();

create table if not exists historique_series (
  id bigserial primary key,
  tmdb_id integer not null references series(tmdb_id) on delete cascade,
  genre text not null,          -- episode, saison, annonce, dispo
  resume text not null,
  date timestamptz not null default now()
);
create index if not exists historique_series_serie on historique_series(tmdb_id, date desc);
alter table historique_series enable row level security;
drop policy if exists famille on historique_series;
create policy famille on historique_series for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on historique_series to anon, authenticated;
grant usage, select on sequence historique_series_id_seq to anon, authenticated;
