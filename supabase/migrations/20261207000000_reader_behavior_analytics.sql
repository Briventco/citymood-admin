-- Anonymous device-level reader behavior tracking and audience insights.
-- Tracks per-device reads, dwell time, scroll depth, category affinity, and searches
-- without requiring sign-in, while keeping a nullable user_id ready for future reader accounts.

create table if not exists public.reader_devices (
  device_id text primary key check (char_length(device_id) between 32 and 128),
  user_id uuid references public.profiles (id) on delete set null,
  device_type text not null default 'unknown' check (device_type in ('mobile', 'tablet', 'desktop', 'unknown')),
  visit_count integer not null default 0 check (visit_count >= 0),
  articles_read_count integer not null default 0 check (articles_read_count >= 0),
  total_engaged_seconds integer not null default 0 check (total_engaged_seconds >= 0),
  preferred_category text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.reader_behavior_events (
  id bigint generated always as identity primary key,
  device_id text not null references public.reader_devices (device_id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  event_type text not null check (event_type in ('article_open', 'article_engage', 'category_visit', 'search', 'homepage_visit')),
  article_id uuid references public.articles (id) on delete cascade,
  category_slug text,
  search_query text,
  engaged_seconds integer not null default 0 check (engaged_seconds >= 0 and engaged_seconds <= 7200),
  max_scroll_pct smallint not null default 0 check (max_scroll_pct >= 0 and max_scroll_pct <= 100),
  device_type text not null default 'unknown' check (device_type in ('mobile', 'tablet', 'desktop', 'unknown')),
  referrer_host text,
  occurred_at timestamptz not null default now()
);

create table if not exists public.reader_device_reads (
  device_id text not null references public.reader_devices (device_id) on delete cascade,
  article_id uuid not null references public.articles (id) on delete cascade,
  category_slug text,
  open_count integer not null default 1 check (open_count >= 1),
  engaged_seconds integer not null default 0 check (engaged_seconds >= 0),
  max_scroll_pct smallint not null default 0 check (max_scroll_pct >= 0 and max_scroll_pct <= 100),
  completed boolean not null default false,
  first_read_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key (device_id, article_id)
);

create table if not exists public.reader_category_affinity (
  device_id text not null references public.reader_devices (device_id) on delete cascade,
  category_slug text not null,
  views integer not null default 0 check (views >= 0),
  engaged_seconds integer not null default 0 check (engaged_seconds >= 0),
  completed_reads integer not null default 0 check (completed_reads >= 0),
  score numeric(10, 2) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (device_id, category_slug)
);

create index if not exists reader_devices_last_seen_idx on public.reader_devices (last_seen_at desc);
create index if not exists reader_devices_user_idx on public.reader_devices (user_id) where user_id is not null;
create index if not exists reader_behavior_events_occurred_idx on public.reader_behavior_events (occurred_at desc);
create index if not exists reader_behavior_events_type_time_idx on public.reader_behavior_events (event_type, occurred_at desc);
create index if not exists reader_behavior_events_device_time_idx on public.reader_behavior_events (device_id, occurred_at desc);
create index if not exists reader_behavior_events_article_time_idx on public.reader_behavior_events (article_id, occurred_at desc) where article_id is not null;
create index if not exists reader_device_reads_article_idx on public.reader_device_reads (article_id, last_read_at desc);
create index if not exists reader_category_affinity_cat_idx on public.reader_category_affinity (category_slug, score desc);

alter table public.reader_devices enable row level security;
alter table public.reader_behavior_events enable row level security;
alter table public.reader_device_reads enable row level security;
alter table public.reader_category_affinity enable row level security;

drop policy if exists reader_devices_read_analytics on public.reader_devices;
create policy reader_devices_read_analytics
on public.reader_devices for select to authenticated
using (public.has_permission('analytics:view'));

drop policy if exists reader_events_read_analytics on public.reader_behavior_events;
create policy reader_events_read_analytics
on public.reader_behavior_events for select to authenticated
using (public.has_permission('analytics:view'));

drop policy if exists reader_reads_read_analytics on public.reader_device_reads;
create policy reader_reads_read_analytics
on public.reader_device_reads for select to authenticated
using (public.has_permission('analytics:view'));

drop policy if exists reader_affinity_read_analytics on public.reader_category_affinity;
create policy reader_affinity_read_analytics
on public.reader_category_affinity for select to authenticated
using (public.has_permission('analytics:view'));

-- Records a validated public reader behavior event and updates per-device read state & category affinity.
create or replace function public.record_reader_event(
  p_device_id text,
  p_event_type text,
  p_article_id uuid default null,
  p_category_slug text default null,
  p_search_query text default null,
  p_engaged_seconds integer default 0,
  p_max_scroll_pct integer default 0,
  p_device_type text default 'unknown',
  p_referrer_host text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_device_id text := left(trim(coalesce(p_device_id, '')), 128);
  v_device_type text := case when p_device_type in ('mobile', 'tablet', 'desktop') then p_device_type else 'unknown' end;
  v_engaged integer := greatest(0, least(coalesce(p_engaged_seconds, 0), 7200));
  v_scroll smallint := greatest(0, least(coalesce(p_max_scroll_pct, 0), 100))::smallint;
  v_category text := nullif(left(trim(coalesce(p_category_slug, '')), 80), '');
  v_query text := nullif(left(trim(coalesce(p_search_query, '')), 120), '');
  v_referrer text := nullif(left(trim(coalesce(p_referrer_host, '')), 120), '');
  v_prev_engaged integer := 0;
  v_prev_completed boolean := false;
  v_was_read boolean := false;
  v_delta_engaged integer := 0;
  v_now_completed boolean := false;
  v_newly_completed boolean := false;
  v_score_delta numeric(10, 2) := 0;
  v_top_category text;
begin
  if char_length(v_device_id) < 32 then
    return;
  end if;

  if p_event_type not in ('article_open', 'article_engage', 'category_visit', 'search', 'homepage_visit') then
    return;
  end if;

  if p_event_type in ('article_open', 'article_engage') then
    if p_article_id is null then
      return;
    end if;

    select coalesce(v_category, c.slug)
    into v_category
    from public.articles a
    left join public.categories c on c.id = a.category_id
    where a.id = p_article_id
      and a.status = 'published'
      and a.published_at <= now();

    if not found then
      return;
    end if;
  end if;

  insert into public.reader_devices (device_id, user_id, device_type, visit_count, first_seen_at, last_seen_at)
  values (
    v_device_id,
    v_user_id,
    v_device_type,
    case when p_event_type = 'homepage_visit' then 1 else 0 end,
    now(),
    now()
  )
  on conflict (device_id)
  do update set
    user_id = coalesce(reader_devices.user_id, excluded.user_id),
    device_type = case when excluded.device_type <> 'unknown' then excluded.device_type else reader_devices.device_type end,
    visit_count = reader_devices.visit_count + case when p_event_type = 'homepage_visit' then 1 else 0 end,
    last_seen_at = now();

  insert into public.reader_behavior_events (
    device_id,
    user_id,
    event_type,
    article_id,
    category_slug,
    search_query,
    engaged_seconds,
    max_scroll_pct,
    device_type,
    referrer_host
  )
  values (
    v_device_id,
    v_user_id,
    p_event_type,
    p_article_id,
    v_category,
    v_query,
    v_engaged,
    v_scroll,
    v_device_type,
    v_referrer
  );

  if p_event_type in ('article_open', 'article_engage') and p_article_id is not null then
    select r.engaged_seconds, r.completed, true
    into v_prev_engaged, v_prev_completed, v_was_read
    from public.reader_device_reads r
    where r.device_id = v_device_id and r.article_id = p_article_id;

    v_delta_engaged := greatest(0, v_engaged - coalesce(v_prev_engaged, 0));
    v_now_completed := coalesce(v_prev_completed, false) or v_scroll >= 75 or v_engaged >= 30;
    v_newly_completed := v_now_completed and not coalesce(v_prev_completed, false);

    insert into public.reader_device_reads (
      device_id,
      article_id,
      category_slug,
      open_count,
      engaged_seconds,
      max_scroll_pct,
      completed,
      first_read_at,
      last_read_at
    )
    values (
      v_device_id,
      p_article_id,
      v_category,
      1,
      v_engaged,
      v_scroll,
      v_now_completed,
      now(),
      now()
    )
    on conflict (device_id, article_id)
    do update set
      category_slug = coalesce(excluded.category_slug, reader_device_reads.category_slug),
      open_count = reader_device_reads.open_count + case when p_event_type = 'article_open' then 1 else 0 end,
      engaged_seconds = greatest(reader_device_reads.engaged_seconds, excluded.engaged_seconds),
      max_scroll_pct = greatest(reader_device_reads.max_scroll_pct, excluded.max_scroll_pct),
      completed = reader_device_reads.completed or excluded.completed,
      last_read_at = now();

    update public.reader_devices
    set
      articles_read_count = articles_read_count + case when not coalesce(v_was_read, false) then 1 else 0 end,
      total_engaged_seconds = total_engaged_seconds + v_delta_engaged,
      last_seen_at = now()
    where device_id = v_device_id;

    if v_category is not null then
      v_score_delta :=
        (case when p_event_type = 'article_open' then 1.0 else 0.0 end)
        + least(v_delta_engaged, 300) * 0.05
        + (case when v_newly_completed then 2.0 else 0.0 end);

      insert into public.reader_category_affinity (
        device_id,
        category_slug,
        views,
        engaged_seconds,
        completed_reads,
        score,
        updated_at
      )
      values (
        v_device_id,
        v_category,
        case when p_event_type = 'article_open' then 1 else 0 end,
        v_delta_engaged,
        case when v_newly_completed then 1 else 0 end,
        v_score_delta,
        now()
      )
      on conflict (device_id, category_slug)
      do update set
        views = reader_category_affinity.views + case when p_event_type = 'article_open' then 1 else 0 end,
        engaged_seconds = reader_category_affinity.engaged_seconds + v_delta_engaged,
        completed_reads = reader_category_affinity.completed_reads + case when v_newly_completed then 1 else 0 end,
        score = reader_category_affinity.score + v_score_delta,
        updated_at = now();
    end if;
  elsif p_event_type = 'category_visit' and v_category is not null then
    insert into public.reader_category_affinity (device_id, category_slug, views, score, updated_at)
    values (v_device_id, v_category, 0, 0.5, now())
    on conflict (device_id, category_slug)
    do update set
      score = reader_category_affinity.score + 0.5,
      updated_at = now();
  end if;

  if v_category is not null then
    select a.category_slug
    into v_top_category
    from public.reader_category_affinity a
    where a.device_id = v_device_id
    order by a.score desc, a.updated_at desc
    limit 1;

    if v_top_category is not null then
      update public.reader_devices
      set preferred_category = v_top_category
      where device_id = v_device_id;
    end if;
  end if;
end;
$$;

revoke all on function public.record_reader_event(text, text, uuid, text, text, integer, integer, text, text) from public;
grant execute on function public.record_reader_event(text, text, uuid, text, text, integer, integer, text, text) to anon, authenticated;

-- Admin analytics RPCs (gated by analytics:view permission).
create or replace function public.get_audience_summary(p_days integer default 30)
returns table (
  unique_devices bigint,
  returning_devices bigint,
  article_opens bigint,
  completed_reads bigint,
  avg_engaged_seconds numeric,
  mobile_devices bigint,
  tablet_devices bigint,
  desktop_devices bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)));
begin
  if not public.has_permission('analytics:view') then
    raise exception 'Permission analytics:view is required';
  end if;

  return query
  with active_devices as (
    select d.device_id, d.device_type, d.visit_count, d.articles_read_count
    from public.reader_devices d
    where d.last_seen_at >= v_cutoff
  ),
  period_reads as (
    select r.engaged_seconds, r.completed
    from public.reader_device_reads r
    where r.last_read_at >= v_cutoff
  ),
  period_opens as (
    select count(*)::bigint as cnt
    from public.reader_behavior_events e
    where e.event_type = 'article_open'
      and e.occurred_at >= v_cutoff
  )
  select
    (select count(*)::bigint from active_devices),
    (select count(*)::bigint from active_devices where visit_count > 1 or articles_read_count > 1),
    (select cnt from period_opens),
    (select count(*)::bigint from period_reads where completed),
    coalesce((select round(avg(engaged_seconds)::numeric, 1) from period_reads where engaged_seconds > 0), 0),
    (select count(*)::bigint from active_devices where device_type = 'mobile'),
    (select count(*)::bigint from active_devices where device_type = 'tablet'),
    (select count(*)::bigint from active_devices where device_type = 'desktop');
end;
$$;

revoke all on function public.get_audience_summary(integer) from public;
grant execute on function public.get_audience_summary(integer) to authenticated;

create or replace function public.get_category_insights(p_days integer default 30)
returns table (
  category_slug text,
  category_name text,
  opens bigint,
  unique_devices bigint,
  completed_reads bigint,
  avg_engaged_seconds numeric,
  total_affinity numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)));
