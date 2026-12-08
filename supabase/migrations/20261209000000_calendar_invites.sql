-- Calendar invites: the calendar entries the bookings call for, what was last sent to
-- Google, and the marks that say a change is waiting to be sent or is stuck.

-- The entries the bookings call for, as jsonb, by date, start, courts and guests:
-- [{date, start_hour, end_hour, courts: [n], guests: [email], hours: [{hour, court, players: [names], note}]}].
-- 1. Each player's live bookings on a date merge into stretches: hours that touch or
--    overlap belong together, whatever the court.
-- 2. Players whose stretch has the same date, start, end and courts share one entry,
--    whose guests are their email addresses (players without one are named only in
--    `hours`). Bookings with no players merge the same way into entries with no guests.
-- 3. An entry lists every booking it covers in `hours`, with all its players, so guests
--    who can't see each other still see who plays each hour.
-- An entry is left out once it has ended. One under way stays, so its later hours can
-- still change: a game that started at 10:00 and loses its 11:00 hour becomes 10–11.
create function calendar_entries() returns jsonb
language sql stable
set search_path = public, pg_catalog
as $$
  with live as (
    select b.id, b.court, b.date, b.hour, b.note from booking b
    where b.called_off_at is null and b.date >= london_now()::date
  ),
  -- One row per booking and player; player_id is null for a booking with no players.
  plays as (
    select l.*, bp.player_id from live l left join booking_player bp on bp.booking_id = l.id
  ),
  islands as (
    select h.player_id, h.date, h.hour,
      h.hour - dense_rank() over (partition by h.player_id, h.date order by h.hour) as island
    from (select distinct player_id, date, hour from plays) h
  ),
  stretches as (
    select s.player_id, s.date, s.start_hour, s.end_hour,
      array_agg(distinct p.court order by p.court) as courts
    from (
      select player_id, date, min(hour) as start_hour, max(hour) + 1 as end_hour
      from islands group by player_id, date, island
    ) s
    join plays p on p.player_id is not distinct from s.player_id and p.date = s.date
      and p.hour >= s.start_hour and p.hour < s.end_hour
    group by s.player_id, s.date, s.start_hour, s.end_hour
  ),
  entries as (
    select date, start_hour, end_hour, courts,
      array_agg(player_id) filter (where player_id is not null) as player_ids
    from stretches
    where date + make_interval(hours => end_hour) > london_now()
    group by date, start_hour, end_hour, courts, player_id is null
  )
  select coalesce(jsonb_agg(e.entry order by e.date, e.start_hour, e.courts, e.entry->>'guests'), '[]')
  from (
    select en.date, en.start_hour, en.courts, jsonb_build_object(
      'date', en.date, 'start_hour', en.start_hour, 'end_hour', en.end_hour, 'courts', to_jsonb(en.courts),
      'guests', coalesce((
        select jsonb_agg(distinct lower(p.email) order by lower(p.email))
        from player p where p.id = any(en.player_ids) and p.email is not null
      ), '[]'),
      'hours', (
        select jsonb_agg(jsonb_build_object(
          'hour', l.hour, 'court', l.court, 'note', l.note,
          'players', coalesce((
            select jsonb_agg(p.name order by lower(p.name), p.id)
            from booking_player bp join player p on p.id = bp.player_id where bp.booking_id = l.id
          ), '[]')
        ) order by l.hour, l.court)
        from live l
        where l.date = en.date and l.hour >= en.start_hour and l.hour < en.end_hour and l.court = any(en.courts)
          and case when en.player_ids is null
                then not exists (select from booking_player bp where bp.booking_id = l.id)
                else exists (select from booking_player bp where bp.booking_id = l.id and bp.player_id = any(en.player_ids))
              end
      )
    ) as entry
    from entries en
  ) e
$$;

-- What was last sent to Google for each entry, so the next run can work out the
-- difference. Guests are email addresses, so like the player list this is for the
-- Edge Function only.
create table calendar_entry (
  id bigint generated always as identity primary key,
  google_event_id text not null unique,
  date date not null,
  start_hour smallint not null,
  end_hour smallint not null,
  courts smallint[] not null,
  guests text[] not null,
  content_hash text not null
);
alter table calendar_entry enable row level security;

-- One row per thing kept in step with the bookings: `calendar` here, `sheet` later.
-- `changes` counts every change to bookings, their players or the player list, so a run
-- can tell whether anything changed while it worked. `dirty_since` is set while a change
-- hasn't been sent; `failures` counts failed runs in a row; `notified_at` is set once the
-- owner has been told sending is stuck; `running_until` holds off a second run.
create table sync_state (
  target text primary key,
  dirty_since timestamp,
  changes bigint not null default 0,
  failures int not null default 0,
  last_error text,
  notified_at timestamp,
  running_until timestamp
);
alter table sync_state enable row level security;
insert into sync_state (target) values ('calendar');

-- Marks every target dirty for a row change that can matter to it. housekeep() clearing
-- bookings that have ended, and the deleted players they named, can't, so it leaves
-- nothing pending and doesn't wake the Edge Function every night.
create function mark_dirty() returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  row_was jsonb := to_jsonb(coalesce(new, old));
begin
  if tg_table_name = 'player' then
    if tg_op = 'DELETE' and row_was->>'deleted_at' is not null then
      return null;
    end if;
  elsif tg_table_name = 'booking' then
    if (row_was->>'date')::date + make_interval(hours => (row_was->>'hour')::int + 1) <= london_now() then
      return null;
    end if;
  elsif not exists ( -- booking_player: its booking is gone when housekeep() clears it
    select from booking b
    where b.id = (row_was->>'booking_id')::bigint and b.date + make_interval(hours => b.hour + 1) > london_now()
  ) then
    return null;
  end if;
  update sync_state set dirty_since = coalesce(dirty_since, london_now()), changes = changes + 1;
  return null;
