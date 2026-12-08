-- Bookings: courts the owner booked on Camden Active, with the players chosen for them
-- and the player who paid. One booking is one court for one hour. Only the owner records
-- them (SQLSTATE 42501 for anyone else); every member sees the upcoming ones, with player
-- names but never an email address.

create table booking (
  id bigint generated always as identity primary key,
  court smallint not null check (court between 1 and 3),
  date date not null,
  hour smallint not null check (hour between 0 and 23),
  paid_by bigint references player on delete set null, -- null: the owner paid
  amount numeric(8, 2),                                 -- set only when the system saw the charge
  note text,
  source text not null check (source in ('tap', 'hand')),
  created_at timestamp not null default london_now(),
  called_off_at timestamp
);
alter table booking enable row level security;

-- One live booking per court, date and hour.
create unique index booking_live on booking (court, date, hour) where called_off_at is null;

create table booking_player (
  booking_id bigint not null references booking on delete cascade,
  player_id bigint not null references player on delete cascade,
  primary key (booking_id, player_id)
);
alter table booking_player enable row level security;

-- The distinct slots in a list of {court, date, hour}.
create function slots_of(slots jsonb) returns table (court smallint, date date, hour smallint)
language sql immutable
set search_path = public, pg_catalog
as $$
  select distinct (s->>'court')::smallint, (s->>'date')::date, (s->>'hour')::smallint
  from jsonb_array_elements(slots) s
$$;

-- Records a booking made by hand for each of `slots` ([{court, date, hour}]), all with the
-- same `players` (player ids, possibly none), payer (a player id, or null for the owner)
-- and note (trimmed; blank is none). Returns {"warnings": [{court, date, hour}]}: the
-- slots the latest check shows as free, which may mean a wrong court or date but doesn't
-- stop the booking.
-- Refused, with nothing recorded:
--   no slots, or an unknown player or payer: 22023, 23503 (bad data);
--   a slot that has started or already has a live booking: 55000, with a message
--   naming the first such slot, e.g. "Court 2 at 15:00 on Thu 15 Oct is already booked."
-- The owner check comes first, so anyone else gets 42501 whatever they send.
create function record_bookings(owner_id bigint, slots jsonb, players jsonb, paid_by bigint, note text)
returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  refused record;
begin
  perform require_owner(owner_id);
  if jsonb_typeof(slots) is distinct from 'array' or jsonb_array_length(slots) = 0
    or jsonb_typeof(coalesce(players, '[]')) <> 'array' then
    raise exception 'choose at least one court and hour' using errcode = 'invalid_parameter_value';
  end if;

  select c.*, case when c.date + make_interval(hours => c.hour) <= london_now() then 'has already started'
                   else 'is already booked' end as why
  into refused
  from slots_of(slots) c
  where c.date + make_interval(hours => c.hour) <= london_now()
     or exists (select from booking b where (b.court, b.date, b.hour) = (c.court, c.date, c.hour)
                and b.called_off_at is null)
  order by c.date, c.hour, c.court
  limit 1;
  if found then
    raise exception 'Court % at %:00 on % %.', refused.court, lpad(refused.hour::text, 2, '0'),
      to_char(refused.date, 'Dy FMDD Mon'), refused.why
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  begin
    with made as (
      insert into booking (court, date, hour, paid_by, note, source)
      select c.court, c.date, c.hour, record_bookings.paid_by, nullif(btrim(record_bookings.note), ''), 'hand'
      from slots_of(slots) c
      returning id
    )
    insert into booking_player (booking_id, player_id)
    select m.id, p.id::bigint
    from made m cross join (select distinct value::text as id from jsonb_array_elements_text(coalesce(players, '[]'))) p;
  exception when unique_violation then
    -- Another request booked one of these slots since the check above.
    raise exception 'One of those courts was booked a moment ago.' using errcode = 'object_not_in_prerequisite_state';
  end;

  return jsonb_build_object('warnings', coalesce((
    select jsonb_agg(jsonb_build_object('court', c.court, 'date', c.date, 'hour', c.hour)
      order by c.date, c.hour, c.court)
    from slots_of(slots) c join slot s on (s.court, s.date, s.hour) = (c.court, c.date, c.hour)
    where s.status = 'free'
  ), '[]'));
end
$$;

-- The upcoming live bookings `member_id` may see, by date, hour and court:
-- [{court, date, hour, players: [names], note}]. The owner's also carry the payer's name
-- as `paid_by` (null when the owner paid) and the player ids as `player_ids`. No email
-- address is ever included.
create function bookings_for(member_id bigint) returns jsonb
language sql stable
set search_path = public, pg_catalog
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'court', b.court, 'date', b.date, 'hour', b.hour,
      'players', coalesce((
        select jsonb_agg(p.name order by lower(p.name), p.id)
        from booking_player bp join player p on p.id = bp.player_id where bp.booking_id = b.id
      ), '[]'),
      'note', b.note
    ) || case when m.is_owner then jsonb_build_object(
      'id', b.id,
      'paid_by', (select p.name from player p where p.id = b.paid_by),
      'player_ids', coalesce((
        select jsonb_agg(bp.player_id order by bp.player_id) from booking_player bp where bp.booking_id = b.id
      ), '[]')
    ) else '{}' end
    order by b.date, b.hour, b.court
  ), '[]')
  from member m
  join booking b on b.called_off_at is null and b.date + make_interval(hours => b.hour) > london_now()
  where m.id = bookings_for.member_id
$$;

-- As before, plus `bookings`: bookings_for the member.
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
  )
  from member m
  where m.id = member_state.member_id
$$;
