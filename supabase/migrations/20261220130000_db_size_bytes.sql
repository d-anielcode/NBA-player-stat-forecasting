-- Database size for the pipeline's nightly storage check (free tier = 500 MB).
create or replace function public.db_size_bytes()
returns bigint
language sql
stable
as $$ select pg_database_size(current_database()) $$;

revoke all on function public.db_size_bytes() from public, anon, authenticated;
grant execute on function public.db_size_bytes() to service_role;
