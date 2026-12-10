-- Barème du vote choisi à la création de la soirée : 3 (3-2-1) ou 2 (2-1)
alter table soirees add column if not exists bareme smallint not null default 3;
