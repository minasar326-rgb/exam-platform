-- ============================================================
-- Online exam platform schema (Supabase / Postgres)
-- ============================================================
create extension if not exists pgcrypto;

-- ---------- tables ----------
create table if not exists public.admins (
  user_id uuid primary key,
  email text,
  created_at timestamptz not null default now()
);

create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  token text not null unique,
  duration_minutes int not null default 60 check (duration_minutes between 1 and 600),
  is_open boolean not null default true,
  show_score boolean not null default true,
  shuffle_questions boolean not null default false,
  shuffle_options boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.exams add column if not exists shuffle_questions boolean not null default false;
alter table public.exams add column if not exists shuffle_options boolean not null default false;

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  position int not null default 0,
  type text not null check (type in ('mcq','tf','fill','essay')),
  prompt text not null default '',
  image_url text,
  pdf_url text,
  options jsonb,
  correct jsonb,
  points numeric not null default 1 check (points >= 0),
  created_at timestamptz not null default now()
);
create index if not exists questions_exam_idx on public.questions(exam_id, position);

create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  device_hash text not null,
  student_name text not null default 'طالب',
  status text not null default 'in_progress' check (status in ('in_progress','submitted','auto_submitted','locked')),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  submitted_at timestamptz,
  last_seen timestamptz not null default now(),
  answers jsonb not null default '{}'::jsonb,
  grading jsonb not null default '{}'::jsonb,
  score numeric,
  max_score numeric,
  needs_manual boolean not null default false,
  violation text,
  user_agent text,
  unique (exam_id, device_hash)
);
create index if not exists attempts_exam_idx on public.attempts(exam_id, started_at desc);

create table if not exists public.attempt_events (
  id bigserial primary key,
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  kind text not null,
  at timestamptz not null default now()
);

-- ---------- helpers ----------
create or replace function public._norm(t text) returns text
language sql immutable as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(t,'')),
      'أإآٱىةًٌٍَُِّْـ', 'اااايه'),
    '\s+', ' ', 'g'));
$$;

create or replace function public._is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid());
$$;

