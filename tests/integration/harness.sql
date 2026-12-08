
drop database if exists tsapp; create database tsapp;
\c tsapp
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif((nullif(current_setting('request.jwt.claims',true),'')::json)->>'sub','')::uuid $$;
do $$ begin create role authenticator login password 'pw' noinherit; exception when duplicate_object then null; end $$;
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
grant anon, authenticated to authenticator;
create publication supabase_realtime;
\i /tmp/schema.sql
grant usage on schema public, auth to anon, authenticated;
grant all on all tables in schema public to anon, authenticated;
grant all on all functions in schema public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