begin
  if not public.has_permission('analytics:view') then
    raise exception 'Permission analytics:view is required';
  end if;

  return query
  with read_stats as (
    select
      r.category_slug,
      sum(r.open_count)::bigint as opens,
      count(distinct r.device_id)::bigint as unique_devices,
      count(*) filter (where r.completed)::bigint as completed_reads,
      coalesce(round(avg(r.engaged_seconds) filter (where r.engaged_seconds > 0)::numeric, 1), 0) as avg_engaged_seconds
    from public.reader_device_reads r
    where r.last_read_at >= v_cutoff
      and r.category_slug is not null
    group by r.category_slug
  ),
  affinity_stats as (
    select
      a.category_slug,
      round(sum(a.score)::numeric, 1) as total_affinity
    from public.reader_category_affinity a
    where a.updated_at >= v_cutoff
    group by a.category_slug
  )
  select
    coalesce(rs.category_slug, af.category_slug) as category_slug,
    coalesce(c.name, coalesce(rs.category_slug, af.category_slug)) as category_name,
    coalesce(rs.opens, 0)::bigint as opens,
    coalesce(rs.unique_devices, 0)::bigint as unique_devices,
    coalesce(rs.completed_reads, 0)::bigint as completed_reads,
    coalesce(rs.avg_engaged_seconds, 0) as avg_engaged_seconds,
    coalesce(af.total_affinity, 0) as total_affinity
  from read_stats rs
  full outer join affinity_stats af on af.category_slug = rs.category_slug
  left join public.categories c on c.slug = coalesce(rs.category_slug, af.category_slug)
  order by total_affinity desc, opens desc;
