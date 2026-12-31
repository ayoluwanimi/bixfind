-- Bixfind payment ledger.
--
-- Money used to move with a read, a sum in the web server, then a write, so two
-- requests at once could spend the same balance or credit a payment twice.
-- These functions do each movement in one locked transaction, once per
-- reference. Only the server (service role) may call them.
--
-- How a balance works: `balance` is everything in the wallet, `balance_hold` is
-- the part still in escrow, and what can be withdrawn is the difference.

begin;

-- Payment references such as BIXFIND_... are text, and this column was a uuid.
alter table public.wallet_entries alter column reference_id type text using reference_id::text;
create index if not exists idx_wallet_entries_reference on public.wallet_entries (reference_type, reference_id);

create or replace function public.apply_wallet_entry(
    p_profile_id uuid, p_entry_type text, p_balance_delta numeric, p_hold_delta numeric,
    p_reference_type text, p_reference_id text, p_description text, p_metadata jsonb default '{}'::jsonb
) returns public.wallet_entries
language plpgsql security definer set search_path = '' as $$
declare
    v_wallet public.wallets;
    v_entry  public.wallet_entries;
begin
    if p_reference_type is null or p_reference_id is null then raise exception 'reference required'; end if;

    insert into public.wallets (profile_id) values (p_profile_id) on conflict (profile_id) do nothing;
    select * into v_wallet from public.wallets where profile_id = p_profile_id for update;

    -- The wallet row is locked, so this check cannot race another request.
    select * into v_entry from public.wallet_entries
     where wallet_id = v_wallet.id and entry_type::text = p_entry_type
       and reference_type = p_reference_type and reference_id = p_reference_id limit 1;
    if found then return v_entry; end if;

    if v_wallet.is_frozen and p_balance_delta < 0 then raise exception 'wallet_frozen'; end if;
    if v_wallet.balance + p_balance_delta < v_wallet.balance_hold + p_hold_delta
       or v_wallet.balance_hold + p_hold_delta < 0 then
        raise exception 'insufficient_balance';
    end if;

    update public.wallets
       set balance = balance + p_balance_delta, balance_hold = balance_hold + p_hold_delta
     where id = v_wallet.id;

    insert into public.wallet_entries (wallet_id, profile_id, entry_type, amount, balance_before, balance_after,
                                       reference_type, reference_id, description, metadata)
    values (v_wallet.id, p_profile_id, p_entry_type::public."entry_type",
            case when p_balance_delta <> 0 then p_balance_delta else abs(p_hold_delta) end,
            v_wallet.balance, v_wallet.balance + p_balance_delta,
            p_reference_type, p_reference_id, p_description, coalesce(p_metadata, '{}'::jsonb))
    returning * into v_entry;
    return v_entry;
end $$;

-- A confirmed card payment: puts the booking's money in escrow.
create or replace function public.hold_booking_payment(p_booking_id uuid, p_reference text, p_amount_kobo bigint)
returns public.wallet_entries
language plpgsql security definer set search_path = '' as $$
declare
    v_booking public.bookings;
    v_entry   public.wallet_entries;
begin
    select * into v_booking from public.bookings where id = p_booking_id for update;
    if not found then raise exception 'booking_not_found'; end if;

    if v_booking.escrow_state is not null then
        if v_booking.metadata ->> 'payment_reference' = p_reference then
            select * into v_entry from public.wallet_entries
             where reference_type = 'booking' and reference_id = p_booking_id::text and entry_type::text = 'HOLD' limit 1;
            return v_entry;
        end if;
        raise exception 'booking_already_paid';
    end if;
    if round(v_booking.total_amount * 100) <> p_amount_kobo then raise exception 'amount_mismatch'; end if;

    v_entry := public.apply_wallet_entry(v_booking.provider_id, 'HOLD', v_booking.total_amount, v_booking.total_amount,
        'booking', p_booking_id::text, 'Payment held for booking ' || p_booking_id,
        jsonb_build_object('bookingId', p_booking_id, 'paymentReference', p_reference));
    update public.bookings
       set escrow_state = 'HELD',
           metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('payment_reference', p_reference)
     where id = p_booking_id;
    return v_entry;
end $$;

-- Ends escrow one way or the other, exactly once.
create or replace function public.settle_escrow(p_booking_id uuid, p_outcome text, p_fee_kobo bigint default 0, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
    v_booking public.bookings;
    v_fee     numeric := round(p_fee_kobo / 100.0, 2);
begin
    select * into v_booking from public.bookings where id = p_booking_id for update;
    if not found then raise exception 'booking_not_found'; end if;
    if v_booking.escrow_state is distinct from 'HELD' then raise exception 'escrow_not_held'; end if;

    if p_outcome = 'RELEASED' then
        if v_fee < 0 or v_fee > v_booking.total_amount then raise exception 'bad_fee'; end if;
        perform public.apply_wallet_entry(v_booking.provider_id, 'RELEASE', 0, -v_booking.total_amount,
            'booking', p_booking_id::text, 'Payment released for booking ' || p_booking_id, '{}'::jsonb);
        if v_fee > 0 then
            perform public.apply_wallet_entry(v_booking.provider_id, 'DEBIT', -v_fee, 0,
                'platform_fee', p_booking_id::text, 'Platform fee for booking ' || p_booking_id, '{}'::jsonb);
        end if;
        update public.bookings set escrow_state = 'RELEASED', commission = v_fee where id = p_booking_id;
    elsif p_outcome = 'REFUNDED' then
        perform public.apply_wallet_entry(v_booking.provider_id, 'REFUND', -v_booking.total_amount, -v_booking.total_amount,
            'booking', p_booking_id::text, 'Payment refunded for booking ' || p_booking_id,
            jsonb_build_object('reason', p_reason));
        update public.bookings set escrow_state = 'REFUNDED' where id = p_booking_id;
    else
        raise exception 'bad_outcome';
    end if;
end $$;

-- Puts a payout back when the bank transfer fails. Does nothing for unknown references.
create or replace function public.reverse_payout(p_reference text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_payout public.wallet_entries;
begin
    select * into v_payout from public.wallet_entries
     where reference_type = 'payout' and reference_id = p_reference and entry_type::text = 'PAYOUT' limit 1;
    if not found then return false; end if;
    perform public.apply_wallet_entry(v_payout.profile_id, 'CREDIT', abs(v_payout.amount), 0,
        'transfer_failed', p_reference, 'Payout returned: the bank transfer failed',
        jsonb_build_object('originalEntryId', v_payout.id));
    return true;
end $$;

revoke all on function public.apply_wallet_entry(uuid, text, numeric, numeric, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.hold_booking_payment(uuid, text, bigint) from public, anon, authenticated;
revoke all on function public.settle_escrow(uuid, text, bigint, text) from public, anon, authenticated;
revoke all on function public.reverse_payout(text) from public, anon, authenticated;
grant execute on function public.apply_wallet_entry(uuid, text, numeric, numeric, text, text, text, jsonb) to service_role;
grant execute on function public.hold_booking_payment(uuid, text, bigint) to service_role;
grant execute on function public.settle_escrow(uuid, text, bigint, text) to service_role;
grant execute on function public.reverse_payout(text) to service_role;

commit;
