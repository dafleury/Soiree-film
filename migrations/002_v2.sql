-- Soirée films — migration v2 (à coller une fois dans Supabase : SQL Editor > New query > Run)

-- Profils : marquage test et préférences de notification
alter table profils add column if not exists test boolean not null default false;
alter table profils add column if not exists prefs jsonb not null default '{"dispo":true,"soirees":true,"suivis":true}';

-- Soirées : types (vote, vue, tirage), révélation, date prévue, thème, sélection, test
alter table soirees add column if not exists test boolean not null default false;
alter table soirees add column if not exists revelation text not null default 'chacun';
alter table soirees add column if not exists date_prevue timestamptz;
alter table soirees add column if not exists theme text;
alter table soirees add column if not exists selection_id uuid;
alter table soirees add column if not exists date_film date;
alter table soirees drop constraint if exists soirees_formule_check;
alter table soirees add constraint soirees_formule_check check (formule in ('un_chacun', 'trois_films', 'tirage', 'vue'));
alter table soirees drop constraint if exists soirees_etat_check;
alter table soirees add constraint soirees_etat_check
  check (etat in ('propositions', 'vote', 'resultat', 'en_cours', 'terminee', 'annulee', 'reserve'));

-- Présence confirmée ou en attente
alter table participants add column if not exists statut text not null default 'confirme';

-- Liste : « à voir avec » et « vu avec »
alter table liste add column if not exists avec jsonb not null default '[]';
alter table liste add column if not exists vu_avec jsonb not null default '[]';

-- Films : classification française
alter table films add column if not exists certif text;

-- Notes : plusieurs films par soirée (formule tirage au sort)
alter table notes drop constraint if exists notes_pkey;
alter table notes add primary key (soiree_id, profil_id, tmdb_id);

-- Tirages au sort (un par soir)
create table if not exists tirages (
  id uuid primary key default gen_random_uuid(),
  soiree_id uuid not null references soirees(id) on delete cascade,
  proposition_id uuid not null references propositions(id) on delete cascade,
  tmdb_id integer not null references films(tmdb_id),
  profil_id uuid references profils(id) on delete set null,
  tire_le timestamptz not null default now(),
  lancee_le timestamptz,
  fin_prevue timestamptz
);

-- Sélections de films
create table if not exists selections (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  profil_id uuid references profils(id) on delete set null,
  partagee boolean not null default true,
  test boolean not null default false,
  cree_le timestamptz not null default now()
);
create table if not exists selection_films (
  selection_id uuid not null references selections(id) on delete cascade,
  tmdb_id integer not null references films(tmdb_id) on delete cascade,
  ajoute_par uuid references profils(id) on delete set null,
  ajoute_le timestamptz not null default now(),
  primary key (selection_id, tmdb_id)
);

-- Réalisateurs et acteurs suivis
create table if not exists suivis (
  profil_id uuid not null references profils(id) on delete cascade,
  personne_id integer not null,
  nom text,
  photo text,
  cree_le timestamptz not null default now(),
  primary key (profil_id, personne_id)
);
create table if not exists suivi_alertes (
  profil_id uuid not null references profils(id) on delete cascade,
  tmdb_id integer not null,
  cree_le timestamptz not null default now(),
  primary key (profil_id, tmdb_id)
);

-- Notifications : abonnements des téléphones et file d'envoi
create table if not exists push_abonnements (
  endpoint text primary key,
  profil_id uuid not null references profils(id) on delete cascade,
  abonnement jsonb not null,
  cree_le timestamptz not null default now()
);
create table if not exists notifications (
  id bigserial primary key,
  profil_id uuid not null references profils(id) on delete cascade,
  type text not null default 'soirees',
  titre text not null,
  corps text,
  url text,
  envoyer_apres timestamptz not null default now(),
  envoye_le timestamptz,
  cree_le timestamptz not null default now()
);
create index if not exists notifications_a_envoyer on notifications(envoyer_apres) where envoye_le is null;

-- Accès (outil familial sans mot de passe)
do $$
declare t text;
begin
  foreach t in array array['tirages','selections','selection_films','suivis','suivi_alertes','push_abonnements','notifications']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists famille on %I', t);
    execute format('create policy famille on %I for all to anon, authenticated using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on %I to anon, authenticated', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to anon, authenticated;

-- Profils de test (visibles uniquement dans la version de test)
insert into profils (nom, couleur, test)
select * from (values ('David_test', '#e4572e', true), ('Marianne_test', '#2e86ab', true), ('Paul_test', '#76b041', true),
                      ('Lucien_test', '#f2a541', true), ('Anna_test', '#a14ebf', true)) v(nom, couleur, test)
where not exists (select 1 from profils where test);
