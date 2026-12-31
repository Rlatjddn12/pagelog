-- 가족 책장 공유. 로그인 대신 가족 코드를 아는 기기만 함수로 드나든다.
-- 표에는 정책이 하나도 없어 공개 키로 직접 읽거나 쓸 수 없다.
create table public.families (
  id uuid primary key default gen_random_uuid(),
  code_hash bytea not null unique,
  version bigint not null default 1,
  db text not null check (length(db) <= 6000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.covers (
  family_id uuid not null references public.families(id) on delete cascade,
  key text not null check (length(key) <= 200),
  type text not null check (type ~ '^image/(jpeg|png|webp|gif)$'),
  data text not null check (length(data) <= 1500000),
  primary key (family_id, key)
);
alter table public.families enable row level security;
alter table public.covers enable row level security;
revoke all on public.families, public.covers from anon, authenticated;

create function public.family_create(p_code text, p_db text) returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  if p_code !~ '^[A-HJ-NP-Z2-9]{16}$' then raise exception 'bad code'; end if;
  -- 우리 가족용 무료 서버라, 모르는 사람이 마구 만들어 채우는 것을 막는다.
  if (select count(*) from public.families) >= 30 then raise exception 'full'; end if;
  insert into public.families (code_hash, db) values (sha256(convert_to(p_code, 'UTF8')), p_db);
  return 1;
end $$;

-- 내가 가진 버전이 최신이면 db는 null로 돌려준다. 코드가 틀리면 빈 결과.
create function public.family_pull(p_code text, p_known bigint)
returns table (version bigint, db text)
language sql stable security definer set search_path = '' as $$
  select f.version, case when f.version = p_known then null else f.db end
  from public.families f where f.code_hash = sha256(convert_to(p_code, 'UTF8'));
$$;

-- 그사이 다른 기기가 먼저 저장했으면 바꾸지 않고 null을 돌려준다.
create function public.family_push(p_code text, p_expected bigint, p_db text) returns bigint
language sql security definer set search_path = '' as $$
  update public.families f set db = p_db, version = f.version + 1, updated_at = now()
  where f.code_hash = sha256(convert_to(p_code, 'UTF8')) and f.version = p_expected
  returning f.version;
$$;

create function public.family_put_cover(p_code text, p_key text, p_type text, p_data text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare fid uuid;
begin
  select id into fid from public.families where code_hash = sha256(convert_to(p_code, 'UTF8'));
  if fid is null then return false; end if;
  if (select count(*) from public.covers where family_id = fid) >= 2000 then return false; end if;
  insert into public.covers (family_id, key, type, data) values (fid, p_key, p_type, p_data)
  on conflict (family_id, key) do nothing;
  return true;
end $$;

create function public.family_get_cover(p_code text, p_key text)
returns table (type text, data text)
language sql stable security definer set search_path = '' as $$
  select c.type, c.data from public.covers c join public.families f on f.id = c.family_id
  where f.code_hash = sha256(convert_to(p_code, 'UTF8')) and c.key = p_key;
$$;

revoke execute on function public.family_create(text, text), public.family_pull(text, bigint),
  public.family_push(text, bigint, text), public.family_put_cover(text, text, text, text),
  public.family_get_cover(text, text) from public, authenticated;
grant execute on function public.family_create(text, text), public.family_pull(text, bigint),
  public.family_push(text, bigint, text), public.family_put_cover(text, text, text, text),
  public.family_get_cover(text, text) to anon;
