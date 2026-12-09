-- Chaque membre d'un groupe de série actif a la série dans sa liste (« en cours »),
-- y compris pour les groupes repris de la version de test lors du passage en officiel.
insert into liste_series (profil_id, tmdb_id, statut)
select distinct m.pid::uuid, g.tmdb_id, 'en_cours'
from series_groupes g
cross join lateral jsonb_array_elements_text(g.membres) as m(pid)
join profils p on p.id::text = m.pid
where g.actif and not g.test and not p.test
on conflict (profil_id, tmdb_id) do nothing;
