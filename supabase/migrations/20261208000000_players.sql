-- Players: the owner's address book of people who play in bookings, each with a name
-- and an optional email address for calendar invites. Players are separate from
-- members. Only the owner can see or change the list: every function here refuses
-- anyone else with SQLSTATE 42501, so no email address reaches a member.

create table player (
  id bigint generated always as identity primary key,
  name text not null check (name <> ''),
  email text check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  created_at timestamp not null default london_now()
);
alter table player enable row level security;

-- Adds a player when `player_id` is null, otherwise replaces that player's name and
-- email. Both are trimmed. A missing or blank name, or an address that isn't one, is
-- refused (23502, 23514); a blank address is stored as none. Returns the player as
-- {"id", "name", "email"}, or null when there is no player `player_id`.
-- The owner check comes first, so anyone else gets 42501 whatever they send.
create function save_player(owner_id bigint, player_id bigint, name text, email text) returns jsonb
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
    where p.id = player_id returning * into saved;
    if not found then
      return null;
    end if;
  end if;
  return to_jsonb(saved) - 'created_at';
end
$$;

-- Deleting a player who isn't there does nothing.
create function delete_player(owner_id bigint, player_id bigint) returns void
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  perform require_owner(owner_id);
  delete from player p where p.id = player_id;
end
$$;

-- Every player, by name.
create function list_players(owner_id bigint) returns jsonb
language plpgsql stable
set search_path = public, pg_catalog
as $$
begin
  perform require_owner(owner_id);
  return coalesce((
    select jsonb_agg(to_jsonb(p) - 'created_at' order by lower(p.name), p.id)
    from player p
  ), '[]');
end
$$;
