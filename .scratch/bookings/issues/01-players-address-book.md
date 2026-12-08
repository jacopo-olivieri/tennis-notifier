# 01: Players address book

**What to build:** the owner keeps a list of Players, each with a name and an optional email address, in a new Bookings tab. Only the owner can see or change the list. Spec: [bookings spec](../spec.md), Data model (`player`), SQL functions (`save_player`, `delete_player`, `list_players`), Edge Function API (players), User Stories 1, 3, 5 and 7.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The owner can add a player with a name and an optional email address, rename one, change or clear the address, and delete one
- [ ] Every player function refuses anyone but the owner with SQLSTATE 42501, which the API returns as 403
- [ ] No response to a non-owner ever contains a player's email address
- [ ] The site has a Bookings tab; for the owner it shows the player list with add, edit and delete
- [ ] SQL tests cover saving, editing, deleting, an empty email, and the non-owner refusals
