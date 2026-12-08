-- Changing bookings: the owner sets the players and note of bookings until they start,
-- and calls bookings off. Only the owner (SQLSTATE 42501 for anyone else). Deleting a
-- player now leaves bookings that have started as they were, payer included, and
-- housekeep() clears bookings 30 days after their hour.

-- The bookings in `booking_ids` (a jsonb array of ids), which must all exist, be live
-- and not have started. An unknown id, or none, is bad data (22023). A booking that has
-- started or been called off is refused with 55000 and a message naming the first, e.g.
-- "Court 2 at 15:00 on Thu 15 Oct has already started."
create function changeable_bookings(booking_ids jsonb) returns setof booking
language plpgsql stable
set search_path = public, pg_catalog
as $$
declare
  refused record;
begin
  if jsonb_typeof(booking_ids) is distinct from 'array' or jsonb_array_length(booking_ids) = 0
    or exists (select from jsonb_array_elements_text(booking_ids) i
               where not exists (select from booking b where b.id = i.value::bigint)) then
    raise exception 'no such booking' using errcode = 'invalid_parameter_value';
  end if;
  select b.*, case when b.date + make_interval(hours => b.hour) <= london_now() then 'has already started'
                   else 'has been called off' end as why
  into refused
  from booking b
  where b.id in (select value::bigint from jsonb_array_elements_text(booking_ids))
    and (b.date + make_interval(hours => b.hour) <= london_now() or b.called_off_at is not null)
  order by b.date, b.hour, b.court
  limit 1;
  if found then
    raise exception 'Court % at %:00 on % %.', refused.court, lpad(refused.hour::text, 2, '0'),
      to_char(refused.date, 'Dy FMDD Mon'), refused.why
      using errcode = 'object_not_in_prerequisite_state';
  end if;
  return query select b.* from booking b
    where b.id in (select value::bigint from jsonb_array_elements_text(booking_ids));
end
$$;

-- Sets the players (player ids, possibly none) and note (trimmed; blank is none) of every
-- booking in `booking_ids`, replacing what they had.
create function set_booking_players(owner_id bigint, booking_ids jsonb, players jsonb, note text)
returns void
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  ids bigint[];
begin
  perform require_owner(owner_id);
  if jsonb_typeof(coalesce(players, '[]')) <> 'array' then
    raise exception 'players must be a list' using errcode = 'invalid_parameter_value';
  end if;
  select array_agg(c.id) into ids from changeable_bookings(booking_ids) c;

  update booking b set note = nullif(btrim(set_booking_players.note), '') where b.id = any(ids);
  delete from booking_player bp where bp.booking_id = any(ids);
  insert into booking_player (booking_id, player_id)
  select b, p.id
  from unnest(ids) b cross join (select distinct value::bigint as id from jsonb_array_elements_text(coalesce(players, '[]'))) p;
end
$$;

-- Calls off every booking in `booking_ids`: each is marked called off and nothing else
-- about it changes, so its players, payer and note stay on record. It leaves every
-- member's list, and its slot is free to record again. Refused as changeable_bookings says.
create function call_off(owner_id bigint, booking_ids jsonb) returns void
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  perform require_owner(owner_id);
  update booking b set called_off_at = london_now()
  where b.id in (select c.id from changeable_bookings(booking_ids) c);
end
$$;

-- Deleting a player takes them off bookings that haven't started and leaves started
-- ones as they were, and a payer stays the payer. A player still named on a booking is
-- kept, marked deleted, until housekeep() clears that booking; one named nowhere goes.
-- A deleted player is out of the list and can't be saved, chosen or made the payer.
alter table player add column deleted_at timestamp;

alter table booking drop constraint booking_paid_by_fkey,
  add constraint booking_paid_by_fkey foreign key (paid_by) references player;
alter table booking_player drop constraint booking_player_player_id_fkey,
  add constraint booking_player_player_id_fkey foreign key (player_id) references player;

-- Refuses a deleted player on a booking or as its payer with 55000, naming them, e.g.
-- "Anna has been deleted from your players.", since a form open since may still offer
-- them. The trigger's argument names the column holding the player.
create function refuse_deleted_player() returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  gone text;
begin
  select p.name into gone from player p
  where p.id = (to_jsonb(new)->>tg_argv[0])::bigint and p.deleted_at is not null;
  if found then
    raise exception '% has been deleted from your players.', gone using errcode = 'object_not_in_prerequisite_state';
  end if;
  return new;
end
$$;
create trigger booking_player_not_deleted before insert or update on booking_player
  for each row execute function refuse_deleted_player('player_id');
create trigger booking_payer_not_deleted before insert or update of paid_by on booking
  for each row when (new.paid_by is not null) execute function refuse_deleted_player('paid_by');

-- Players still named on a booking, as a player or the payer.
create function player_in_use(player_id bigint) returns boolean
language sql stable
set search_path = public, pg_catalog
as $$
  select exists (select from booking_player bp where bp.player_id = player_in_use.player_id)
      or exists (select from booking b where b.paid_by = player_in_use.player_id)
$$;

create or replace function delete_player(owner_id bigint, player_id bigint) returns void
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  perform require_owner(owner_id);
  delete from booking_player bp using booking b
  where bp.player_id = delete_player.player_id and b.id = bp.booking_id
    and b.date + make_interval(hours => b.hour) > london_now();
  if player_in_use(player_id) then
    update player p set deleted_at = london_now() where p.id = player_id and p.deleted_at is null;
  else
    delete from player p where p.id = player_id;
  end if;
end
$$;

create or replace function save_player(owner_id bigint, player_id bigint, name text, email text) returns jsonb
language plpgsql
set search_path = public, pg_catalog
as $$
declare
  saved player;
  address text := nullif(btrim(email), '');
begin
  perform require_owner(owner_id);
  if player_id is null then
    insert into player (name, email) values (btrim(save_player.name), address) returning * into saved;
  else
    update player p set name = btrim(save_player.name), email = address
    where p.id = player_id and p.deleted_at is null returning * into saved;
    if not found then
      return null;
    end if;
  end if;
  return to_jsonb(saved) - 'created_at' - 'deleted_at';
end
$$;

create or replace function list_players(owner_id bigint) returns jsonb
language plpgsql stable
set search_path = public, pg_catalog
as $$
begin
  perform require_owner(owner_id);
  return coalesce((
    select jsonb_agg(to_jsonb(p) - 'created_at' - 'deleted_at' order by lower(p.name), p.id)
    from player p where p.deleted_at is null
  ), '[]');
end
$$;

-- As before, plus: bookings go 30 days after their hour starts, called off or not, and
-- then deleted players no booking names any more.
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
$$;
