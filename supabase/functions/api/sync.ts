// Keeping a target ("calendar" or "sheet") in step with the bookings: a run, its retries,
// the count of failures and the owner's stuck notice. The SQL functions hold the marks.

import type { GoogleConfig } from "./google.ts";

// A Google failure; `revoked` when only re-authorising can fix it.
export class GoogleTrouble extends Error {
  constructor(message: string, readonly revoked = false) {
    super(message);
  }
}

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
export type SyncOutcome = "idle" | "synced" | "pending" | "failed";

// Sends whatever is pending for `target` ("calendar" or "sheet") to Google: "idle" when
// nothing was (or another run is under way), "synced", "pending" when bookings kept
// changing for 3 runs in a row, "failed" when Google couldn't be reached. `start` begins a
// run (its SQL start function), returning null when there's none to make. A failure is
// counted, and the owner is told once it is stuck (`notify` sends mark_sync_failed's
// message and says whether it went; if not, the next failure tries again). Never throws
// for Google trouble; the booking it follows is already saved.
export async function syncTarget(
  target: "calendar" | "sheet",
  rpc: Rpc,
  notify: (chatId: number, text: string) => Promise<boolean>,
  start: () => Promise<{ as_of: number; apply: () => Promise<void> } | null>,
  config: GoogleConfig,
): Promise<SyncOutcome> {
  for (let round = 0; round < 3; round++) {
    const run = await start();
    if (!run) return round ? "synced" : "idle";
    try {
      if (Object.values(config).some((v) => !v)) throw new GoogleTrouble("Google isn't set up yet: run scripts/google.sh.");
      await run.apply();
    } catch (e) {
      const trouble = e instanceof GoogleTrouble ? e : new GoogleTrouble(String((e as Error)?.message ?? e));
      const notice = await rpc("mark_sync_failed", {
        target, error: trouble.message, revoked: trouble.revoked,
      }) as { chat_id: number; text: string } | null;
      if (notice && !await notify(notice.chat_id, notice.text)) await rpc("notice_unsent", { target });
      return "failed";
    }
    if (await rpc("mark_synced", { target, as_of: run.as_of })) return "synced";
  }
  return "pending";
}
