
\c ts
create function as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.uid',u,false); end $$;
create function expect_fail(label text, q text) returns void language plpgsql as $$
begin begin execute q; raise exception 'SHOULD HAVE FAILED: %', label; exception when raise_exception then
  if sqlerrm like 'SHOULD HAVE FAILED%' then raise; end if; raise notice 'ok  (blocked) %: %', label, sqlerrm;
  when others then raise notice 'ok  (blocked) %: %', label, sqlerrm; end; end $$;
create function check_(label text, cond boolean) returns void language plpgsql as $$
begin if not cond then raise exception 'FAILED: %', label; end if; raise notice 'ok  %', label; end $$;
create table ctx(k text primary key, v text); grant all on ctx to authenticated;
grant execute on all functions in schema public to authenticated;
create function mid(n text) returns uuid language sql stable security definer as $$ select id from members where name=n limit 1 $$;
grant execute on all functions in schema public to authenticated;
set role authenticated;
select as_user('00000000-0000-0000-0000-00000000000a');
insert into ctx select 'trip', create_trip('{"name":"T","origin":"Delhi","destination":"Udaipur","start_date":"2026-12-01","end_date":"2026-12-06","my_name":"Aman"}')::text;
insert into ctx select 'code', join_code from trips where id=(select v from ctx where k='trip')::uuid;
select check_('creator is admin + 2 default stops', (select count(*) from members where role='admin')=1 and (select count(*) from stops)=2);
select as_user('00000000-0000-0000-0000-00000000000b');
select check_('outsider cannot see trip', (select count(*) from trips)=0);
select expect_fail('outsider add_expense', format($q$select add_expense('{"trip_id":"%s","title":"x","amount":100,"split_type":"equal","category":"food","day":"2026-12-02","paid_by":"%s","shares":[{"member_id":"%s","amount":100}]}')$q$,(select v from ctx where k='trip'),gen_random_uuid(),gen_random_uuid()));
select expect_fail('outsider stop insert', format($q$insert into stops(trip_id,name) values('%s','hack')$q$,(select v from ctx where k='trip')));
select expect_fail('bad join code', $q$select join_trip('NOPE12','B')$q$);
select join_trip((select v from ctx where k='code'),'Riya');
select check_('B joined as member today(IST)', (select role='member' and joined_day=ist_today() from members where user_id='00000000-0000-0000-0000-00000000000b'));
select check_('join is idempotent', join_trip((select v from ctx where k='code'),'Riya2') = (select v::uuid from ctx where k='trip') and (select count(*) from members)=2);
select expect_fail('member add_member', format($q$select add_member('%s','Neha','2026-12-04')$q$,(select v from ctx where k='trip')));
select expect_fail('member close_trip', format($q$select close_trip('%s')$q$,(select v from ctx where k='trip')));
select expect_fail('member direct expense insert (no policy)', format($q$insert into expenses(trip_id,title,amount,category,expense_day,paid_by,split_type) select '%s','x',1,'food','2026-12-01',id,'equal' from members limit 1$q$,(select v from ctx where k='trip')));
select expect_fail('member demote/promote', format($q$select update_member(id,null,'admin') from members where user_id='00000000-0000-0000-0000-00000000000b'$q$));
-- admin flows
select as_user('00000000-0000-0000-0000-00000000000a');
insert into ctx select 'neha', add_member((select v from ctx where k='trip')::uuid,'Neha','2026-12-04')::text;
select check_('3 base + neha visible', (select count(*) from members)=3);
select add_expense(format('{"trip_id":"%s","title":"Hotel","amount":900000,"category":"stay","day":"2026-12-01","paid_by":"%s","split_type":"equal","is_fixed":true,"shares":[{"member_id":"%s","amount":300000},{"member_id":"%s","amount":300000}, {"member_id":"%s","amount":300000}]}',
  (select v from ctx where k='trip'),mid('Aman'),mid('Aman'),mid('Riya'),mid('Neha'))::jsonb) ;
