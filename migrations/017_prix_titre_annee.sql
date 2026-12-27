-- Correctif : JustWatch a parfois un mauvais identifiant TMDB (ex. Memento) : on reconnaît aussi le film par son titre et son année.
-- Prix sur chaque fiche : l'appli demande à Supabase, qui interroge JustWatch (impossible depuis le téléphone)
-- et garde la réponse 3 jours dans la table prix (la même que remplit le robot chaque nuit).
drop function if exists public.prix_film(integer, text[]);
create or replace function public.prix_film(p_tmdb integer, p_titres text[], p_annee integer default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  r extensions.http_response; d jsonb; q text; corps text; noeud jsonb; o jsonb; x jsonb; k text; c text; v numeric;
  requete text := 'query P($f: TitleFilter!, $country: Country!, $language: Language!, $first: Int!) { popularTitles(country: $country, filter: $f, first: $first) { edges { node { content(country: $country, language: $language) { title originalTitle originalReleaseYear externalIds { tmdbId } } offers(country: $country, platform: WEB) { monetizationType retailPriceValue standardWebURL package { clearName } } } } } }';
begin
  select offres into d from prix where tmdb_id = p_tmdb and maj > now() - interval '3 days';
  if d is not null then return d; end if;
  foreach q in array coalesce(p_titres, '{}') loop
    continue when q is null or q = '';
    corps := jsonb_build_object('query', requete, 'variables', jsonb_build_object(
      'f', jsonb_build_object('searchQuery', q, 'objectTypes', jsonb_build_array('MOVIE')), 'country', 'FR', 'language', 'fr', 'first', 6))::text;
    r := extensions.http(('POST', 'https://apis.justwatch.com/graphql', array[]::extensions.http_header[], 'application/json', corps)::extensions.http_request);
    if r.status <> 200 then return jsonb_build_object('erreur', r.status); end if;
    noeud := null;
    -- d'abord l'identifiant TMDB, sinon même titre (français ou original) et année à un an près
    select e -> 'node' into noeud from jsonb_array_elements(coalesce((r.content::jsonb) #> '{data,popularTitles,edges}', '[]'::jsonb)) e
      where e #>> '{node,content,externalIds,tmdbId}' = p_tmdb::text
         or (p_annee is not null and abs(coalesce((e #>> '{node,content,originalReleaseYear}')::int, 0) - p_annee) <= 1
             and (lower(e #>> '{node,content,title}') = any (select lower(t) from unnest(p_titres) t)
               or lower(e #>> '{node,content,originalTitle}') = any (select lower(t) from unnest(p_titres) t)))
      order by (e #>> '{node,content,externalIds,tmdbId}' = p_tmdb::text) desc limit 1;
    continue when noeud is null;
    o := '{}'::jsonb;
    for x in select * from jsonb_array_elements(coalesce(noeud -> 'offers', '[]'::jsonb)) loop
      k := case x ->> 'monetizationType' when 'RENT' then 'rent' when 'BUY' then 'buy' end;
      v := nullif(x ->> 'retailPriceValue', '')::numeric;
      continue when k is null or v is null or v <= 0 or x #>> '{package,clearName}' is null;
      c := regexp_replace(translate(lower(x #>> '{package,clearName}'), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc'), '[^a-z0-9]', '', 'g');
      if o -> c is null then o := o || jsonb_build_object(c, jsonb_build_object('n', x #>> '{package,clearName}')); end if;
      if o #>> array[c, k] is null or (o #>> array[c, k])::numeric > v then
        o := jsonb_set(o, array[c, k], to_jsonb(v));
        if k = 'rent' or o #>> array[c, 'url'] is null then o := jsonb_set(o, array[c, 'url'], to_jsonb(x ->> 'standardWebURL')); end if;
      end if;
    end loop;
    insert into prix (tmdb_id, offres, maj) values (p_tmdb, o, now()) on conflict (tmdb_id) do update set offres = excluded.offres, maj = now();
    return o;
  end loop;
  insert into prix (tmdb_id, offres, maj) values (p_tmdb, '{}'::jsonb, now()) on conflict (tmdb_id) do update set offres = excluded.offres, maj = now();
  return '{}'::jsonb;
end $$;
revoke all on function public.prix_film(integer, text[], integer) from public;
grant execute on function public.prix_film(integer, text[], integer) to anon, authenticated;

-- on oublie les recherches restées vides, pour les refaire avec la nouvelle règle
delete from prix where offres = '{}'::jsonb;
