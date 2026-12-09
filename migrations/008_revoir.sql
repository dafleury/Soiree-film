-- « Envie de le revoir » : un film déjà vu peut revenir dans les envies sans perdre vu / aimé
alter table liste add column if not exists revoir boolean not null default false;