-- grade an attempt (internal; computes score + grading map)
create or replace function public._grade(p_attempt uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a public.attempts;
  q public.questions;
  ans jsonb;
  g jsonb := '{}'::jsonb;
  total numeric := 0;
  mx numeric := 0;
  manual boolean := false;
  ok boolean;
begin
  select * into a from public.attempts where id = p_attempt;
  if not found then return; end if;
  for q in select * from public.questions where exam_id = a.exam_id loop
    mx := mx + q.points;
    ans := a.answers -> q.id::text;
    if q.type = 'essay' then
      manual := true;
      g := g || jsonb_build_object(q.id::text,
             coalesce(a.grading -> q.id::text,
                      jsonb_build_object('auto', false, 'points', null)));
    else
      ok := false;
      if ans is not null and ans <> 'null'::jsonb then
        if q.type = 'mcq' then
          ok := (ans #>> '{}') is not null and q.correct is not null
                and (ans #>> '{}') = (q.correct #>> '{}');
        elsif q.type = 'tf' then
          ok := q.correct is not null
                and (ans #>> '{}') in ('true','false')
                and (ans #>> '{}')::boolean = (q.correct #>> '{}')::boolean;
        elsif q.type = 'fill' then
          ok := q.correct is not null and jsonb_typeof(q.correct) = 'array'
                and exists (
                  select 1 from jsonb_array_elements_text(q.correct) c
                  where public._norm(c) <> '' and public._norm(c) = public._norm(ans #>> '{}')
                );
        end if;
      end if;
      if ok then total := total + q.points; end if;
      g := g || jsonb_build_object(q.id::text,
             jsonb_build_object('auto', true, 'correct', ok,
                                'points', case when ok then q.points else 0 end));
    end if;
  end loop;
  update public.attempts
     set grading = g,
         score = total,
         max_score = mx,
         needs_manual = manual
   where id = a.id;
end $$;

create or replace function public._finalize(p_attempt uuid, p_status text, p_violation text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.attempts
     set status = p_status,
         submitted_at = coalesce(submitted_at, now()),
         violation = coalesce(p_violation, violation)
   where id = p_attempt and status = 'in_progress';
  perform public._grade(p_attempt);
  update public.attempts set submitted_at = coalesce(submitted_at, now()) where id = p_attempt;
end $$;

-- ---------- student API (anon) ----------
create or replace function public.exam_info(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.exams;
begin
  select * into e from public.exams where token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true,
    'title', e.title, 'description', e.description,
    'duration_minutes', e.duration_minutes, 'is_open', e.is_open,
    'question_count', (select count(*) from public.questions q where q.exam_id = e.id));
end $$;

create or replace function public.start_attempt(p_token text, p_device text, p_name text default null, p_ua text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e public.exams;
  a public.attempts;
  qs jsonb;
begin
  if p_device is null or length(p_device) < 16 then
    return jsonb_build_object('ok', false, 'error', 'bad_device');
  end if;
  select * into e from public.exams where token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  select * into a from public.attempts where exam_id = e.id and device_hash = p_device;
  if found then
    if a.status = 'in_progress' and now() > a.expires_at then
      perform public._finalize(a.id, 'auto_submitted', 'expired');
      select * into a from public.attempts where id = a.id;
    end if;
    return jsonb_build_object('ok', false, 'error', 'already_taken',
      'attempt', jsonb_build_object(
        'status', a.status,
        'submitted_at', a.submitted_at,
        'score', case when e.show_score then a.score else null end,
        'max_score', case when e.show_score then a.max_score else null end,
        'violation', a.violation,
        'needs_manual', a.needs_manual));
  end if;

  if not e.is_open then return jsonb_build_object('ok', false, 'error', 'closed'); end if;

  insert into public.attempts (exam_id, device_hash, student_name, expires_at, user_agent)
  values (e.id, p_device, coalesce(nullif(btrim(coalesce(p_name,'')), ''), 'طالب'),
          now() + make_interval(mins => e.duration_minutes) + interval '25 seconds', p_ua)
  returning * into a;

  select jsonb_agg(jsonb_build_object(
           'id', q.id, 'type', q.type, 'prompt', q.prompt,
           'image_url', q.image_url, 'pdf_url', q.pdf_url,
           'options', case when e.shuffle_options and q.options is not null and jsonb_typeof(q.options) = 'array'
                           then (select jsonb_agg(o order by random()) from jsonb_array_elements(q.options) o)
                           else q.options end,
           'points', q.points, 'position', q.position)
         order by case when e.shuffle_questions then random() else 0 end, q.position, q.created_at)
    into qs
    from public.questions q where q.exam_id = e.id;

  return jsonb_build_object('ok', true,
    'attempt_id', a.id, 'expires_at', a.expires_at, 'server_now', now(),
    'exam', jsonb_build_object('title', e.title, 'description', e.description,
                               'duration_minutes', e.duration_minutes),
    'questions', coalesce(qs, '[]'::jsonb));
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'already_taken');
end $$;

create or replace function public.save_answer(p_attempt uuid, p_device text, p_question uuid, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.attempts;
begin
  select * into a from public.attempts where id = p_attempt and device_hash = p_device;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if a.status <> 'in_progress' then return jsonb_build_object('ok', false, 'error', 'closed', 'status', a.status); end if;
  if now() > a.expires_at then
    perform public._finalize(a.id, 'auto_submitted', 'expired');
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  update public.attempts
     set answers = jsonb_set(answers, array[p_question::text], coalesce(p_value, 'null'::jsonb), true),
         last_seen = now()
   where id = a.id;
  return jsonb_build_object('ok', true,
    'remaining', greatest(0, extract(epoch from (a.expires_at - now()))::int));
end $$;

create or replace function public.submit_attempt(p_attempt uuid, p_device text, p_reason text default 'manual')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.attempts; e public.exams;
begin
  select * into a from public.attempts where id = p_attempt and device_hash = p_device;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into e from public.exams where id = a.exam_id;
  if a.status <> 'in_progress' then
    return jsonb_build_object('ok', true, 'status', a.status, 'score',
      case when e.show_score then a.score else null end);
  end if;
  perform public._finalize(a.id, case when p_reason = 'manual' then 'submitted' else 'auto_submitted' end,
                           case when p_reason = 'timeout' then 'timeout' else null end);
  select * into a from public.attempts where id = a.id;
  return jsonb_build_object('ok', true, 'status', a.status,
    'score', case when e.show_score then a.score else null end,
    'max_score', case when e.show_score then a.max_score else null end,
    'needs_manual', a.needs_manual);
end $$;

create or replace function public.report_violation(p_attempt uuid, p_device text, p_kind text default 'left_page')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.attempts;
begin
  select * into a from public.attempts where id = p_attempt and device_hash = p_device;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into public.attempt_events (attempt_id, kind) values (a.id, left(p_kind, 40));
  if a.status = 'in_progress' then
    perform public._finalize(a.id, 'locked', left(p_kind, 40));
  end if;
  return jsonb_build_object('ok', true, 'status', 'locked');
end $$;

create or replace function public.heartbeat(p_attempt uuid, p_device text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.attempts;
begin
  select * into a from public.attempts where id = p_attempt and device_hash = p_device;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if a.status = 'in_progress' and now() > a.expires_at then
    perform public._finalize(a.id, 'auto_submitted', 'expired');
    return jsonb_build_object('ok', true, 'status', 'auto_submitted');
  end if;
  update public.attempts set last_seen = now() where id = a.id and status = 'in_progress';
  return jsonb_build_object('ok', true, 'status', a.status,
    'remaining', greatest(0, extract(epoch from (a.expires_at - now()))::int));
end $$;

-- ---------- teacher API ----------
create or replace function public.grade_essay(p_attempt uuid, p_question uuid, p_points numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.attempts; q public.questions; g jsonb; total numeric := 0; mx numeric := 0; manual boolean := false;
begin
  if not public._is_admin() then raise exception 'not allowed'; end if;
  select * into a from public.attempts where id = p_attempt;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into q from public.questions where id = p_question and exam_id = a.exam_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'bad_question'); end if;
  g := a.grading || jsonb_build_object(q.id::text,
        jsonb_build_object('auto', false, 'points', greatest(0, least(p_points, q.points)), 'graded', true));
  for q in select * from public.questions where exam_id = a.exam_id loop
    mx := mx + q.points;
    if q.type = 'essay' then
      if (g -> q.id::text ->> 'points') is null then manual := true; end if;
      total := total + coalesce((g -> q.id::text ->> 'points')::numeric, 0);
    else
      total := total + coalesce((g -> q.id::text ->> 'points')::numeric, 0);
    end if;
  end loop;
  update public.attempts set grading = g, score = total, max_score = mx, needs_manual = manual where id = a.id;
  return jsonb_build_object('ok', true, 'score', total, 'max_score', mx, 'needs_manual', manual);
end $$;

-- ---------- RLS ----------
alter table public.admins enable row level security;
alter table public.exams enable row level security;
alter table public.questions enable row level security;
alter table public.attempts enable row level security;
alter table public.attempt_events enable row level security;

drop policy if exists admin_exams on public.exams;
create policy admin_exams on public.exams for all to authenticated
  using (public._is_admin()) with check (public._is_admin());

drop policy if exists admin_questions on public.questions;
create policy admin_questions on public.questions for all to authenticated
  using (public._is_admin()) with check (public._is_admin());

drop policy if exists admin_attempts_read on public.attempts;
create policy admin_attempts_read on public.attempts for select to authenticated
  using (public._is_admin());

drop policy if exists admin_attempts_update on public.attempts;
create policy admin_attempts_update on public.attempts for update to authenticated
  using (public._is_admin()) with check (public._is_admin());

drop policy if exists admin_events on public.attempt_events;
create policy admin_events on public.attempt_events for select to authenticated
  using (public._is_admin());

drop policy if exists admin_admins on public.admins;
create policy admin_admins on public.admins for select to authenticated
  using (public._is_admin());

-- ---------- grants ----------
revoke all on function public.exam_info(text) from public;
revoke all on function public.start_attempt(text,text,text,text) from public;
revoke all on function public.save_answer(uuid,text,uuid,jsonb) from public;
revoke all on function public.submit_attempt(uuid,text,text) from public;
revoke all on function public.report_violation(uuid,text,text) from public;
revoke all on function public.heartbeat(uuid,text) from public;
revoke all on function public.grade_essay(uuid,uuid,numeric) from public;
revoke all on function public._grade(uuid) from public;
revoke all on function public._finalize(uuid,text,text) from public;

grant execute on function public.exam_info(text) to anon, authenticated;
grant execute on function public.start_attempt(text,text,text,text) to anon, authenticated;
grant execute on function public.save_answer(uuid,text,uuid,jsonb) to anon, authenticated;
grant execute on function public.submit_attempt(uuid,text,text) to anon, authenticated;
grant execute on function public.report_violation(uuid,text,text) to anon, authenticated;
grant execute on function public.heartbeat(uuid,text) to anon, authenticated;
grant execute on function public.grade_essay(uuid,uuid,numeric) to authenticated;
grant execute on function public._is_admin() to anon, authenticated;

-- ---------- storage bucket ----------
insert into storage.buckets (id, name, public)
values ('exam-assets', 'exam-assets', true)
on conflict (id) do nothing;

drop policy if exists exam_assets_read on storage.objects;
create policy exam_assets_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'exam-assets');

drop policy if exists exam_assets_write on storage.objects;
create policy exam_assets_write on storage.objects for insert to authenticated
  with check (bucket_id = 'exam-assets' and public._is_admin());

drop policy if exists exam_assets_delete on storage.objects;
create policy exam_assets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'exam-assets' and public._is_admin());

drop policy if exists admin_attempts_delete on public.attempts;
create policy admin_attempts_delete on public.attempts for delete to authenticated
  using (public._is_admin());