end
$$;
create trigger booking_marks_dirty after insert or update or delete on booking
  for each row execute function mark_dirty();
create trigger booking_player_marks_dirty after insert or update or delete on booking_player
  for each row execute function mark_dirty();
create trigger player_marks_dirty after insert or update or delete on player
  for each row execute function mark_dirty();

-- Whether anything is waiting to be sent: the scan job's cheap check before it wakes the
-- Edge Function.
create function sync_pending() returns boolean
language sql stable
set search_path = public, pg_catalog
as $$
  select exists (select from sync_state where dirty_since is not null)
$$;

-- Starts a calendar run, or returns null when nothing is pending or another run is under
-- way (one that hasn't reported in 5 minutes no longer counts). Returns
-- {as_of, desired: calendar_entries(), sent: [what was sent for entries that haven't
-- ended]}; `as_of` goes back to mark_synced.
create function start_calendar_sync() returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  as_of bigint;
begin
  update sync_state s set running_until = london_now() + interval '5 minutes'
  where s.target = 'calendar' and s.dirty_since is not null
    and (s.running_until is null or s.running_until <= london_now())
  returning s.changes into as_of;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'as_of', as_of,
    'desired', calendar_entries(),
    'sent', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'google_event_id', c.google_event_id, 'date', c.date, 'start_hour', c.start_hour,
        'end_hour', c.end_hour, 'courts', to_jsonb(c.courts), 'guests', to_jsonb(c.guests), 'content_hash', c.content_hash
      ) order by c.date, c.start_hour, c.id)
      from calendar_entry c where c.date + make_interval(hours => c.end_hour) > london_now()
    ), '[]')
  );
end
$$;

-- Records an entry sent to Google: a new one when `entry.id` is null, otherwise a
-- replacement for that one. Returns its id.
create function record_calendar_entry(entry jsonb) returns bigint
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  saved bigint;
  entry_courts smallint[] := array(select jsonb_array_elements_text(entry->'courts')::smallint);
  entry_guests text[] := array(select jsonb_array_elements_text(entry->'guests'));
begin
  if entry->>'id' is null then
    insert into calendar_entry (google_event_id, date, start_hour, end_hour, courts, guests, content_hash)
    values (entry->>'google_event_id', (entry->>'date')::date, (entry->>'start_hour')::smallint,
            (entry->>'end_hour')::smallint, entry_courts, entry_guests, entry->>'content_hash')
    returning id into saved;
  else
    update calendar_entry c set google_event_id = entry->>'google_event_id', date = (entry->>'date')::date,
      start_hour = (entry->>'start_hour')::smallint, end_hour = (entry->>'end_hour')::smallint,
      courts = entry_courts, guests = entry_guests, content_hash = entry->>'content_hash'
    where c.id = (entry->>'id')::bigint
    returning id into saved;
  end if;
  return saved;
end
$$;

-- Forgets an entry withdrawn from Google.
create function forget_calendar_entry(entry_id bigint) returns void
language sql
set search_path = public, pg_catalog
as $$
  delete from calendar_entry where id = entry_id
$$;

-- A run reached Google without trouble: the failure count and any stuck notice are
-- cleared, and the pending mark too unless something changed since the run started
-- (`as_of`). Returns whether nothing is pending now.
create function mark_synced(target text, as_of bigint) returns boolean
language sql
set search_path = public, pg_catalog
as $$
  update sync_state s set failures = 0, last_error = null, notified_at = null, running_until = null,
    dirty_since = case when s.changes = as_of then null else s.dirty_since end
  where s.target = mark_synced.target
  returning s.dirty_since is null
$$;

-- A run failed: the change stays pending for the next one. After 5 failures in a row,
-- or at once when Google says access was revoked, returns the one message telling the
-- owner, {chat_id, text}; otherwise null.
create function mark_sync_failed(target text, error text, revoked boolean) returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  s sync_state;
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
      when revoked then 'Calendar invites aren''t going out: Google access was revoked. '
        || 'Run scripts/google.sh reauth on your Mac, and the waiting changes go out at the next check.'
      else format('Calendar invites aren''t going out: Google failed %s times in a row (last: %s). '
        || 'They''re retried at every check. If it doesn''t clear, run scripts/google.sh reauth on your Mac.',
        s.failures, error)
      end)
    from member m where m.is_owner order by m.id limit 1
  );
end
$$;

-- The stuck notice couldn't be sent: the next failure tries again.
create function notice_unsent(target text) returns void
language sql
set search_path = public, pg_catalog
as $$
  update sync_state s set notified_at = null where s.target = notice_unsent.target
$$;

-- As before, plus for the owner `calendar`: {pending, stuck, error}, so the Bookings tab
-- can say a change hasn't been sent yet and show a banner once sending is stuck.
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
  ) || case when m.is_owner then jsonb_build_object('calendar', (
    select jsonb_build_object('pending', s.dirty_since is not null, 'stuck', s.notified_at is not null, 'error', s.last_error)
    from sync_state s where s.target = 'calendar'
  )) else '{}' end
  from member m
  where m.id = member_state.member_id
$$;

-- As before, plus: what was sent for entries that have ended.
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
  delete from booking where date + make_interval(hours => hour) + interval '30 days' <= london_now();
  delete from player p where p.deleted_at is not null and not player_in_use(p.id);
  delete from calendar_entry where date + make_interval(hours => end_hour) <= london_now();
$$;
