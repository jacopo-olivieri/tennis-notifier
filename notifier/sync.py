"""Retrying calendar invites and sheet lines: when a booking change hasn't reached Google, the scan job asks the Edge Function to send it again. Stdlib only."""

import json
import os
import urllib.request

from notifier.supabase import rpc


def retry_sync():
    """Ask the Edge Function's POST /sync to send pending changes, only when there are some.

    sync_pending() is a cheap SQL check, so the Edge Function isn't woken at every scan.
    Any trouble is only printed: Google's problems never affect the scan or its ping.
    """
    try:
        if not rpc("sync_pending"):
            return
        request = urllib.request.Request(
            f"{os.environ['SUPABASE_URL'].rstrip('/')}/functions/v1/api/sync",
            data=b"{}",
            headers={"Content-Type": "application/json", "X-Sync-Secret": os.environ["SYNC_SECRET"]},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=120) as resp:
            print("sync retry:", json.loads(resp.read()))
    except Exception as e:  # noqa: BLE001 - anything at all must leave the scan alone
        print(f"sync retry failed: {type(e).__name__}: {e}")
