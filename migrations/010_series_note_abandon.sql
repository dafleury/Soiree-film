-- Séries : note en étoiles, et nombre de saisons au moment où on l'a marquée « vue » (pour repérer une nouvelle saison)
-- (le statut « abandon » n'a pas besoin de changement de schéma : statut est un texte libre)
alter table liste_series add column if not exists etoiles smallint;
alter table liste_series add column if not exists vu_saisons smallint;
