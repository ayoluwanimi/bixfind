-- Bixfind security hardening.
--
-- Safe to run more than once. Every step checks that the table or column exists
-- first, because production was only partly created from these migrations.
-- The website's own server uses the service role and is not limited by any of
-- this. It limits what a browser holding the public key can do directly.

begin;

-- ── 0. Helper: give a role a privilege on every column except some ───────────
create or replace function pg_temp.grant_columns(
    p_table text, p_privilege text, p_roles text, p_only text[], p_except text[]
) returns void language plpgsql as $$
declare
    v_cols text;
begin
    if to_regclass('public.' || quote_ident(p_table)) is null then return; end if;
    select string_agg(quote_ident(column_name), ', ')
      into v_cols
      from information_schema.columns
     where table_schema = 'public' and table_name = p_table
       and is_generated = 'NEVER'
       and (p_only is null or column_name = any (p_only))
       and not (column_name = any (coalesce(p_except, '{}')));
    if v_cols is not null then
        execute format('grant %s (%s) on public.%I to %s', p_privilege, v_cols, p_table, p_roles);
    end if;
end $$;

create or replace function pg_temp.drop_policies(p_table text, p_names text[]) returns void
language plpgsql as $$
declare v_name text;
begin
    if to_regclass('public.' || quote_ident(p_table)) is null then return; end if;
    foreach v_name in array p_names loop
        execute format('drop policy if exists %I on public.%I', v_name, p_table);
    end loop;
end $$;

create or replace function pg_temp.revoke_writes(p_table text) returns void
language plpgsql as $$
begin
    if to_regclass('public.' || quote_ident(p_table)) is null then return; end if;
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', p_table);
end $$;

create or replace function pg_temp.ensure_policy(p_table text, p_name text, p_body text) returns void
language plpgsql as $$
begin
    if to_regclass('public.' || quote_ident(p_table)) is null then return; end if;
    execute format('drop policy if exists %I on public.%I', p_name, p_table);
    execute format('create policy %I on public.%I %s', p_name, p_table, p_body);
end $$;

-- ── 1. No table without row-level security ───────────────────────────────────
do $$
declare r record;
begin
    for r in
        select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
           and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
    loop
        execute format('alter table public.%I enable row level security', r.relname);
        raise notice 'row level security switched on for %', r.relname;
    end loop;
end $$;

-- 00003_rls_policies.sql stops halfway on hotel_check_ins, so the policies after
-- it may never have been created. Put back the ones the site reads through.
select pg_temp.ensure_policy('providers', 'providers_public_read', 'for select using (true)');
select pg_temp.ensure_policy('reviews', 'reviews_public_read', 'for select using (true)');
select pg_temp.ensure_policy('category_synonyms', 'category_synonyms_public_read', 'for select using (true)');
select pg_temp.ensure_policy('service_synonyms', 'service_synonyms_public_read', 'for select using (true)');
select pg_temp.ensure_policy('mini_websites', 'mini_websites_public_read',
    'for select using (is_published = true or provider_id = (select auth.uid()))');
select pg_temp.ensure_policy('conversations', 'conversations_participant_read',
    'for select to authenticated using ((select auth.uid()) in (customer_id, provider_id))');
select pg_temp.ensure_policy('push_tokens', 'push_tokens_owner_all',
    'for all to authenticated using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()))');
select pg_temp.drop_policies('notifications', array['notifications_owner_all']);
select pg_temp.ensure_policy('notifications', 'notifications_owner_read',
    'for select to authenticated using (profile_id = (select auth.uid()))');
select pg_temp.ensure_policy('notifications', 'notifications_owner_mark_read',
    'for update to authenticated using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()))');

-- ── 2. users: emails, phones and identity documents were readable by anyone ──
do $$
declare r record;
begin
    if to_regclass('public.users') is null then return; end if;
    -- Any read policy that is not "this is my own row" goes.
    for r in
        select policyname from pg_policies
         where schemaname = 'public' and tablename = 'users'
           and policyname not in ('service_role_all', 'users_read_own')
    loop
        execute format('drop policy %I on public.users', r.policyname);
    end loop;
    revoke all on public.users from anon, authenticated;
    grant select on public.users to authenticated;
    drop policy if exists "users_read_own" on public.users;
    create policy "users_read_own" on public.users
        for select to authenticated using ((select auth.uid())::text = id::text);
end $$;

