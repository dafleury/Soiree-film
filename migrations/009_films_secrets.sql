-- Soirées « films secrets » : les propositions restent cachées jusqu'à ce que l'organisateur les dévoile, puis il ouvre le vote
alter table soirees add column if not exists films_secrets boolean not null default false;
alter table soirees add column if not exists devoile boolean not null default false;
alter table soirees add column if not exists prets boolean not null default false;
