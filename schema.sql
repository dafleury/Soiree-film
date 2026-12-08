-- Soirée films — schéma de la base (Supabase)
-- À coller une seule fois dans Supabase : SQL Editor > New query > Run.

create extension if not exists pgcrypto;

-- Profils (permanents ou invités d'un soir)
create table if not exists profils (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  couleur text not null default '#e4572e',
  invite boolean not null default false,
  actif boolean not null default true,
  cree_le timestamptz not null default now()
);

-- Cache des fiches films TMDB + offres de streaming en France
create table if not exists films (
  tmdb_id integer primary key,
  titre text,
  titre_original text,
  sortie date,
  affiche text,
  duree integer,
  resume text,
  genres text,
  video text,
  offres jsonb,
  offres_maj timestamptz
);

-- Liste perso de chaque profil
create table if not exists liste (
  profil_id uuid not null references profils(id) on delete cascade,
  tmdb_id integer not null references films(tmdb_id) on delete cascade,
  ajoute_le timestamptz not null default now(),
  vu boolean not null default false,
  vu_le timestamptz,
  primary key (profil_id, tmdb_id)
);

-- Historique des changements de disponibilité
create table if not exists historique_offres (
  id bigserial primary key,
  tmdb_id integer not null references films(tmdb_id) on delete cascade,
  date timestamptz not null default now(),
  resume text not null,
  avant jsonb,
  apres jsonb
);
create index if not exists historique_offres_film on historique_offres(tmdb_id, date desc);

-- Soirées films
create table if not exists soirees (
  id uuid primary key default gen_random_uuid(),
  cree_par uuid references profils(id) on delete set null,
  formule text not null check (formule in ('un_chacun', 'trois_films')),
  mode_vote text not null check (mode_vote in ('telephones', 'appareil')),
  proposeur_id uuid references profils(id) on delete set null,
  etat text not null default 'propositions'
    check (etat in ('propositions', 'vote', 'resultat', 'en_cours', 'terminee', 'annulee')),
  tour integer not null default 1,
  candidats jsonb not null default '[]',
  resultat jsonb,
  gagnant_tmdb integer,
  gagnant_profil uuid references profils(id) on delete set null,
  lancee_le timestamptz,
  fin_prevue timestamptz,
  cree_le timestamptz not null default now()
);

create table if not exists participants (
  soiree_id uuid not null references soirees(id) on delete cascade,
  profil_id uuid not null references profils(id) on delete cascade,
  primary key (soiree_id, profil_id)
);

create table if not exists propositions (
  id uuid primary key default gen_random_uuid(),
  soiree_id uuid not null references soirees(id) on delete cascade,
  profil_id uuid not null references profils(id) on delete cascade,
  tmdb_id integer not null references films(tmdb_id),
  cree_le timestamptz not null default now(),
  unique (soiree_id, profil_id, tmdb_id)
);

create table if not exists votes (
  id bigserial primary key,
  soiree_id uuid not null references soirees(id) on delete cascade,
  tour integer not null,
  votant_id uuid not null references profils(id) on delete cascade,
  proposition_id uuid not null references propositions(id) on delete cascade,
  points integer not null check (points between 1 and 3),
  cree_le timestamptz not null default now(),
  unique (soiree_id, tour, votant_id, proposition_id)
);

create table if not exists notes (
  soiree_id uuid not null references soirees(id) on delete cascade,
  profil_id uuid not null references profils(id) on delete cascade,
  tmdb_id integer not null references films(tmdb_id),
  etoiles integer not null check (etoiles between 1 and 5),
  cree_le timestamptz not null default now(),
  primary key (soiree_id, profil_id)
);

-- Réglages du foyer (abonnements…)
create table if not exists reglages (
  cle text primary key,
  valeur jsonb
);

-- Accès : outil familial sans mot de passe, la clé publique de l'appli peut tout lire et écrire.
do $$
declare t text;
begin
  foreach t in array array['profils','films','liste','historique_offres','soirees',
                           'participants','propositions','votes','notes','reglages']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists famille on %I', t);
    execute format('create policy famille on %I for all to anon, authenticated using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on %I to anon, authenticated', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to anon, authenticated;

-- Profils de départ
insert into profils (nom, couleur)
select * from (values ('David', '#e4572e'), ('Marianne', '#2e86ab'), ('Paul', '#76b041'),
                      ('Lucien', '#f2a541'), ('Anna', '#a14ebf')) v(nom, couleur)
where not exists (select 1 from profils);
