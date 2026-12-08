-- Holds: courts the booking run put in the owner's Camden Active basket and took as far
-- as the payment page (supabase/functions/api/hold.ts). The owner pays there by hand.
-- One hold is one basket, which may hold several courts. Only the owner sees holds.

create table hold (
  id bigint generated always as identity primary key,
  pay_url text not null,
  camden_ref text,              -- Camden's booking number, for the payment status lookup
  amount numeric(8, 2),         -- the basket's total, when the run read it
  expires_at timestamp,         -- when the payment link lapses, when the link said
  created_at timestamp not null default london_now(),
  dismissed_at timestamp
);
alter table hold enable row level security;

create table hold_slot (
  hold_id bigint not null references hold on delete cascade,
  court smallint not null check (court between 1 and 3),
  date date not null,
  hour smallint not null check (hour between 0 and 23),
  primary key (hold_id, court, date, hour)
);
alter table hold_slot enable row level security;

-- Whether a hold's payment link has lapsed: at its expiry, or when that isn't known,
-- 45 minutes after it was made, which is about when Camden frees an unpaid slot. A
-- lapsed hold no longer keeps its courts from being held again.
create function hold_lapsed(h hold) returns boolean
language sql stable
set search_path = public, pg_catalog
as $$
  select coalesce(h.expires_at, h.created_at + interval '45 minutes') <= london_now()
$$;

-- One booking run at a time: the row says until when the current one counts as under way.
-- A run takes about a minute; one that never reports back stops blocking after 5 minutes.
create table hold_run (
  only_row boolean primary key default true check (only_row),
  running_until timestamp
);
alter table hold_run enable row level security;
insert into hold_run default values;

-- Holds the owner can still act on: not dismissed, with an hour still to come, oldest
-- first: [{id, pay_url, amount, expires_at, expired, slots: [{court, date, hour}]}].
-- One whose link has lapsed stays, marked expired, since the owner may have paid in time.
create function open_holds() returns jsonb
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
  where h.dismissed_at is null
    and exists (select from hold_slot s where s.hold_id = h.id
                and s.date + make_interval(hours => s.hour) > london_now())
$$;

-- Starts a booking run for `slots` ([{court, date, hour}]). Refused, with no run started:
--   anyone but the owner: 42501;
--   no slots: 22023;
--   a run already under way, or a slot that has started, is booked by the group or is in
--   a hold whose link hasn't lapsed: 55000, worded for the owner.
create function start_hold(owner_id bigint, slots jsonb) returns void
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

-- Ends the run without a hold, after it stopped.
create function end_hold_run(owner_id bigint) returns void
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  perform require_owner(owner_id);
  update hold_run r set running_until = null where r.only_row;
end
$$;

-- Saves what the run reached: the payment link, Camden's booking number, the amount and
-- when the link lapses (any of the last three may be unknown), for the slots that were
-- in the basket. Ends the run. Returns {hold: as in open_holds(), chat_id: the owner's
-- Telegram id}, for the message with the link.
create function create_hold(owner_id bigint, slots jsonb, pay_url text, camden_ref text, amount numeric,
                            expires_at timestamptz)
returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  made bigint;
begin
  perform require_owner(owner_id);
  insert into hold (pay_url, camden_ref, amount, expires_at)
  values (create_hold.pay_url, create_hold.camden_ref, create_hold.amount,
          create_hold.expires_at at time zone 'Europe/London')
  returning id into made;
  insert into hold_slot (hold_id, court, date, hour)
  select made, c.court, c.date, c.hour from slots_of(slots) c;
  update hold_run r set running_until = null where r.only_row;

  return jsonb_build_object(
    'hold', (select h from jsonb_array_elements(open_holds()) h where (h->>'id')::bigint = made),
    'chat_id', (select m.telegram_id from member m where m.id = owner_id)
  );
end
$$;

-- As before, plus for the owner `holds`: open_holds().
create or replace function member_state(member_id bigint) returns jsonb
language sql stable
set search_path = public, pg_catalog
as $$
  select jsonb_build_object(
    'member', jsonb_build_object('first_name', m.first_name, 'username', m.username, 'is_owner', m.is_owner),
    'watches', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', w.weekday, 'date', w.date, 'hour', w.hour)
        order by w.weekday, w.date, w.hour)
      from watch w where w.member_id = m.id
    ), '[]'),
    'availability', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.date, a.hour)
      from availability a where a.date < london_now()::date + 49
    ), '[]'),
    'unreachable_since', m.unreachable_since,
    'last_check', (select max(at) from scan_log where ok),
    'window_end', window_end(),
    'bookings', bookings_for(m.id)
  ) || case when m.is_owner then jsonb_build_object(
    'calendar', (
      select jsonb_build_object('pending', s.dirty_since is not null, 'stuck', s.notified_at is not null, 'error', s.last_error)
      from sync_state s where s.target = 'calendar'
    ),
    'sheet', (
      select jsonb_build_object('pending', s.dirty_since is not null, 'stuck', s.notified_at is not null,
        'error', s.last_error, 'warnings', s.warnings)
      from sync_state s where s.target = 'sheet'
    ),
    'holds', open_holds()
  ) else '{}' end
  from member m
  where m.id = member_state.member_id
$$;

-- As before, plus holds whose hours have all passed.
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
  delete from hold h where not exists (
    select from hold_slot s where s.hold_id = h.id and s.date + make_interval(hours => s.hour + 1) > london_now());
$$;