-- ── 3. profiles: people could set their own role to ADMIN ────────────────────
select pg_temp.drop_policies('profiles', array['profiles_self_all', 'profiles_self_read', 'profiles_self_update']);
select pg_temp.revoke_writes('profiles');
do $$ begin
    if to_regclass('public.profiles') is null then return; end if;
    create policy "profiles_self_read" on public.profiles
        for select to authenticated using (id = (select auth.uid()));
    create policy "profiles_self_update" on public.profiles
        for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
end $$;
select pg_temp.grant_columns('profiles', 'update', 'authenticated', array['full_name', 'phone', 'avatar_url'], null);

-- Signing up with role=ADMIN in the form data must not work either. A profile is
-- only an admin when the account carries the server-only app_metadata role.
create or replace function public.block_self_made_admin_fn()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if upper(new.role::text) = 'ADMIN' and not exists (
        select 1 from auth.users u
         where u.id = new.id and u.raw_app_meta_data ->> 'role' = 'admin'
    ) then
        new.role := 'CUSTOMER';
    end if;
    return new;
end $$;
do $$ begin
    if to_regclass('public.profiles') is null then return; end if;
    drop trigger if exists trg_block_self_made_admin on public.profiles;
    create trigger trg_block_self_made_admin before insert or update of role on public.profiles
        for each row execute function public.block_self_made_admin_fn();
    -- Anyone who already made themselves admin goes back to being a customer.
    update public.profiles p set role = 'CUSTOMER'
     where upper(p.role::text) = 'ADMIN' and not exists (
        select 1 from auth.users u where u.id = p.id and u.raw_app_meta_data ->> 'role' = 'admin');
end $$;

-- ── 4. providers: bank details sat in a publicly readable column ─────────────
select pg_temp.drop_policies('providers', array['provider_owner_write']);
select pg_temp.revoke_writes('providers');
do $$ begin
    if to_regclass('public.providers') is not null then
        revoke select on public.providers from anon, authenticated;
    end if;
end $$;
select pg_temp.grant_columns('providers', 'select', 'anon, authenticated', null, array['metadata', 'commission_rate']);

-- ── 5. services and products: no self-approval ──────────────────────────────
select pg_temp.revoke_writes('services');
select pg_temp.grant_columns('services', 'insert', 'authenticated', null, array['id', 'is_approved', 'view_count', 'metadata', 'created_at', 'updated_at']);
select pg_temp.grant_columns('services', 'update', 'authenticated', null, array['id', 'provider_id', 'is_approved', 'view_count', 'metadata', 'created_at', 'updated_at']);
select pg_temp.revoke_writes('products');
select pg_temp.grant_columns('products', 'insert', 'authenticated', null, array['id', 'is_approved', 'metadata', 'created_at', 'updated_at']);
select pg_temp.grant_columns('products', 'update', 'authenticated', null, array['id', 'provider_id', 'is_approved', 'metadata', 'created_at', 'updated_at']);
do $$ begin
    if to_regclass('public.services') is not null then grant delete on public.services to authenticated; end if;
    if to_regclass('public.products') is not null then grant delete on public.products to authenticated; end if;
end $$;

-- ── 6. bookings, reviews: the server sets prices, status and ratings ─────────
select pg_temp.drop_policies('bookings', array['bookings_customer_insert', 'bookings_customer_update', 'bookings_provider_update']);
select pg_temp.revoke_writes('bookings');
select pg_temp.drop_policies('reviews', array['reviews_booking_reviewer_insert']);
select pg_temp.revoke_writes('reviews');
select pg_temp.grant_columns('reviews', 'update', 'authenticated', array['response_body', 'responded_at'], null);

-- Provider websites are saved through the server, which checks the web address.
select pg_temp.drop_policies('mini_websites', array['mini_websites_provider_write']);
select pg_temp.revoke_writes('mini_websites');
-- Unpublished drafts are kept on the same row as the public site.
do $$ begin
    if to_regclass('public.mini_websites') is not null then
        revoke select on public.mini_websites from anon, authenticated;
    end if;
end $$;
select pg_temp.grant_columns('mini_websites', 'select', 'anon, authenticated', null, array[
    'draft_blocks', 'draft_template_id', 'draft_palette_id', 'draft_font_pair_id',
    'draft_density', 'draft_custom_colors', 'draft_logo_url', 'metadata']);

-- ── 7. wallets: people could write their own balance ─────────────────────────
select pg_temp.drop_policies('wallets', array['wallet_owner_all', 'wallet_owner_read']);
select pg_temp.revoke_writes('wallets');
do $$ begin
    if to_regclass('public.wallets') is null then return; end if;
    create policy "wallet_owner_read" on public.wallets
        for select to authenticated using (profile_id = (select auth.uid()));
