-- "지금 소식 받기"가 쓰는 표와 권한.
-- Supabase의 SQL Editor에 통째로 붙여 넣고 Run을 누른다. 여러 번 실행해도 되고, 다시 실행해도 허용한 사람과 요청 기록은 남는다.
--
-- 지키는 것
--   로그인하지 않은 사람은 아무것도 읽지 못한다.
--   로그인한 사람은 자기 요청만 읽고, 아무것도 쓰지 못한다.
--   쓰는 것은 서버 함수(functions/live)뿐이다. 서버 함수는 관리자 키를 쓰므로 아래의 줄 단위 권한을 거치지 않는다.

-- ---- 주인이 정하는 것. 한 줄만 있는 표이고 Table Editor에서 고친다.
create table if not exists public.live_settings (
  id boolean primary key default true check (id),
  open_to_everyone boolean not null default false,
  wait_seconds integer not null default 90 check (wait_seconds between 10 and 86400),
  per_person_day integer not null default 20 check (per_person_day >= 0),
  everyone_day integer not null default 80 check (everyone_day >= 0)
);
comment on table public.live_settings is '지금 소식 받기의 설정. open_to_everyone을 켜면 GitHub 계정이 있는 누구나 내 Claude 사용량을 쓴다.';
insert into public.live_settings default values on conflict (id) do nothing;

-- ---- 허용한 사람. 비어 있으면 아무도 쓰지 못한다.
create table if not exists public.live_allowed (
  login text primary key constraint "GitHub 아이디만 적어 주세요 (@ 없이)" check (login ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,98}$'),
  -- 처음 쓸 때 저절로 채워지는 GitHub의 계정 번호. 아이디를 바꾼 뒤 다른 사람이 옛 아이디를 가져가도 통과하지 못한다.
  github_id text
);
comment on table public.live_allowed is '지금 소식 받기를 쓸 수 있는 사람. login에 GitHub 아이디를 적고 github_id는 비워 둔다.';

-- ---- 요청. 한 번 누를 때마다 한 줄.
create table if not exists public.live_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'working', 'done', 'failed')),
  result jsonb check (result is null or (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 20000)),
  created_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz
);
create index if not exists live_requests_by_person on public.live_requests (user_id, created_at desc);
create index if not exists live_requests_by_time on public.live_requests (created_at);

-- ---- 권한. 새 표에 저절로 붙는 권한을 모두 걷고 필요한 것만 다시 준다.
alter table public.live_settings enable row level security;
alter table public.live_allowed enable row level security;
alter table public.live_requests enable row level security;

revoke all on table public.live_settings, public.live_allowed, public.live_requests from public, anon, authenticated, service_role;
grant select on table public.live_settings to service_role;
grant select, update on table public.live_allowed to service_role;
grant select, insert, update, delete on table public.live_requests to service_role;
grant select (id, status, result, created_at, finished_at) on table public.live_requests to authenticated;

drop policy if exists "자기 요청만 읽는다" on public.live_requests;
create policy "자기 요청만 읽는다" on public.live_requests
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- ---- 요청을 받아도 되는지 확인하고, 되면 그 자리에서 한 줄을 적는다.
-- 확인과 적기 사이에 다른 요청이 끼어들면 제한을 지나갈 수 있다. 그래서 먼저 자물쇠를 잡아 한 번에 하나씩만 지나가게 한다.
-- 시각은 now()가 아니라 clock_timestamp()로 본다. now()는 자물쇠를 기다리기 전의 시각이다.
create or replace function public.live_request(p_user uuid, p_github_id text, p_login text)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  rules public.live_settings%rowtype;
  moment timestamptz;
  last_at timestamptz;
  mine integer;
  everyone integer;
  new_id uuid;
begin
  perform pg_advisory_xact_lock(7120250001);
  moment := clock_timestamp();

  select * into rules from public.live_settings where id;
  if not found or p_user is null or coalesce(p_github_id, '') = '' or coalesce(p_login, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;

  if not rules.open_to_everyone and not exists (select 1 from public.live_allowed where github_id = p_github_id) then
    update public.live_allowed set github_id = p_github_id where github_id is null and lower(login) = lower(p_login);
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'not_allowed');
    end if;
  end if;

  delete from public.live_requests where created_at < moment - interval '30 days';

  select max(created_at), count(*) into last_at, mine
    from public.live_requests where user_id = p_user and created_at > moment - interval '24 hours';
  if last_at > moment - make_interval(secs => rules.wait_seconds) then
    return jsonb_build_object('ok', false, 'reason', 'wait',
      'seconds', greatest(1, ceil(extract(epoch from last_at - moment) + rules.wait_seconds))::integer);
  end if;
  if mine >= rules.per_person_day then
    return jsonb_build_object('ok', false, 'reason', 'person_day');
  end if;

  select count(*) into everyone from public.live_requests where created_at > moment - interval '24 hours';
  if everyone >= rules.everyone_day then
    return jsonb_build_object('ok', false, 'reason', 'everyone_day');
  end if;

  insert into public.live_requests (user_id, created_at) values (p_user, moment) returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id, 'seconds', rules.wait_seconds);
end;
$$;

-- 새 함수는 누구나 부를 수 있는 채로 만들어진다. 서버 함수만 남긴다.
revoke all on function public.live_request(uuid, text, text) from public, anon, authenticated;
grant execute on function public.live_request(uuid, text, text) to service_role;
