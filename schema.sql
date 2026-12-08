-- TripSplit schema for Supabase. Run once in SQL editor. Money = integer paise.
-- Dashboard: Authentication > Providers > enable "Anonymous sign-ins".
create extension if not exists pgcrypto;
create table trips(
  id uuid primary key default gen_random_uuid(), name text not null, origin text, destination text,
  start_date date not null, end_date date not null check (end_date >= start_date),
  currency text not null default 'INR',
  join_code text unique not null default upper(substr(md5(random()::text||clock_timestamp()::text),1,6)),
  status text not null default 'open' check (status in ('open','closed')),
  created_by uuid, created_at timestamptz default now(), closed_at timestamptz);
create table members(
  id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  user_id uuid, name text not null, role text not null default 'member' check (role in ('admin','member')),
  joined_day date not null, joined_at timestamptz default now(), left_day date, unique(trip_id,user_id));
create table stops(
  id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  position int not null default 0, name text not null, arrive_at timestamptz, depart_at timestamptz,
  stay_hours numeric, notes text,
  mode_to_next text check (mode_to_next in ('car','bus','train','flight','bike','walk')));
create table expenses(
  id uuid primary key default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  title text not null, amount bigint not null check (amount > 0),
  category text not null check (category in ('stay','food','transport','activities','shopping','other')),
  expense_day date not null, paid_by uuid not null references members,
  split_type text not null check (split_type in ('equal','exact')), is_fixed boolean not null default false,
  created_by uuid, created_at timestamptz default now());
create table expense_shares(
  expense_id uuid references expenses on delete cascade, member_id uuid references members,
  amount bigint not null check (amount >= 0), primary key (expense_id, member_id));

create function is_member(t uuid) returns boolean language sql security definer stable set search_path=public
as $$ select exists(select 1 from members where trip_id=t and user_id=auth.uid()) $$;
create function is_admin(t uuid) returns boolean language sql security definer stable set search_path=public
as $$ select exists(select 1 from members where trip_id=t and user_id=auth.uid() and role='admin') $$;

alter table trips enable row level security; alter table members enable row level security;
alter table stops enable row level security; alter table expenses enable row level security;
alter table expense_shares enable row level security;
create policy s_trips on trips for select using (is_member(id));
create policy s_members on members for select using (is_member(trip_id));
create policy s_exp on expenses for select using (is_member(trip_id));
create policy s_shares on expense_shares for select using
  (exists(select 1 from expenses e where e.id=expense_id and is_member(e.trip_id)));
create policy all_stops on stops for all using (is_member(trip_id)) with check (is_member(trip_id));

create function block_closed() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if (select status from trips where id=coalesce(new.trip_id,old.trip_id))='closed' then
    raise exception 'This trip is closed'; end if;
  return coalesce(new,old); end $$;
create trigger stops_closed before insert or update or delete on stops for each row execute function block_closed();

