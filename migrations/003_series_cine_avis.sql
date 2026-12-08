-- Soirée films — v3 : avis rapide, séries suivies en groupe, sorties cinéma, recommandations écartées

alter table liste add column if not exists avis text;

create table if not exists series (
  tmdb_id integer primary key,
  titre text, titre_original text, affiche text, debut date, statut text,
  nb_saisons integer, nb_episodes integer, resume text, genres text, video text,
  offres jsonb, dernier_ep jsonb, prochain_ep jsonb, maj timestamptz
);

create table if not exists liste_series (
  profil_id uuid not null references profils(id) on delete cascade,
  tmdb_id integer not null references series(tmdb_id) on delete cascade,
  statut text not null default 'envie',
  avis text,
  ajoute_le timestamptz not null default now(),
  primary key (profil_id, tmdb_id)
);

create table if not exists series_groupes (
  id uuid primary key default gen_random_uuid(),
  tmdb_id integer not null references series(tmdb_id) on delete cascade,
  membres jsonb not null default '[]',
  saison integer,
  episode integer,
  actif boolean not null default true,
  test boolean not null default false,
  cree_par uuid references profils(id) on delete set null,
  cree_le timestamptz not null default now()
);

create table if not exists sorties (
  id uuid primary key default gen_random_uuid(),
  tmdb_id integer references films(tmdb_id),
  cinema text,
  seance timestamptz,
  cree_par uuid references profils(id) on delete set null,
  annulee boolean not null default false,
  test boolean not null default false,
  cree_le timestamptz not null default now()
);

create table if not exists sorties_participants (
  sortie_id uuid not null references sorties(id) on delete cascade,
  profil_id uuid not null references profils(id) on delete cascade,
  reponse text not null default 'invite',
  primary key (sortie_id, profil_id)
);

create table if not exists ecartes (
  profil_id uuid not null references profils(id) on delete cascade,
  tmdb_id integer not null,
  type text not null default 'film',
  cree_le timestamptz not null default now(),
  primary key (profil_id, tmdb_id, type)
);

do $$
declare t text;
begin
  foreach t in array array['series','liste_series','series_groupes','sorties','sorties_participants','ecartes']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists famille on %I', t);
    execute format('create policy famille on %I for all to anon, authenticated using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on %I to anon, authenticated', t);
  end loop;
end $$;
