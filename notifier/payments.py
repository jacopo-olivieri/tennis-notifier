"""Noticing a paid hold: the scan job asks the payment provider's status lookup about each hold awaiting payment and confirms the ones it reports paid, as "I've paid" would. Stdlib only."""

import json
import time
import urllib.error
import urllib.parse
import urllib.request

from notifier.scraper import REQUEST_GAP, UA
from notifier.supabase import rpc

STATUS_URL = "https://pay.camden.heycentric.io/api/v1/portal/payments/external/{}/status"


def is_paid(status, body):
    """Whether the status lookup's answer (HTTP status, raw body) says the hold's basket is paid.

    Only 200 {"status": "COMPLETED"} counts, as recorded after the first real payment.
    Before payment it answers 404; what it says for an expired, unpaid link is unknown,
    so anything else reads as unpaid.
    """
    if status != 200:
        return False
    try:
        answer = json.loads(body)
    except ValueError:
        return False
    return isinstance(answer, dict) and answer.get("status") == "COMPLETED"


def look_up(camden_ref):
    """Ask the status lookup about a booking number, with no session. Returns (HTTP status, raw body).

    An HTTP error status is an answer (404 before payment); trouble reaching it raises.
    """
    request = urllib.request.Request(STATUS_URL.format(urllib.parse.quote(camden_ref, safe="")),
                                     headers={"User-Agent": UA, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=20) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read() if e.fp else b""


def confirm_paid_holds():
    """Confirm each hold awaiting payment that the status lookup reports paid, as "I've paid" would.

    Asks nothing when no hold awaits payment. A lookup that fails or says anything but paid
    changes nothing; any trouble is only printed, so it never affects the scan or its ping.
    """
    try:
        holds = rpc("holds_awaiting_payment")
    except Exception as e:  # noqa: BLE001 - anything at all must leave the scan alone
        print(f"payment check failed: {type(e).__name__}: {e}")
        return
    for i, hold in enumerate(holds):
        if i:
            time.sleep(REQUEST_GAP)
        try:
            status, body = look_up(hold["camden_ref"])
        except Exception as e:  # noqa: BLE001
            print(f"hold {hold['id']}: payment lookup failed: {type(e).__name__}: {e}")
            continue
        if not is_paid(status, body):
            print(f"hold {hold['id']}: not paid ({status})")
            continue
        try:
            bookings_made = rpc("confirm_hold", owner_id=hold["owner_id"], hold_id=hold["id"])
        except Exception as e:  # noqa: BLE001 - e.g. dismissed since it was listed
            print(f"hold {hold['id']}: paid, but confirming it failed: {type(e).__name__}: {e}")
            continue
        print(f"hold {hold['id']}: paid, {bookings_made} bookings made")
