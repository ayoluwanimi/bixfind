-- Closes holes that exist only in the hosted database.
--
-- The hosted project was partly built by hand, so its policies do not have the
-- names used in 00003_rls_policies.sql and the hardening migration that follows
-- would not find them. The worst were called "Service role full access" but
-- applied to everyone, so anyone holding the public key could read and write
-- wallets, bookings, providers, services and products.
--
-- Run before 20261231000000_security_hardening.sql. Safe to run more than once.

begin;

do $$
declare r record;
begin
    for r in
        select schemaname, tablename, policyname from pg_policies
         where (schemaname = 'public' and (tablename, policyname) in (
                   ('bookings', 'Service role full access'),
                   ('idempotency_keys', 'Service role full access'),
                   ('products', 'Service role full access'),
                   ('providers', 'Service role full access'),
                   ('services', 'Service role full access'),
                   ('wallets', 'Service role full access'),
                   ('wallet_entries', 'Service role full access'),
                   ('profiles', 'Public profiles are viewable by everyone'),
                   ('profiles', 'Users can insert their own profile'),
                   ('profiles', 'Users can update their own profile'),
                   ('notifications', 'notifications_user_all')))
            -- Anyone could upload, replace or delete any picture. Uploads go
            -- through /api/upload, which uses the service role.
            or (schemaname = 'storage' and tablename = 'objects' and policyname like 'Allow public uploads %')
    loop
        execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
    end loop;
end $$;

-- Pictures only, and nothing that can carry script.
update storage.buckets
   set file_size_limit = 10485760,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/gif', 'image/webp']
 where id = 'images';

-- A person's own notification settings, for signed-in users only.
do $$ begin
    if to_regclass('public.notification_settings') is not null then
        revoke all on public.notification_settings from anon;
    end if;
end $$;

-- Columns the code uses that the hosted tables never got. Without
-- bookings.description every booking failed to save.
alter table public.bookings add column if not exists description text;
alter table public.bookings add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.wallets add column if not exists is_frozen boolean not null default false;

commit;
