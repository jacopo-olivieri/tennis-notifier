-- A paid hold becomes bookings. The owner pays on Camden's page and presses "I've paid"
-- (later the scan job, on seeing the payment): confirm_hold turns each of the hold's slots
-- into a booking made by tap and paid by the owner, with its share of the amount charged.
-- From then on they are bookings like any other, so players, calendar invites and sheet
-- lines follow. A hold whose link lapsed unpaid can be dismissed instead.

alter table hold add column confirmed_at timestamp;

-- Turns hold `hold_id` into bookings, one per slot that has no live booking yet, each with
-- its share of the amount (the pennies left over go to the earliest slots, so the shares
-- add up to what was charged; none when the amount isn't known). Returns how many
-- bookings it made: 0 for a hold already confirmed, which makes nothing again; null for
-- no such hold. A hold whose link has lapsed can still be confirmed, since the owner may
-- have paid in time. Refused: anyone but the owner, 42501; a dismissed hold, 55000.
create function confirm_hold(owner_id bigint, hold_id bigint) returns int
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  h hold;
  pennies bigint;
  slots int;
  made int;
begin
  perform require_owner(owner_id);
  select * into h from hold where id = confirm_hold.hold_id for update;
  if not found then
    return null;
  end if;
  if h.dismissed_at is not null then
    raise exception 'That hold was dismissed.' using errcode = 'object_not_in_prerequisite_state';
  end if;
  if h.confirmed_at is not null then
    return 0;
  end if;

  pennies := round(h.amount * 100);
  select count(*) into slots from hold_slot s where s.hold_id = h.id;
  insert into booking (court, date, hour, amount, source)
  select s.court, s.date, s.hour,
    (pennies / slots + case when row_number() over (order by s.date, s.hour, s.court) <= pennies % slots
                            then 1 else 0 end) / 100.0,
    'tap'
  from hold_slot s
  where s.hold_id = h.id
  on conflict (court, date, hour) where called_off_at is null do nothing;
  get diagnostics made = row_count;

  update hold set confirmed_at = london_now() where id = h.id;
  return made;
end
$$;

-- Dismisses hold `hold_id`, which unpaid: it leaves the owner's list and makes nothing.
-- Returns true, or null for no such hold. A confirmed hold keeps its bookings. Refused:
-- anyone but the owner, 42501.
create function dismiss_hold(owner_id bigint, hold_id bigint) returns boolean
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  perform require_owner(owner_id);
  update hold set dismissed_at = coalesce(dismissed_at, london_now())
  where id = dismiss_hold.hold_id and confirmed_at is null;
  return case when exists (select from hold where id = dismiss_hold.hold_id) then true end;
end
$$;

-- As before, without confirmed holds.
create or replace function open_holds() returns jsonb
language sql stable
set search_path = public, pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', h.id, 'pay_url', h.pay_url, 'amount', h.amount, 'expires_at', h.expires_at,
    'expired', hold_lapsed(h),
    'slots', (select jsonb_agg(jsonb_build_object('court', s.court, 'date', s.date, 'hour', s.hour)
                order by s.date, s.hour, s.court)
              from hold_slot s where s.hold_id = h.id)
  ) order by h.created_at, h.id), '[]')
  from hold h
  where h.dismissed_at is null and h.confirmed_at is null
    and exists (select from hold_slot s where s.hold_id = h.id
                and s.date + make_interval(hours => s.hour) > london_now())
$$;

-- As before, except that a confirmed hold no longer keeps its courts from being held: its
-- bookings do, until they're called off.
create or replace function start_hold(owner_id bigint, slots jsonb) returns void
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  refused record;
begin
  perform require_owner(owner_id);
  if jsonb_typeof(slots) is distinct from 'array' or jsonb_array_length(slots) = 0 then
    raise exception 'choose a court' using errcode = 'invalid_parameter_value';
  end if;

  select c.*, case
      when c.date + make_interval(hours => c.hour) <= london_now() then 'has already started'
      when exists (select from booking b where (b.court, b.date, b.hour) = (c.court, c.date, c.hour)
                   and b.called_off_at is null) then 'is already booked'
      else 'is already held for you' end as why
  into refused
  from slots_of(slots) c
  where c.date + make_interval(hours => c.hour) <= london_now()
     or exists (select from booking b where (b.court, b.date, b.hour) = (c.court, c.date, c.hour)
                and b.called_off_at is null)
     or exists (select from hold_slot s join hold h on h.id = s.hold_id
                where (s.court, s.date, s.hour) = (c.court, c.date, c.hour) and h.dismissed_at is null
                  and h.confirmed_at is null
                  and not hold_lapsed(h))
  order by c.date, c.hour, c.court
  limit 1;
  if found then
    raise exception 'Court % at %:00 on % %.', refused.court, lpad(refused.hour::text, 2, '0'),
      to_char(refused.date, 'Dy FMDD Mon'), refused.why
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  update hold_run r set running_until = london_now() + interval '5 minutes'
  where r.running_until is null or r.running_until <= london_now();
  if not found then
    raise exception 'The system is already holding a court for you. Wait for it to finish.'
      using errcode = 'object_not_in_prerequisite_state';
  end if;
end
$$;

-- As before, plus confirmed and dismissed holds.
create or replace function housekeep() returns void
language sql
set search_path = public, pg_catalog
as $$
  delete from watch where date + make_interval(hours => hour) <= london_now();
  delete from slot where date + make_interval(hours => hour) <= london_now();
  delete from invite where expires_at <= london_now();
  delete from alert where created_at < london_now() - interval '30 days';
  delete from slot_change where at < london_now() - interval '30 days';
  delete from scan_log where at < london_now() - interval '30 days';
  delete from sheet_line l using booking b
  where b.id = l.booking_id and b.date + make_interval(hours => b.hour) + interval '30 days' <= london_now();
  delete from booking where date + make_interval(hours => hour) + interval '30 days' <= london_now();
  delete from player p where p.deleted_at is not null and not player_in_use(p.id);
  delete from calendar_entry where date + make_interval(hours => end_hour) <= london_now();
  delete from hold h where h.confirmed_at is not null or h.dismissed_at is not null or not exists (
    select from hold_slot s where s.hold_id = h.id and s.date + make_interval(hours => s.hour + 1) > london_now());
$$;