end;
$$;

revoke all on function public.get_category_insights(integer) from public;
grant execute on function public.get_category_insights(integer) to authenticated;

create or replace function public.get_article_engagement(p_days integer default 30, p_limit integer default 12)
returns table (
  article_id uuid,
  title text,
  slug text,
  category_slug text,
  opens bigint,
  unique_devices bigint,
  completed_reads bigint,
  avg_engaged_seconds numeric,
  avg_scroll_pct numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)));
begin
  if not public.has_permission('analytics:view') then
    raise exception 'Permission analytics:view is required';
  end if;

  return query
  select
    a.id as article_id,
    a.title,
    a.slug,
    c.slug as category_slug,
    sum(r.open_count)::bigint as opens,
    count(distinct r.device_id)::bigint as unique_devices,
    count(*) filter (where r.completed)::bigint as completed_reads,
    coalesce(round(avg(r.engaged_seconds) filter (where r.engaged_seconds > 0)::numeric, 1), 0) as avg_engaged_seconds,
    coalesce(round(avg(r.max_scroll_pct)::numeric, 0), 0) as avg_scroll_pct
  from public.reader_device_reads r
  join public.articles a on a.id = r.article_id
  left join public.categories c on c.id = a.category_id
  where r.last_read_at >= v_cutoff
  group by a.id, a.title, a.slug, c.slug
  order by opens desc, completed_reads desc, avg_engaged_seconds desc
  limit greatest(1, least(coalesce(p_limit, 12), 50));
end;
$$;

revoke all on function public.get_article_engagement(integer, integer) from public;
grant execute on function public.get_article_engagement(integer, integer) to authenticated;

create or replace function public.get_top_reader_searches(p_days integer default 30, p_limit integer default 10)
returns table (
  search_query text,
  searches bigint,
  unique_devices bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)));
begin
  if not public.has_permission('analytics:view') then
    raise exception 'Permission analytics:view is required';
  end if;

  return query
  select
    lower(trim(e.search_query)) as search_query,
    count(*)::bigint as searches,
    count(distinct e.device_id)::bigint as unique_devices
  from public.reader_behavior_events e
  where e.event_type = 'search'
    and e.search_query is not null
    and e.occurred_at >= v_cutoff
  group by lower(trim(e.search_query))
  order by searches desc, unique_devices desc
  limit greatest(1, least(coalesce(p_limit, 10), 50));
end;
$$;

revoke all on function public.get_top_reader_searches(integer, integer) from public;
grant execute on function public.get_top_reader_searches(integer, integer) to authenticated;
