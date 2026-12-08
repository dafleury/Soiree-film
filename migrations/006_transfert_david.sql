-- Passage en officiel : les données du profil David_test passent sur le vrai profil David.
-- Transférés : liste de films (envies, vus, avis, « avec qui »), séries, artistes suivis, films écartés,
-- sélections, photo de profil, soirées « vues sans vote » et groupes de séries où David_test figure.
-- Non transférés : les soirées avec vote (essais).
-- Les autres profils de test cités (« vu avec Paul_test »…) sont remplacés par le vrai profil du même prénom.

create temporary table _corresp on commit drop as
  select t.id as test_id, r.id as vrai_id
  from profils t
  join profils r on lower(r.nom) = lower(regexp_replace(t.nom, '_test$', '')) and not r.test and r.actif
  where t.test;

create or replace function pg_temp.remap(a jsonb) returns jsonb language sql as $$
  select coalesce(jsonb_agg(distinct v), '[]'::jsonb)
  from (
    select coalesce(c.vrai_id::text, e) as v
    from jsonb_array_elements_text(coalesce(a, '[]'::jsonb)) e
    left join _corresp c on c.test_id::text = e
    -- un profil de test sans équivalent réel est retiré
    where c.vrai_id is not null or not exists (select 1 from profils p where p.id::text = e and p.test)
  ) x
$$;

do $$
declare
  src uuid; dst uuid; n int;
begin
  select id into src from profils where test and lower(nom) = 'david_test' limit 1;
  select id into dst from profils where not test and actif and lower(nom) = 'david' limit 1;
  if src is null or dst is null then
    raise notice 'Transfert ignoré : profil David_test (%) ou David (%) introuvable', src, dst;
    return;
  end if;

  -- Films : on fusionne avec ce que David avait déjà
  insert into liste as l (profil_id, tmdb_id, ajoute_le, vu, vu_le, avis, avec, vu_avec)
  select dst, tmdb_id, ajoute_le, vu, vu_le, avis, pg_temp.remap(avec), pg_temp.remap(vu_avec)
  from liste where profil_id = src
  on conflict (profil_id, tmdb_id) do update set
    vu = l.vu or excluded.vu,
    vu_le = coalesce(excluded.vu_le, l.vu_le),
    avis = coalesce(excluded.avis, l.avis),
    avec = pg_temp.remap(l.avec || excluded.avec),
    vu_avec = pg_temp.remap(l.vu_avec || excluded.vu_avec);
  get diagnostics n = row_count; raise notice 'Films : %', n;

  -- Séries
  insert into liste_series as l (profil_id, tmdb_id, statut, avis, ajoute_le)
  select dst, tmdb_id, statut, avis, ajoute_le from liste_series where profil_id = src
  on conflict (profil_id, tmdb_id) do update set statut = excluded.statut, avis = coalesce(excluded.avis, l.avis);
  get diagnostics n = row_count; raise notice 'Séries : %', n;

  -- Artistes suivis et films écartés
  insert into suivis select dst, personne_id, nom, photo, cree_le from suivis where profil_id = src on conflict do nothing;
  insert into ecartes (profil_id, tmdb_id, type, cree_le) select dst, tmdb_id, type, cree_le from ecartes where profil_id = src on conflict do nothing;

  -- Sélections créées par David_test
  update selections set profil_id = dst, test = false where profil_id = src;

  -- Photo de profil
  update profils set image = (select image from profils where id = src) where id = dst and (select image from profils where id = src) is not null;

  -- Soirées « vues sans vote » où David_test figure : elles deviennent réelles
  create temporary table _vues on commit drop as
    select s.id from soirees s join participants p on p.soiree_id = s.id
    where s.test and s.formule = 'vue' and p.profil_id = src;
  update soirees s set test = false,
    cree_par = coalesce((select vrai_id from _corresp where test_id = s.cree_par), s.cree_par),
    gagnant_profil = coalesce((select vrai_id from _corresp where test_id = s.gagnant_profil), s.gagnant_profil)
  where s.id in (select id from _vues);
  delete from participants p where p.soiree_id in (select id from _vues) and p.profil_id in (select test_id from _corresp)
    and exists (select 1 from participants q join _corresp c on c.vrai_id = q.profil_id where q.soiree_id = p.soiree_id and c.test_id = p.profil_id);
  update participants p set profil_id = c.vrai_id from _corresp c where p.soiree_id in (select id from _vues) and p.profil_id = c.test_id;
  delete from participants p where p.soiree_id in (select id from _vues) and p.profil_id in (select id from profils where test);
  update notes n set profil_id = c.vrai_id from _corresp c where n.soiree_id in (select id from _vues) and n.profil_id = c.test_id
    and not exists (select 1 from notes m where m.soiree_id = n.soiree_id and m.profil_id = c.vrai_id and m.tmdb_id = n.tmdb_id);
  delete from notes n where n.soiree_id in (select id from _vues) and n.profil_id in (select id from profils where test);
  get diagnostics n = row_count;
  raise notice 'Soirées vues sans vote transférées : %', (select count(*) from _vues);

  -- Groupes de séries où David_test figure
  update series_groupes g set test = false, membres = pg_temp.remap(membres),
    cree_par = coalesce((select vrai_id from _corresp where test_id = g.cree_par), g.cree_par)
  where g.test and g.membres ? src::text;
end $$;
