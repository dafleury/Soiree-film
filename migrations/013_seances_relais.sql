-- Relais vers API Cinéma : la clé reste dans le coffre de Supabase (vault, nom « api_cinema »), jamais dans l'appli.
-- L'appli appelle la fonction seances_proches ; chaque réponse est gardée 6 h pour ménager le quota gratuit.
drop table if exists seances;
create extension if not exists http with schema extensions;
create table if not exists seances_cache (cle text primary key, data jsonb not null, maj_le timestamptz not null default now());
alter table seances_cache enable row level security;   -- aucun accès direct : seulement par la fonction

create or replace function public.seances_proches(p_tmdb integer, p_debut text, p_fin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  k text; c text; r extensions.http_response; d jsonb;
  url text := 'https://api.api-cinema.com/v1/showtimes?near=50.639,3.101&radius_km=10&limit=50&include=movie,cinema'
    || '&from=' || p_debut || '&to=' || p_fin || coalesce('&tmdb_id=' || p_tmdb, '');
begin
  if p_debut !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d$' or p_fin !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d$' then
    return jsonb_build_object('erreur', 'dates');
  end if;
  c := coalesce(p_tmdb::text, '*') || '|' || p_debut || '|' || p_fin;
  select data into d from seances_cache where cle = c and maj_le > now() - interval '6 hours';
  if d is not null then return d; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'api_cinema' limit 1;
  if k is null then return jsonb_build_object('erreur', 'cle'); end if;
  r := extensions.http(('GET', url, array[extensions.http_header('Authorization', 'Bearer ' || k)], null, null)::extensions.http_request);
  if r.status <> 200 then return jsonb_build_object('erreur', 'api', 'statut', r.status); end if;
  d := coalesce((r.content::jsonb) -> 'data', '[]'::jsonb);
  insert into seances_cache (cle, data, maj_le) values (c, d, now()) on conflict (cle) do update set data = excluded.data, maj_le = now();
  delete from seances_cache where maj_le < now() - interval '2 days';
  return d;
end $$;
revoke all on function public.seances_proches(integer, text, text) from public;
grant execute on function public.seances_proches(integer, text, text) to anon, authenticated;
