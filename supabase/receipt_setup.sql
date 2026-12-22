-- 브랜드 매출계산 · 서버에서 영수증 읽기
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여 넣고 Run. 여러 번 실행해도 됩니다.

-- 1) 서버 읽기를 써도 되는 계정 (관리자의 Claude 사용량을 쓰므로 허락한 사람만)
create table if not exists public.receipt_readers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  memo text,
  daily_limit int not null default 4
);
alter table public.receipt_readers enable row level security;
-- 정책 없음 = 브라우저에서는 읽기·쓰기 불가. 서버 함수만 사용.

-- 2) 읽기 작업
create table if not exists public.receipt_jobs (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  status text not null default 'queued' check (status in ('queued','reading','done','failed')),
  photo_count int not null,
  photos jsonb not null,
  token_hash text,
  session_url text,
  result jsonb,
  error text,
  finished_at timestamptz,
  applied_at timestamptz
);
-- 무엇을 읽는 작업인지: brand=매출조회 영수증, t1=T1 심야 점검표
alter table public.receipt_jobs add column if not exists kind text not null default 'brand' check (kind in ('brand','t1'));
create index if not exists receipt_jobs_user_created on public.receipt_jobs (user_id, created_at desc);
alter table public.receipt_jobs enable row level security;
drop policy if exists "receipt jobs: read own" on public.receipt_jobs;
create policy "receipt jobs: read own" on public.receipt_jobs for select to authenticated using (auth.uid() = user_id);
drop policy if exists "receipt jobs: mark applied" on public.receipt_jobs;
create policy "receipt jobs: mark applied" on public.receipt_jobs for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
-- 표 권한: 서버 함수(service_role)는 모두, 브라우저(로그인 사용자)는 자기 작업 보기와 '정리판에 넣음' 시각만
grant usage on schema public to service_role;
grant select, insert, update, delete on public.receipt_readers, public.receipt_jobs to service_role;
revoke all on public.receipt_readers from anon, authenticated;
revoke all on public.receipt_jobs from anon, authenticated;
grant select on public.receipt_jobs to authenticated;
grant update (applied_at) on public.receipt_jobs to authenticated;

-- 3) 사진 저장소 (비공개, JPG만, 장당 5MB까지). 읽기가 끝나면 서버 함수가 지움
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
drop policy if exists "receipts: upload own folder" on storage.objects;
create policy "receipts: upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);

-- 4) 서버 읽기를 허락할 계정 추가 예시 (근무짜에 한 번 로그인한 뒤, Authentication > Users 에서 User UID 복사)
-- insert into public.receipt_readers (user_id, memo, daily_limit) values ('여기에-User-UID', '본인', 6);
