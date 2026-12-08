-- mark_dirty() with a WHERE clause on its update. Supabase refuses an UPDATE without one
-- in requests through its API (pg_safeupdate), so from the calendar invites migration
-- on, every change to bookings or players failed there. The `where` matches every row:
-- each target is marked, as before.

-- Marks every target dirty for a row change that can matter to it. housekeep() clearing
-- bookings that have ended, and the deleted players they named, can't, so it leaves
-- nothing pending and doesn't wake the Edge Function every night.
create or replace function mark_dirty() returns trigger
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
  update sync_state s set dirty_since = coalesce(s.dirty_since, london_now()), changes = s.changes + 1
  where s.target is not null;
  return null;
end
$$;
