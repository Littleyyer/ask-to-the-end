begin;
create table public.ask_players(
  owner_id uuid primary key, key_hash text not null,
  nickname text not null check(char_length(nickname) between 2 and 12), created_at timestamptz not null default now());
create table public.ask_scores(
  owner_id uuid not null references public.ask_players on delete cascade,
  tier text not null check(tier in('norm','hard','hell')),
  t int not null check(t between 0 and 86400), k int not null check(k between 0 and 1000000),
  hero text not null default 'bee' check(char_length(hero)<=12), won boolean not null default false,
  at timestamptz not null default now(), primary key(owner_id,tier));
create index ask_scores_rank on public.ask_scores(tier,t desc,k desc);
create table public.ask_messages(
  id uuid primary key, owner_id uuid not null references public.ask_players on delete cascade,
  body text not null check(char_length(body) between 1 and 100), created_at timestamptz not null default now());
create table public.ask_progress(
  owner_id uuid primary key references public.ask_players on delete cascade,
  data jsonb not null check(jsonb_typeof(data)='object' and octet_length(data::text)<6000), updated_at timestamptz not null default now());
create index ask_messages_new on public.ask_messages(created_at desc);
create index ask_messages_owner on public.ask_messages(owner_id,created_at desc);
alter table public.ask_players enable row level security;
alter table public.ask_scores enable row level security;
alter table public.ask_progress enable row level security;
alter table public.ask_messages enable row level security;
create policy "read players" on public.ask_players for select to anon,authenticated using(true);
create policy "read scores" on public.ask_scores for select to anon,authenticated using(true);
create policy "read messages" on public.ask_messages for select to anon,authenticated using(true);
revoke all on public.ask_players,public.ask_scores,public.ask_messages,public.ask_progress from anon,authenticated;
grant select(owner_id,nickname) on public.ask_players to anon,authenticated;
grant select on public.ask_scores,public.ask_messages to anon,authenticated;
create schema if not exists private;
create function private.ask_check_key(p_owner uuid,p_key text) returns void language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.ask_players where owner_id=p_owner and key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex')) then raise exception 'not_owner'; end if;
end $$;
create function public.ask_save_player(p_owner uuid,p_key text,p_nickname text) returns void language plpgsql security definer set search_path='' as $$
begin
  if char_length(coalesce(p_key,''))<20 then raise exception 'bad_key'; end if;
  insert into public.ask_players(owner_id,key_hash,nickname) values(p_owner,encode(sha256(convert_to(p_key,'UTF8')),'hex'),btrim(p_nickname)) on conflict(owner_id) do nothing;
  perform private.ask_check_key(p_owner,p_key);
  update public.ask_players set nickname=btrim(p_nickname) where owner_id=p_owner and nickname<>btrim(p_nickname);
end $$;
create function public.ask_submit_score(p_owner uuid,p_key text,p_tier text,p_t int,p_k int,p_hero text,p_won boolean) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.ask_check_key(p_owner,p_key);
  insert into public.ask_scores as s(owner_id,tier,t,k,hero,won) values(p_owner,p_tier,p_t,p_k,p_hero,p_won)
  on conflict(owner_id,tier) do update set t=excluded.t,k=excluded.k,hero=excluded.hero,won=excluded.won,at=now() where (excluded.t,excluded.k)>(s.t,s.k);
end $$;
create function public.ask_add_message(p_owner uuid,p_key text,p_id uuid,p_body text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.ask_check_key(p_owner,p_key);
  perform 1 from public.ask_players where owner_id=p_owner for update;
  if exists(select 1 from public.ask_messages where owner_id=p_owner and created_at>now()-interval '12 seconds') then raise exception 'cooldown'; end if;
  insert into public.ask_messages(id,owner_id,body) values(p_id,p_owner,btrim(p_body));
end $$;
create function public.ask_delete_message(p_owner uuid,p_key text,p_id uuid) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.ask_check_key(p_owner,p_key);
  delete from public.ask_messages where id=p_id and owner_id=p_owner;
end $$;
create function public.ask_load_progress(p_owner uuid,p_key text) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.ask_players where owner_id=p_owner) then return null; end if;
  perform private.ask_check_key(p_owner,p_key);
  return (select data from public.ask_progress where owner_id=p_owner);
end $$;
create function public.ask_save_progress(p_owner uuid,p_key text,p_data jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.ask_check_key(p_owner,p_key);
  insert into public.ask_progress(owner_id,data) values(p_owner,p_data) on conflict(owner_id) do update set data=excluded.data,updated_at=now();
end $$;
revoke all on function public.ask_save_player,public.ask_submit_score,public.ask_add_message,public.ask_delete_message,public.ask_load_progress,public.ask_save_progress,private.ask_check_key from public,anon,authenticated;
grant execute on function public.ask_save_player,public.ask_submit_score,public.ask_add_message,public.ask_delete_message,public.ask_load_progress,public.ask_save_progress to anon,authenticated;
commit;
