// The Bookings tab: pure helpers, so `deno test` covers them. The owner's player list
// lives here; the server refuses the same bad names and addresses (players migration).

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// The add or edit form's fields as a request body, {player: {name, email}}, or {error}.
export function playerForm(name, email) {
  const player = { name: name.trim(), email: email.trim() || null };
  if (!player.name) return { error: "Give the player a name." };
  if (player.email && !EMAIL.test(player.email)) return { error: `"${player.email}" isn't an email address.` };
  return { player };
}
