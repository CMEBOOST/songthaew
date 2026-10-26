-- Anonymous daily visitor counter (admin "ผู้เข้าชม" tab). Run after 001_schema.sql.
-- Safe to run more than once; it creates no data and never removes any.
-- One row per (Thai calendar day, random visitor id). No IP, User-Agent or location is stored.

create table if not exists daily_visitors (
  day date not null,
  visitor_id uuid not null,
  visits int not null default 1 check (visits >= 1),
  first_seen timestamptz not null default now(),
  primary key (day, visitor_id)
);

create index if not exists daily_visitors_day_idx on daily_visitors (day);

alter table daily_visitors enable row level security;
revoke all on daily_visitors from anon, authenticated;

-- Count one visit: first visit of the day inserts visits = 1, later ones add 1 (atomic).
create or replace function record_visit(p_day date, p_visitor uuid)
returns void
language sql
security invoker
as $$
  insert into daily_visitors (day, visitor_id)
  values (p_day, p_visitor)
  on conflict (day, visitor_id) do update set visits = daily_visitors.visits + 1;
$$;

-- Summary as jsonb. Windows end at p_today (inclusive):
--   today = p_today only, last7 = p_today and the 6 days before, last30 = p_today and the 29 days before.
-- "visitors" = distinct visitor ids over the whole window, "visits" = sum of visits.
-- "daily" = the last 14 days, oldest first, zero-filled for days without rows.
create or replace function visit_summary(p_today date)
returns jsonb
language sql
stable
security invoker
as $$
  select jsonb_build_object(
    'today', (
      select jsonb_build_object('visitors', count(distinct visitor_id), 'visits', coalesce(sum(visits), 0))
      from daily_visitors
      where day = p_today
    ),
    'last7', (
      select jsonb_build_object('visitors', count(distinct visitor_id), 'visits', coalesce(sum(visits), 0))
      from daily_visitors
      where day between p_today - 6 and p_today
    ),
    'last30', (
      select jsonb_build_object('visitors', count(distinct visitor_id), 'visits', coalesce(sum(visits), 0))
      from daily_visitors
      where day between p_today - 29 and p_today
    ),
    'daily', (
      select jsonb_agg(
        jsonb_build_object(
          'day', to_char(d.day, 'YYYY-MM-DD'),
          'visitors', coalesce(t.visitors, 0),
          'visits', coalesce(t.visits, 0)
        )
        order by d.day
      )
      from (select p_today - 13 + n as day from generate_series(0, 13) as n) as d
      left join (
        select day, count(*) as visitors, sum(visits) as visits
        from daily_visitors
        where day between p_today - 13 and p_today
        group by day
      ) as t on t.day = d.day
    )
  );
$$;

-- Only the backend (service-role key) may call these; anon/authenticated API keys must not.
revoke execute on function record_visit(date, uuid) from public, anon, authenticated;
revoke execute on function visit_summary(date) from public, anon, authenticated;
grant execute on function record_visit(date, uuid) to service_role;
grant execute on function visit_summary(date) to service_role;