create function ist_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create function create_trip(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare tid uuid; sd date:=(p->>'start_date')::date;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if coalesce(trim(p->>'name'),'')='' or coalesce(trim(p->>'my_name'),'')='' then raise exception 'Name required'; end if;
  insert into trips(name,origin,destination,start_date,end_date,currency,created_by)
    values(trim(p->>'name'),trim(p->>'origin'),trim(p->>'destination'),sd,(p->>'end_date')::date,
           coalesce(p->>'currency','INR'),auth.uid()) returning id into tid;
  insert into members(trip_id,user_id,name,role,joined_day) values(tid,auth.uid(),trim(p->>'my_name'),'admin',least(sd,ist_today()));
  insert into stops(trip_id,position,name) values (tid,1,coalesce(nullif(trim(p->>'origin'),''),'Start')),
                                                (tid,2,coalesce(nullif(trim(p->>'destination'),''),'End'));
  return tid; end $$;

create function join_trip(p_code text, p_name text) returns uuid language plpgsql security definer set search_path=public as $$
declare t trips;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into t from trips where join_code=upper(trim(p_code));
  if not found then raise exception 'Invalid join code'; end if;
  if exists(select 1 from members where trip_id=t.id and user_id=auth.uid()) then return t.id; end if;
  if t.status='closed' then raise exception 'This trip is closed'; end if;
  if coalesce(trim(p_name),'')='' then raise exception 'Name required'; end if;
  insert into members(trip_id,user_id,name,role,joined_day) values(t.id,auth.uid(),trim(p_name),'member',ist_today());
  return t.id; end $$;

create function add_member(p_trip uuid, p_name text, p_day date) returns uuid language plpgsql security definer set search_path=public as $$
declare mid uuid;
begin
  if not is_admin(p_trip) then raise exception 'Admins only'; end if;
  if (select status from trips where id=p_trip)='closed' then raise exception 'This trip is closed'; end if;
  insert into members(trip_id,name,joined_day) values(p_trip,trim(p_name),p_day) returning id into mid;
  return mid; end $$;

create function update_member(p_member uuid, p_left date, p_role text) returns void language plpgsql security definer set search_path=public as $$
declare t uuid;
begin
  select trip_id into t from members where id=p_member;
  if t is null or not is_admin(t) then raise exception 'Admins only'; end if;
  if (select status from trips where id=t)='closed' then raise exception 'This trip is closed'; end if;
  if p_role='member' and (select count(*) from members where trip_id=t and role='admin' and id<>p_member)=0 then
    raise exception 'Trip needs at least one admin'; end if;
  update members set left_day=p_left, role=p_role where id=p_member; end $$;

create function add_expense(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare t uuid:=(p->>'trip_id')::uuid; eid uuid:=coalesce((p->>'id')::uuid,gen_random_uuid());
        d date:=(p->>'day')::date; amt bigint:=(p->>'amount')::bigint; s jsonb; tot bigint:=0;
begin
  if not is_member(t) then raise exception 'Not a member of this trip'; end if;
  if (select status from trips where id=t)='closed' then raise exception 'This trip is closed'; end if;
  if amt is null or amt<=0 then raise exception 'Amount must be positive'; end if;
  if jsonb_array_length(coalesce(p->'shares','[]'))=0 then raise exception 'Select at least one person'; end if;
  if not exists(select 1 from members where id=(p->>'paid_by')::uuid and trip_id=t) then raise exception 'Invalid payer'; end if;
  insert into expenses(id,trip_id,title,amount,category,expense_day,paid_by,split_type,is_fixed,created_by)
    values(eid,t,trim(p->>'title'),amt,p->>'category',d,(p->>'paid_by')::uuid,p->>'split_type',
           coalesce((p->>'is_fixed')::boolean,false),auth.uid());
  for s in select * from jsonb_array_elements(p->'shares') loop
    if not exists(select 1 from members where id=(s->>'member_id')::uuid and trip_id=t) then raise exception 'Invalid member'; end if;
    if not is_admin(t) and exists(select 1 from members where id=(s->>'member_id')::uuid
       and (joined_day>d or (left_day is not null and left_day<d))) then
      raise exception 'Only an admin can charge someone outside their dates on the trip'; end if;
    insert into expense_shares values(eid,(s->>'member_id')::uuid,(s->>'amount')::bigint);
    tot:=tot+(s->>'amount')::bigint;
  end loop;
  if tot<>amt then raise exception 'Shares (%) do not add up to the amount (%)',tot,amt; end if;
  return eid; end $$;

create function delete_expense(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare t uuid;
begin
  select trip_id into t from expenses where id=p_id;
  if t is null or not is_admin(t) then raise exception 'Admins only'; end if;
  if (select status from trips where id=t)='closed' then raise exception 'This trip is closed'; end if;
  delete from expenses where id=p_id; end $$;

create function reorder_stops(p_trip uuid, p_ids uuid[]) returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_member(p_trip) then raise exception 'Not a member'; end if;
  if (select status from trips where id=p_trip)='closed' then raise exception 'This trip is closed'; end if;
  update stops s set position=o.i from unnest(p_ids) with ordinality as o(id,i) where s.id=o.id and s.trip_id=p_trip; end $$;

create function close_trip(p_trip uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_admin(p_trip) then raise exception 'Admins only'; end if;
  update trips set status='closed', closed_at=now() where id=p_trip; end $$;

alter publication supabase_realtime add table trips, members, stops, expenses, expense_shares;
