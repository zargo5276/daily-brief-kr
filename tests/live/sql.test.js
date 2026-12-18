// setup.sql의 글을 살핀다. 실제 데이터베이스에서 돌려 보는 검사가 아니라, 지우면 안 되는 줄이 남아 있는지 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const sql = readFileSync(new URL('../../supabase/setup.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').replace(/\s+/g, ' ');

test('표마다 줄 단위 권한을 켜고, 저절로 붙은 권한을 걷는다', () => {
  for (const [, table] of sql.matchAll(/create table if not exists (\S+)/g)) assert.ok(sql.includes(`alter table ${table} enable row level security`), table);
  assert.match(sql, /revoke all on table public\.live_settings, public\.live_allowed, public\.live_requests from public, anon, authenticated, service_role;/);
});

test('로그인한 사람에게는 자기 줄을 읽는 것만 준다', () => {
  const grants = [...sql.matchAll(/grant ([^;]+?) to ([^;]+);/g)].filter(([, , to]) => /anon|authenticated|public/.test(to));
  assert.deepEqual(grants.map(([, what, to]) => [what, to]), [['select (id, status, result, created_at, finished_at) on table public.live_requests', 'authenticated']]);
  const policies = sql.match(/create policy [^;]+;/g);
  assert.equal(policies.length, 1);
  assert.match(policies[0], /for select to authenticated using \(\(select auth\.uid\(\)\) = user_id\)/);
});

test('횟수 확인은 자물쇠를 먼저 잡고, 서버 함수만 부른다', () => {
  const body = sql.slice(sql.indexOf('create or replace function'));
  assert.ok(body.indexOf('pg_advisory_xact_lock') > 0 && body.indexOf('pg_advisory_xact_lock') < body.indexOf('clock_timestamp()'));
  assert.ok(body.indexOf('clock_timestamp()') < body.indexOf('select * into rules'));
  assert.match(body, /security invoker set search_path = ''/);
  assert.match(body, /revoke all on function public\.live_request\(uuid, text, text\) from public, anon, authenticated;/);
  assert.doesNotMatch(sql, /security definer|disable row level/);
});

test('처음에는 닫혀 있고 제한은 90초, 20번, 80번이다', () => {
  assert.match(sql, /open_to_everyone boolean not null default false/);
  assert.match(sql, /wait_seconds integer not null default 90/);
  assert.match(sql, /per_person_day integer not null default 20/);
  assert.match(sql, /everyone_day integer not null default 80/);
  assert.doesNotMatch(sql, /insert into public\.live_allowed/);
});