select check_('admin can force-charge late joiner on earlier day', (select count(*) from expense_shares where member_id=mid('Neha'))=1);
select expect_fail('shares != amount', format($q$select add_expense('{"trip_id":"%s","title":"bad","amount":1000,"split_type":"equal","category":"food","day":"2026-12-05","paid_by":"%s","shares":[{"member_id":"%s","amount":999}]}')$q$,(select v from ctx where k='trip'),mid('Aman'),mid('Aman')));
select expect_fail('no shares', format($q$select add_expense('{"trip_id":"%s","title":"bad","amount":1000,"split_type":"equal","category":"food","day":"2026-12-05","paid_by":"%s","shares":[]}')$q$,(select v from ctx where k='trip'),mid('Aman')));
select expect_fail('zero amount', format($q$select add_expense('{"trip_id":"%s","title":"bad","amount":0,"split_type":"equal","category":"food","day":"2026-12-05","paid_by":"%s","shares":[{"member_id":"%s","amount":0}]}')$q$,(select v from ctx where k='trip'),mid('Aman'),mid('Aman')));
select expect_fail('bad category', format($q$select add_expense('{"trip_id":"%s","title":"bad","amount":100,"split_type":"equal","category":"drugs","day":"2026-12-05","paid_by":"%s","shares":[{"member_id":"%s","amount":100}]}')$q$,(select v from ctx where k='trip'),mid('Aman'),mid('Aman')));
select check_('failed expenses left no partial rows', (select count(*) from expenses)=1);
select expect_fail('demote last admin', $q$select update_member(mid('Aman'),null,'member')$q$);
select as_user('00000000-0000-0000-0000-00000000000b');
select expect_fail('member charges late joiner early (non-admin)', format($q$select add_expense('{"trip_id":"%s","title":"x","amount":100,"split_type":"equal","category":"food","day":"2026-12-02","paid_by":"%s","shares":[{"member_id":"%s","amount":100}]}')$q$,(select v from ctx where k='trip'),mid('Riya'),mid('Neha')));
select add_expense(format('{"trip_id":"%s","title":"Dinner","amount":240000,"split_type":"equal","category":"food","day":"%s","paid_by":"%s","shares":[{"member_id":"%s","amount":120000},{"member_id":"%s","amount":120000}]}',(select v from ctx where k='trip'),ist_today()::text,mid('Riya'),mid('Aman'),mid('Riya'))::jsonb);
select check_('member can add normal expense', (select count(*) from expenses)=2);
select as_user('00000000-0000-0000-0000-00000000000a');
select check_('payer own share nets out: Riya net = 240000 paid - 420000 consumed', (select coalesce(sum(amount),0) from expenses where paid_by=mid('Riya')) - (select coalesce(sum(amount),0) from expense_shares where member_id=mid('Riya'))=-180000);
select check_('Neha only has hotel share (late joiner dinner excluded)', (select count(*) from expense_shares where member_id=mid('Neha'))=1);
insert into stops(trip_id,name,position) select v::uuid,'Jaipur',9 from ctx where k='trip';
select reorder_stops((select v::uuid from ctx where k='trip'), array(select id from stops order by case name when 'Delhi' then 1 when 'Jaipur' then 2 else 3 end));
select check_('middle stop inserted + order renumbered', (select string_agg(name,'>' order by position) from stops)='Delhi>Jaipur>Udaipur');
select close_trip((select v::uuid from ctx where k='trip'));
select expect_fail('expense after close', format($q$select add_expense('{"trip_id":"%s","title":"x","amount":100,"split_type":"equal","category":"food","day":"2026-12-05","paid_by":"%s","shares":[{"member_id":"%s","amount":100}]}')$q$,(select v from ctx where k='trip'),mid('Aman'),mid('Aman')));
select expect_fail('stop insert after close', format($q$insert into stops(trip_id,name) values('%s','late')$q$,(select v from ctx where k='trip')));
select expect_fail('stop mode update after close', $q$update stops set mode_to_next='bus'$q$);
select expect_fail('delete expense after close', $q$select delete_expense(id) from expenses limit 1$q$);
select as_user('00000000-0000-0000-0000-0000000000c1');
select expect_fail('join after close', format($q$select join_trip('%s','Late')$q$,(select v from ctx where k='code')));
select 'ALL_SQL_TESTS_PASSED';
