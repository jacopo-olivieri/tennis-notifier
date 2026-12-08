import { assertEquals } from "jsr:@std/assert@1";
import { playerForm } from "./bookings.js";

Deno.test("a player form becomes a trimmed name and address", () => {
  assertEquals(playerForm(" Anna ", " anna@example.com "), { player: { name: "Anna", email: "anna@example.com" } });
});

Deno.test("a blank address means a player without one", () => {
  assertEquals(playerForm("Anna", "  "), { player: { name: "Anna", email: null } });
});

Deno.test("a player needs a name", () => {
  assertEquals(playerForm("  ", "anna@example.com"), { error: "Give the player a name." });
});

Deno.test("an address that isn't one is caught before it's sent", () => {
  for (const email of ["anna", "anna@example", "anna smith@example.com"]) {
    assertEquals(playerForm("Anna", email), { error: `"${email}" isn't an email address.` });
  }
});
