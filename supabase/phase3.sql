create table if not exists profiles (id uuid primary key references auth.users on delete cascade);
alter table profiles
 add column if not exists is_admin boolean not null default false,
 add column if not exists is_free_trial_eligible boolean not null default true,
 add column if not exists has_used_free_gw boolean not null default false,
 add column if not exists trial_gw int,
 add column if not exists trial_gw_history jsonb not null default '[]',
 add column if not exists paid_gws_remaining int not null default 0,
 add column if not exists subscription_status text not null default 'none'
   check (subscription_status in ('none','trialing','active','canceled','season_ended')),
 add column if not exists season_id text not null default '2026-27';
alter table profiles enable row level security;

-- Users must never be able to edit their own access fields, whatever other policies exist.
create or replace function guard_profile() returns trigger language plpgsql as $$
begin
  if current_user in ('anon','authenticated') then
    raise exception 'profiles is read-only for clients';
  end if;
  return new;
end $$;
drop trigger if exists guard_profile on profiles;
create trigger guard_profile before insert or update on profiles for each row execute function guard_profile();

create table if not exists free_trial_registry (
 email text primary key check (email = lower(email)), is_blocked boolean not null default false,
 last_trial_gw int, last_singles_profit numeric, updated_at timestamptz default now());
alter table free_trial_registry enable row level security;

create table if not exists app_season_config (season_id text primary key, current_gw int,
 max_gw int not null default 38, is_season_ended boolean not null default false);
alter table app_season_config enable row level security;
drop policy if exists read_season on app_season_config;
create policy read_season on app_season_config for select using (true);
insert into app_season_config (season_id) values ('2026-27') on conflict do nothing;

create table if not exists settled_gws (season_id text, gw int, singles_profit numeric,
 settled_at timestamptz default now(), primary key (season_id, gw));
alter table settled_gws enable row level security;

create or replace function claim_trial(uid uuid, gw int) returns text
language plpgsql security definer set search_path=public as $$
declare mail text; p profiles;
begin
  select lower(trim(email)) into mail from auth.users where id=uid and email_confirmed_at is not null;
  if mail is null then return 'unconfirmed'; end if;
  if gw > 38 or (select is_season_ended from app_season_config where season_id='2026-27') then return 'season_ended'; end if;
  insert into profiles(id) values (uid) on conflict do nothing;
  insert into free_trial_registry(email) values (mail) on conflict do nothing;
  perform 1 from free_trial_registry where email=mail and is_blocked for update;
  if found then return 'blocked'; end if;
  select * into p from profiles where id=uid for update;
  if not p.is_free_trial_eligible then return 'blocked'; end if;
  if p.paid_gws_remaining > 0 then return 'already_paid'; end if;
  update profiles set trial_gw=gw, has_used_free_gw=true, subscription_status='trialing' where id=uid;
  update free_trial_registry set last_trial_gw=gw, updated_at=now() where email=mail;
  return 'ok';
end $$;

create or replace function settle_gw(g int, profit numeric) returns text
language plpgsql security definer set search_path=public as $$
begin
  insert into settled_gws values ('2026-27', g, profit) on conflict do nothing;
  if not found then return 'already_settled'; end if;
  update free_trial_registry r set last_singles_profit=profit, is_blocked = r.is_blocked or profit>=0, updated_at=now()
    from auth.users u join profiles p on p.id=u.id
    where r.email=lower(u.email) and p.trial_gw=g and p.subscription_status='trialing';
  -- a paid gameweek is used up when it is settled (the free trial gameweek is not charged)
  update profiles set paid_gws_remaining=paid_gws_remaining-1
    where paid_gws_remaining>0 and trial_gw is distinct from g;
  update profiles set
    trial_gw_history = trial_gw_history || jsonb_build_object('gw',g,'singles_profit',profit,'settled_at',now()),
    is_free_trial_eligible = profit<0,
    subscription_status = case when profit>=0 then 'canceled' else 'none' end
    where trial_gw=g and subscription_status='trialing';
  update app_season_config set current_gw=g+1, is_season_ended = is_season_ended or g>=38 where season_id='2026-27';
  if g>=38 then
    update profiles set subscription_status='season_ended' where subscription_status in ('active','trialing','none');
  end if;
  return 'ok';
end $$;

-- Phase 4: call only after verifying Paddle's signature, once per Paddle event id.
create or replace function paid_cycle(uid uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  if (select is_season_ended from app_season_config where season_id='2026-27') then return; end if;
  update profiles set paid_gws_remaining=paid_gws_remaining+4, subscription_status='active', is_free_trial_eligible=false where id=uid;
  insert into free_trial_registry(email,is_blocked) select lower(email), true from auth.users where id=uid
    on conflict (email) do update set is_blocked=true, updated_at=now();
end $$;

revoke execute on function claim_trial(uuid,int), settle_gw(int,numeric), paid_cycle(uuid) from public, anon, authenticated;
grant execute on function claim_trial(uuid,int), settle_gw(int,numeric), paid_cycle(uuid) to service_role;

create or replace view admin_account_overview as
 select u.id, lower(u.email) email, p.subscription_status, p.paid_gws_remaining, p.trial_gw, p.trial_gw_history,
   r.last_singles_profit, coalesce(r.is_blocked,false) is_blocked, p.is_free_trial_eligible, p.is_admin
 from auth.users u left join profiles p on p.id=u.id left join free_trial_registry r on r.email=lower(u.email);
revoke all on admin_account_overview from public, anon, authenticated;
grant select on admin_account_overview to service_role;
