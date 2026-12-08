-- Images de profil, parents, titres et types de soirée, notifications conditionnelles
alter table profils add column if not exists image text;
alter table profils add column if not exists parent boolean not null default false;
update profils set parent = true where nom in ('David', 'Marianne', 'David_test', 'Marianne_test');
alter table soirees add column if not exists titre text;
alter table soirees drop constraint if exists soirees_formule_check;
alter table soirees add constraint soirees_formule_check check (formule in ('un_chacun', 'trois_films', 'tirage', 'vue', 'dictature'));
alter table notifications add column if not exists si_etat text;
