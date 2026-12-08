# 01: Players address book

**What to build:** the owner keeps a list of Players, each with a name and an optional email address, in a new Bookings tab. Only the owner can see or change the list. Spec: [bookings spec](../spec.md), Data model (`player`), SQL functions (`save_player`, `delete_player`, `list_players`), Edge Function API (players), User Stories 1, 3, 5 and 7.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The owner can add a player with a name and an optional email address, rename one, change or clear the address, and delete one
- [x] Every player function refuses anyone but the owner with SQLSTATE 42501, which the API returns as 403
- [x] No response to a non-owner ever contains a player's email address
- [x] The site has a Bookings tab; for the owner it shows the player list with add, edit and delete
- [x] SQL tests cover saving, editing, deleting, an empty email, and the non-owner refusals

## Comments

**2026-12-08:** Implemented. Still to do by hand:
1. Apply `supabase/migrations/20261208000000_players.sql` in the Supabase SQL editor.
2. Redeploy the function: `npx supabase functions deploy api --project-ref <ref> --no-verify-jwt`. CORS now allows PATCH.
3. Push main so Pages publishes `site/`.

- **SQL** (new migration, with 21 tests in `tests/db/test_players.py`):
  - `player(id, name, email null, created_at)`, RLS on with no policies, like every table.
  - `save_player(owner_id, player_id, name, email)` adds a player when `player_id` is null and otherwise replaces their name and address. It returns null for a player that's gone. Both values are trimmed. A blank address is stored as none. A blank name, or an address that isn't one, is refused with SQLSTATE 23514.
  - `delete_player` and `list_players` (sorted by name, ignoring case). All three refuse anyone but the owner with 42501, so no member's response can carry an email address.
  - Deleting a player doesn't yet touch bookings: there are none until ticket 02, and ticket 03 takes them off upcoming ones.
- **Edge Function:** `GET /players`, `POST /players`, `PATCH /players/:id` (404 if gone) and `DELETE /players/:id`. The owner routes now turn SQLSTATE 22…/23… into 400.
- **Site:** a Bookings tab for every member. It shows "Upcoming bookings" (empty until ticket 02). The owner also gets a Players card with add, inline edit and delete. `site/bookings.js` checks the form before sending, with 4 `deno test`s.
- Checked in a browser against a stub API: add, a refused address, edit, clearing an address, delete, and a member's view showing no player list.
- **From the review:**
  - Fixed: a non-owner sending a malformed body to `POST`/`PATCH /players` got 400, not 403. A bad body now reaches `save_player` without a name, and its owner check comes first. Also fixed: test sections, the removed-owner-id case, a duplicated player JSON shape, and a repeated blank form in `app.js`. Ticket 05 now says that saving or deleting a player must mark the sync dirty.
  - Left:
    - The email pattern lives in both the migration and `bookings.js`: the server is the rule, and the site only gives a friendlier message.
    - `asOwner` acts may return their own Response (for the 404).
    - Two players can share a first name, which will clash when ticket 06 matches sheet columns by first name.

**2026-12-08:** Live. The owner ran the migration in the SQL editor. `api` was redeployed: an unsigned `GET /players` and `DELETE /players/1` get 401 `signed_out`, and CORS allows PATCH. Main was pushed so Pages publishes the Bookings tab.
