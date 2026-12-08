-- Correcting a booking: the owner fixes the date, hour or court a line of bookings was
-- recorded with, up to the moment it would have started, instead of calling it off and
-- recording it again. Its players, payer and note stay as they are, and each player's
-- calendar invite moves with it (planCalendar pairs the entries by shared guests).

-- Sets the bookings in `booking_ids` (one line on the Bookings tab) to `slots`
-- ([{court, date, hour}]), then sets their players and note as set_booking_players does,
-- all at once. With `slots` null the slots stay as they are.
-- A booking already on one of the chosen slots stays as it is; the others move to the
-- remaining slots in time order. Bookings left over are deleted, not called off, since
-- they never happened; slots left over become new bookings like the others on the line,
-- with the same payer (that of the line's first booking, kept even if that player has
-- been deleted since, as on the line's other bookings). Returns {"warnings": [...]}:
-- the new slots the latest check shows as free, as record_bookings does.
-- Refused, with nothing changed:
--   no slots, or an unknown booking or player: 22023, 23503 (bad data);
--   a booking on the line that has started or been called off, as changeable_bookings;
--   a changed line with a booking whose amount the system saw (source 'tap'), since its
--   slot is what Camden charged for; a new slot that has started or already has another
--   live booking: 55000, with a message naming the first such slot.
-- The owner check comes first, so anyone else gets 42501 whatever they send.
create function correct_bookings(owner_id bigint, booking_ids jsonb, slots jsonb, players jsonb, note text)
returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  line_ids bigint[];   -- the line's bookings
  leaving bigint[];    -- those not on a chosen slot, to move or delete
  new_slots jsonb;     -- the chosen slots none of the line's bookings is on
  payer bigint;
  refused record;
begin
  perform require_owner(owner_id);
  if slots is not null and (jsonb_typeof(slots) <> 'array' or jsonb_array_length(slots) = 0) then
    raise exception 'choose at least one court and hour' using errcode = 'invalid_parameter_value';
  end if;
  select array_agg(c.id order by c.date, c.hour, c.court), (array_agg(c.paid_by order by c.date, c.hour, c.court))[1]
  into line_ids, payer
  from changeable_bookings(booking_ids) c;
  if slots is null then
    select jsonb_agg(jsonb_build_object('court', b.court, 'date', b.date, 'hour', b.hour)) into slots
    from booking b where b.id = any(line_ids);
  end if;
  leaving := array(
    select b.id from booking b
    where b.id = any(line_ids)
      and not exists (select from slots_of(slots) c where (c.court, c.date, c.hour) = (b.court, b.date, b.hour))
  );
  select coalesce(jsonb_agg(jsonb_build_object('court', c.court, 'date', c.date, 'hour', c.hour)), '[]') into new_slots
  from slots_of(slots) c
  where not exists (select from booking b where b.id = any(line_ids) and (b.court, b.date, b.hour) = (c.court, c.date, c.hour));

  -- A line whose slots change can't hold a booking the system saw the charge for.
  select b.* into refused
  from booking b
  where b.id = any(line_ids) and b.source = 'tap' and (jsonb_array_length(new_slots) > 0 or b.id = any(leaving))
  order by b.date, b.hour, b.court
  limit 1;
  if found then
    raise exception 'Court % at %:00 on % was paid for on Camden Active, so it can''t be corrected. Call it off instead.',
      refused.court, lpad(refused.hour::text, 2, '0'), to_char(refused.date, 'Dy FMDD Mon')
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  select c.*, case when c.date + make_interval(hours => c.hour) <= london_now() then 'has already started'
                   else 'is already booked' end as why
  into refused
  from slots_of(new_slots) c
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

  -- The payer is the line's, not one chosen on a form, so a payer deleted since stays
  -- (booking_payer_not_deleted lets it through while this is on).
  perform set_config('app.keep_payer', 'on', true);
  begin
    -- The leaving bookings pair up with the new slots, both in time order.
    with moving as (
      select b.id, row_number() over (order by b.date, b.hour, b.court) as n
      from booking b where b.id = any(leaving)
    ),
    added as (
      select c.*, row_number() over (order by c.date, c.hour, c.court) as n from slots_of(new_slots) c
    ),
    moved as (
      update booking b set court = a.court, date = a.date, hour = a.hour
      from moving m join added a using (n)
      where b.id = m.id
    ),
    dropped as (
      delete from booking b using moving m
      where b.id = m.id and m.n > (select count(*) from added)
    ),
    made as (
      insert into booking (court, date, hour, paid_by, source)
      select a.court, a.date, a.hour, payer, 'hand' from added a
      where a.n > (select count(*) from moving)
      returning id
    )
    select line_ids || array(select id from made) into line_ids;
  exception when unique_violation then
    -- Another request booked one of these slots since the check above.
    raise exception 'One of those courts was booked a moment ago.' using errcode = 'object_not_in_prerequisite_state';
  end;
  perform set_config('app.keep_payer', 'off', true);
  line_ids := array(select b.id from booking b where b.id = any(line_ids));
  perform set_booking_players(owner_id, to_jsonb(line_ids), players, note);

  return jsonb_build_object('warnings', coalesce((
    select jsonb_agg(jsonb_build_object('court', a.court, 'date', a.date, 'hour', a.hour)
      order by a.date, a.hour, a.court)
    from slots_of(new_slots) a join slot s on (s.court, s.date, s.hour) = (a.court, a.date, a.hour)
    where s.status = 'free'
  ), '[]'));
end
$$;

-- As before, but not for the payer correct_bookings copies from the line.
drop trigger booking_payer_not_deleted on booking;
create trigger booking_payer_not_deleted before insert or update of paid_by on booking
  for each row when (new.paid_by is not null and current_setting('app.keep_payer', true) is distinct from 'on')
  execute function refuse_deleted_player('paid_by');
