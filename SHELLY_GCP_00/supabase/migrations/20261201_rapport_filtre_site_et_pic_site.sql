-- ════════════════════════════════════════════════════════════════════════
--  Rapport Courbe de charge : filtre par site + pic d'un site à plusieurs
--  compteurs de référence (01/12/2026)
-- ════════════════════════════════════════════════════════════════════════
--
--  1. fn_voie_minute et fn_pics_minute lisaient les relevés d'un appareil sans
--     regarder le site. Un compteur déplacé d'un site à l'autre (les 4 compteurs
--     de la Mairie de Pikine viennent de Rufisque, posés le 25/11) faisait
--     remonter dans le rapport du nouveau site ses pics et tensions de l'ancien
--     (pic du 24/11, tension de 71 V pendant la dépose). L'énergie horaire,
--     elle, était déjà filtrée par site (fn_profil_horaire).
--     → nouveau paramètre p_sites (NULL = pas de filtre, comportement d'avant).
--
--  2. Un site sans compteur général Shelly (Pikine : arrivée SENELEC mesurée par
--     un analyseur non collecté) a plusieurs compteurs de référence. Le pic du
--     site n'est pas la somme de leurs pics (ils n'arrivent pas en même temps) :
--     fn_pic_somme_minute additionne les compteurs minute par minute, sur les
--     seules minutes où TOUS ont mesuré, et renvoie les plus fortes.
--
--  Sécurité : security invoker, comme avant → la RLS de shelly_cl s'applique.
-- ════════════════════════════════════════════════════════════════════════

-- ── 1a. fn_voie_minute + p_sites ──
-- Ajouter un paramètre change la signature : on retire l'ancienne pour ne pas
-- garder deux versions (un appel nommé sans p_sites prend la nouvelle).
drop function if exists fn_voie_minute(text, timestamptz, timestamptz, int, int);
create or replace function fn_voie_minute(
  p_device_id text, p_debut timestamptz, p_fin timestamptz,
  p_talon_debut int default 0, p_talon_fin int default 3,
  p_sites text[] default null
)
returns table(
  device_id text, nb_releves int, p_max float8, heure_p_max timestamptz,
  p_min float8, talon_w float8, v_min float8, v_max float8
)
language sql
stable
security invoker
set search_path = public
set statement_timeout = '55s'
as $$
  with
  brut as materialized (
    select c.ts, c.power_w, c.v_a, c.v_b, c.v_c, c.voltage_v
    from shelly_cl c
    where c.device_id = p_device_id and c.ts >= p_debut and c.ts < p_fin
      and (p_sites is null or c.site = any(p_sites))
  ),
  stats as (
    select count(b.power_w)::int as n, max(b.power_w) as maxi, min(b.power_w) as mini,
           (array_agg(b.ts order by b.power_w desc nulls last, b.ts))[1] as ts_max
    from brut b
  ),
  tensions as (
    select min(t.v) as vmin, max(t.v) as vmax
    from (select unnest(array[b.v_a, b.v_b, b.v_c, b.voltage_v]) as v from brut b) t
    where t.v >= 50
  ),
  talon as (
    select percentile_cont(0.5) within group (order by h.power_w_moy) as w
    from shelly_cl_horaire h
    where h.device_id = p_device_id
      and (p_sites is null or h.site = any(p_sites))
      and h.ts_heure >= date_trunc('hour', p_debut) and h.ts_heure < p_fin
      and extract(hour from h.ts_heure at time zone 'UTC') >= p_talon_debut
      and extract(hour from h.ts_heure at time zone 'UTC') <  p_talon_fin
      and h.power_w_moy is not null
  )
  select p_device_id, s.n, s.maxi, date_trunc('minute', s.ts_max), s.mini, ta.w, t.vmin, t.vmax
  from stats s, tensions t, talon ta
  where s.n > 0
$$;

revoke all on function fn_voie_minute(text, timestamptz, timestamptz, int, int, text[]) from public;
grant execute on function fn_voie_minute(text, timestamptz, timestamptz, int, int, text[]) to authenticated;

-- ── 1b. fn_pics_minute : p_sites existait déjà, il filtre maintenant aussi le compteur ──
create or replace function fn_pics_minute(
  p_debut timestamptz, p_fin timestamptz, p_compteur text,
  p_sites text[] default null, p_device_ids text[] default null, p_nb int default 15
)
returns table(minute timestamptz, power_w float8, circuits jsonb)
language sql
stable
security invoker
set search_path = public
set statement_timeout = '55s'
as $$
  with
  top as (
    select date_trunc('minute', c.ts) as m, max(c.power_w) as p
    from shelly_cl c
    where c.device_id = p_compteur and c.ts >= p_debut and c.ts < p_fin and c.power_w is not null
      and (p_sites is null or c.site = any(p_sites))
    group by 1
    order by 2 desc, 1
    limit p_nb
  ),
  ids as (select unnest(fn_appareils_energie(p_debut, p_fin, p_sites, p_device_ids)) as id)
  select t.m, t.p,
         coalesce((
           select jsonb_object_agg(ids.id, round(d.power_w::numeric, 1))
           from ids
           cross join lateral (
             select c.power_w from shelly_cl c
             where c.device_id = ids.id
               and c.ts > t.m - interval '12 minutes' and c.ts < t.m + interval '1 minute'
               and c.power_w is not null
               and (p_sites is null or c.site = any(p_sites))
             order by c.ts desc limit 1
           ) d
         ), '{}'::jsonb)
  from top t
  order by t.p desc, t.m
$$;

-- ── 2. Pic d'un groupe de compteurs, additionnés minute par minute ──
--  circuits = la puissance de chaque compteur à cette minute (même forme que fn_pics_minute).
create or replace function fn_pic_somme_minute(
  p_debut timestamptz, p_fin timestamptz, p_device_ids text[],
  p_sites text[] default null, p_nb int default 15
)
returns table(minute timestamptz, power_w float8, circuits jsonb)
language sql
stable
security invoker
set search_path = public
set statement_timeout = '55s'
as $$
  with
  m as (
    select date_trunc('minute', c.ts) as m, c.device_id, avg(c.power_w) as p
    from shelly_cl c
    where c.device_id = any(p_device_ids) and c.ts >= p_debut and c.ts < p_fin
      and c.power_w is not null
      and (p_sites is null or c.site = any(p_sites))
    group by 1, 2
  )
  select m.m, sum(m.p), jsonb_object_agg(m.device_id, round(m.p::numeric, 1))
  from m
  group by m.m
  having count(*) = cardinality(p_device_ids)
  order by 2 desc, 1
  limit p_nb
$$;

revoke all on function fn_pic_somme_minute(timestamptz, timestamptz, text[], text[], int) from public;
grant execute on function fn_pic_somme_minute(timestamptz, timestamptz, text[], text[], int) to authenticated;
