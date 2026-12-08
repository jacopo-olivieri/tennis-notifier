-- Sheet lines: every booking is one line in the owner's `bookings` table in Google Sheets,
-- so the sheet keeps splitting costs with no typing. One line per booking (one court, one
-- hour) rather than one per date and hour with courts joined as "2 & 3": decided with the
-- owner on 2026-12-08, since a line per court keeps `court` a number and lets a corrected
-- or deleted booking move or remove exactly its own line.

-- The lines the system manages, by the booking each is for and the key it was last
-- written under (date, hour, court, payer), so it can be found again after its booking's
-- date, hour, court or payer changed. `booking_id` turns null when a correction deletes
-- the booking (it never happened), and the next run deletes the line. `cost_written` is
-- the cost last written, `content_hash` the rest of what was written.
create table sheet_line (
  id bigint generated always as identity primary key,
  booking_id bigint unique references booking on delete set null,
  date date not null,
  hour smallint not null,
  court smallint not null,
  paid_by text not null,
  cost_written numeric(8, 2),
  content_hash text not null
);
alter table sheet_line enable row level security;

-- The lines the bookings call for, as jsonb, by date, hour and court:
-- [{booking_id, date, hour, court, paid_by, players: [names], amount}].
-- `paid_by` is the payer's name, or the owner's first name when the owner paid; the
-- Edge Function writes first names. Live bookings that haven't ended are included, and so
-- is any that has ended without ever being written, so a long Google outage loses nothing.
create function sheet_lines() returns jsonb
language sql stable
set search_path = public, pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'booking_id', b.id, 'date', b.date, 'hour', b.hour, 'court', b.court,
    'paid_by', coalesce(
      (select p.name from player p where p.id = b.paid_by),
      (select m.first_name from member m where m.is_owner order by m.id limit 1)
    ),
    'players', coalesce((
      select jsonb_agg(p.name order by lower(p.name), p.id)
      from booking_player bp join player p on p.id = bp.player_id where bp.booking_id = b.id
    ), '[]'),
    'amount', b.amount
  ) order by b.date, b.hour, b.court), '[]')
  from booking b
  where b.called_off_at is null
    and (b.date + make_interval(hours => b.hour + 1) > london_now()
         or not exists (select from sheet_line s where s.booking_id = b.id))
$$;

-- The sheet is kept in step like the calendar. It starts pending, so bookings recorded
-- before this migration are written at the first run. `warnings` are what the last run
-- couldn't do, such as a player with no column; while there are any, every run that
-- starts (a change, or the owner's retry) checks the sheet again, but the scan job isn't
-- woken for them.
alter table sync_state add column warnings jsonb not null default '[]';
insert into sync_state (target, dirty_since) values ('sheet', london_now());

-- Starts a sheet run, or returns null when nothing is pending, no warning is open, or
-- another run is under way (one that hasn't reported in 5 minutes no longer counts).
-- Returns {as_of, desired: sheet_lines(), managed, players}:
--   managed: the lines the system manages whose bookings haven't ended,
--     [{id, booking_id, date, hour, court, paid_by, cost_written, content_hash, state}],
--     where state is "live", "called_off" (leave the line as it is and stop managing
--     it) or "gone" (a correction deleted its booking: delete the line);
--   players: every player's name, deleted ones too, so their columns are recognised.
-- `as_of` goes back to mark_synced.
create function start_sheet_sync() returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  as_of bigint;
begin
  update sync_state s set running_until = london_now() + interval '5 minutes'
  where s.target = 'sheet' and (s.dirty_since is not null or s.warnings <> '[]')
    and (s.running_until is null or s.running_until <= london_now())
  returning s.changes into as_of;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'as_of', as_of,
    'desired', sheet_lines(),
    'managed', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'booking_id', l.booking_id, 'date', l.date, 'hour', l.hour, 'court', l.court,
        'paid_by', l.paid_by, 'cost_written', l.cost_written, 'content_hash', l.content_hash,
        'state', case when b.id is null then 'gone' when b.called_off_at is not null then 'called_off' else 'live' end
      ) order by l.date, l.hour, l.court, l.id)
      from sheet_line l left join booking b on b.id = l.booking_id
      where b.id is null or b.date + make_interval(hours => b.hour + 1) > london_now()
    ), '[]'),
    'players', coalesce((select jsonb_agg(p.name order by lower(p.name), p.id) from player p), '[]')
  );
end
$$;

-- Records a run's outcome once the sheet has it: `lines` written ([{id, booking_id, date,
-- hour, court, paid_by, cost_written, content_hash}], a new line when id is null), the
-- lines no longer managed (`forget`, ids) and the run's `warnings` ([text]).
create function record_sheet_sync(lines jsonb, forget jsonb, warnings jsonb) returns void
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  delete from sheet_line l where l.id in (select value::bigint from jsonb_array_elements_text(forget));
  update sheet_line l set booking_id = (w->>'booking_id')::bigint, date = (w->>'date')::date,
    hour = (w->>'hour')::smallint, court = (w->>'court')::smallint, paid_by = w->>'paid_by',
    cost_written = (w->>'cost_written')::numeric, content_hash = w->>'content_hash'
  from jsonb_array_elements(lines) w
  where w->>'id' is not null and l.id = (w->>'id')::bigint;
  insert into sheet_line (booking_id, date, hour, court, paid_by, cost_written, content_hash)
  select (w->>'booking_id')::bigint, (w->>'date')::date, (w->>'hour')::smallint, (w->>'court')::smallint,
    w->>'paid_by', (w->>'cost_written')::numeric, w->>'content_hash'
  from jsonb_array_elements(lines) w
  where w->>'id' is null;
  update sync_state s set warnings = record_sheet_sync.warnings where s.target = 'sheet';
end
$$;

-- As before, with the stuck notice naming what isn't going out.
create or replace function mark_sync_failed(target text, error text, revoked boolean) returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  s sync_state;
  what text := case target when 'sheet' then 'The booking sheet isn''t being updated'
                           else 'Calendar invites aren''t going out' end;
begin
  update sync_state t set failures = t.failures + 1, last_error = error, running_until = null
  where t.target = mark_sync_failed.target
  returning * into s;
  if s.notified_at is not null or not (revoked or s.failures >= 5) then
    return null;
  end if;
  update sync_state t set notified_at = london_now() where t.target = mark_sync_failed.target;
  return (
    select jsonb_build_object('chat_id', m.telegram_id, 'text', case
      when revoked then what || ': Google access was revoked. '
        || 'Run scripts/google.sh reauth on your Mac, and the waiting changes go out at the next check.'
      else format('%s: Google failed %s times in a row (last: %s). '
        || 'It''s retried at every check. If it doesn''t clear, run scripts/google.sh reauth on your Mac.',
        what, s.failures, error)
      end)
    from member m where m.is_owner order by m.id limit 1
  );
end
$$;

-- As before, plus for the owner `sheet`: {pending, stuck, error, warnings}.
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
    )
  ) else '{}' end
  from member m
  where m.id = member_state.member_id
$$;

-- As before, plus: the lines of the bookings it clears, first, so none is left looking
-- like a booking a correction deleted.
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
$$;
