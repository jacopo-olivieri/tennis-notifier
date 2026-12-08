-- Noticing payment: while a hold awaits payment, each scan run asks the payment provider's status
-- lookup about its booking number (notifier/payments.py), and calls confirm_hold as the
-- owner for one reported paid, just as "I've paid" does. The button stays as the fallback.

-- The holds the scan job should ask about, oldest first: [{id, camden_ref, owner_id}].
-- Not confirmed or dismissed, with a booking number to look up, and an hour not yet over.
-- One whose link has lapsed is still asked about, since the owner may have paid in time,
-- and so is one whose hour has started: confirm_hold books a paid court even then.
create function holds_awaiting_payment() returns jsonb
language sql stable
set search_path = public, pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', h.id, 'camden_ref', h.camden_ref,
    'owner_id', (select m.id from member m where m.is_owner order by m.id limit 1)
  ) order by h.created_at, h.id), '[]')
  from hold h
  where h.dismissed_at is null and h.confirmed_at is null and h.camden_ref is not null
    and exists (select from hold_slot s where s.hold_id = h.id
                and s.date + make_interval(hours => s.hour + 1) > london_now())
$$;