end $$;
select pg_temp.drop_policies('wallet_entries', array['wallet_entries_system_insert']);
select pg_temp.revoke_writes('wallet_entries');
select pg_temp.revoke_writes('idempotency_keys');
select pg_temp.revoke_writes('audit_logs');

-- ── 8. chat: no writing as the other person, no moving a conversation ────────
do $$ begin
    if to_regclass('public.messages') is null or to_regclass('public.conversations') is null then return; end if;
    drop policy if exists "messages_participant_all" on public.messages;
    drop policy if exists "messages_participant_read" on public.messages;
    drop policy if exists "messages_participant_send" on public.messages;
    drop policy if exists "messages_recipient_mark_read" on public.messages;
    create policy "messages_participant_read" on public.messages for select to authenticated using (
        exists (select 1 from public.conversations c where c.id = conversation_id
                 and (select auth.uid()) in (c.customer_id, c.provider_id)));
    create policy "messages_participant_send" on public.messages for insert to authenticated with check (
        sender_id = (select auth.uid()) and
        exists (select 1 from public.conversations c where c.id = conversation_id
                 and (select auth.uid()) in (c.customer_id, c.provider_id)));
    create policy "messages_recipient_mark_read" on public.messages for update to authenticated using (
        sender_id <> (select auth.uid()) and
        exists (select 1 from public.conversations c where c.id = conversation_id
                 and (select auth.uid()) in (c.customer_id, c.provider_id)));
    revoke update, delete, truncate on public.messages from anon, authenticated;
    revoke insert on public.messages from anon;

    revoke update, delete, truncate on public.conversations from anon, authenticated;
    revoke insert on public.conversations from anon;
    drop policy if exists "conversations_participant_insert" on public.conversations;
    create policy "conversations_participant_insert" on public.conversations
        for insert to authenticated with check (customer_id = (select auth.uid()));
    drop policy if exists "conversations_participant_update" on public.conversations;
    create policy "conversations_participant_update" on public.conversations
        for update to authenticated using ((select auth.uid()) in (customer_id, provider_id));
end $$;
select pg_temp.grant_columns('messages', 'update', 'authenticated', array['is_read', 'read_at'], null);
select pg_temp.grant_columns('conversations', 'update', 'authenticated', array['unread_customer', 'unread_provider'], null);

-- ── 9. notifications: read and mark as read, never forge ─────────────────────
-- An update trigger sets updated_at, but the table never had that column, so
-- marking a notification as read always failed.
do $$ begin
    if to_regclass('public.notifications') is not null then
        alter table public.notifications add column if not exists updated_at timestamptz not null default now();
    end if;
end $$;
select pg_temp.revoke_writes('notifications');
select pg_temp.grant_columns('notifications', 'update', 'authenticated', array['is_read', 'read_at'], null);

-- ── 10. functions ────────────────────────────────────────────────────────────
do $$
declare r record;
begin
    -- A definer function without a fixed search_path can be tricked into
    -- running someone else's code with the owner's rights.
    for r in
        select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.prosecdef and p.prokind = 'f'
           and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
           and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    loop
        execute format('alter function %s set search_path = public, pg_temp', r.sig);
    end loop;
    -- Helpers that run any SQL they are given must never be callable from a browser.
    for r in
        select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.prokind = 'f' and p.proname in ('exec', 'exec_sql', 'execute_sql', 'run_sql')
    loop
        execute format('revoke all on function %s from public, anon, authenticated', r.sig);
        raise notice 'locked down %', r.sig;
    end loop;
end $$;

commit;

-- ── AFTER RUNNING THIS ───────────────────────────────────────────────────────
-- Admin rights now come from a field only the server can write. Give them to
-- your own account once (put your sign-in email in), then sign out and in:
--
--   update auth.users
--      set raw_app_meta_data = coalesce(raw_app_meta_data, '{}') || '{"role":"admin"}'
--    where email = 'YOUR-ADMIN-EMAIL';
--   update public.profiles set role = 'ADMIN' where email = 'YOUR-ADMIN-EMAIL';
--
-- Then look for accounts that made themselves admin before this fix:
--
--   select id, email, created_at from auth.users
--    where 'admin' in (lower(raw_user_meta_data->>'role'), lower(raw_user_meta_data->>'user_type'))
--      and coalesce(raw_app_meta_data->>'role', '') <> 'admin';
