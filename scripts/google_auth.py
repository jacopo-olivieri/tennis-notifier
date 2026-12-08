"""The owner's side of Google access, run on their Mac by scripts/google.sh.

Standard library only. Credentials come in through the environment (GOOGLE_CLIENT_ID,
GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_CALENDAR_ID), never the command line;
GOOGLE_ACCOUNT, if set, is the account the consent page suggests. Results go to stdout for the wizard; messages go to stderr.

  consent               run the consent flow in the browser; prints JSON with the refresh token
  calendar              prints the tennis calendar's id, creating the calendar if needed
  calendar-invite-self EMAIL  puts a test event on the tennis calendar with EMAIL as guest; prints its id
  delete-event ID       deletes that test event
  report                describes the owner-only check's JSON (GET /google) read from stdin
"""

import base64
import hashlib
import http.server
import json
import os
import re
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import date, timedelta

# The narrowest scopes that work: events on calendars this app created (the tennis calendar,
# not the owner's main one), and the owner's spreadsheets. drive.file would be narrower for the
# sheet, but it only reaches files opened through Google's file picker.
SCOPES = [
    "https://www.googleapis.com/auth/calendar.app.created",
    "https://www.googleapis.com/auth/spreadsheets",
]
CALENDAR_NAME = "Tennis"
CALENDAR_API = "https://www.googleapis.com/calendar/v3"


def auth_url(client_id, redirect_uri, state, code_challenge, account=None):
    """The consent page, asking for a refresh token (offline, prompt=consent) with PKCE.
    `account` is suggested to Google, for a browser signed in to several accounts."""
    fields = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    if account:
        fields["login_hint"] = account
    return f"https://accounts.google.com/o/oauth2/v2/auth?{urllib.parse.urlencode(fields)}"


def missing_scopes(granted):
    """The scopes the owner left unticked: Google's consent screen lets them untick any."""
    have = set(granted.split())
    return [s for s in SCOPES if s not in have]


def sheet_id(text):
    """The spreadsheet id from its address, or the id pasted alone; None if it's neither."""
    text = text.strip()
    match = re.search(r"/spreadsheets/d/([A-Za-z0-9_-]+)", text)
    if match:
        return match.group(1)
    return text if re.fullmatch(r"[A-Za-z0-9_-]{25,}", text) else None


def _post_form(url, fields):
    return _request("POST", url, body=urllib.parse.urlencode(fields).encode(),
                    headers={"Content-Type": "application/x-www-form-urlencoded"})


def _request(method, url, body=None, headers=None):
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"error": raw.decode(errors="replace")[:200]}


def _env(name):
    value = os.environ.get(name, "")
    if not value:
        sys.exit(f"{name} isn't set.")
    return value


def consent():
    """Runs the desktop-app loopback flow and prints {refresh_token, refresh_token_expires_in}."""
    client_id, client_secret = _env("GOOGLE_CLIENT_ID"), _env("GOOGLE_CLIENT_SECRET")
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(16)
    received = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.path).query))
            if query.get("state") != state:
                self.send_response(400)
                self.end_headers()
                return
            received.update(query)
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            done = "Done. Go back to the terminal." if "code" in query else "Not granted. Go back to the terminal."
            self.wfile.write(f"<p style='font: 18px system-ui'>{done}</p>".encode())

        def log_message(self, *args):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    redirect_uri = f"http://127.0.0.1:{server.server_port}/"
    url = auth_url(client_id, redirect_uri, state, challenge, os.environ.get("GOOGLE_ACCOUNT"))
    print(f"Opening Google's consent page. If no browser opens, visit:\n{url}\n", file=sys.stderr)
    webbrowser.open(url)
    while not received:
        server.handle_request()
    server.server_close()

    if "code" not in received:
        sys.exit(f"Google didn't grant access: {received.get('error', 'no code')}.")
    status, token = _post_form("https://oauth2.googleapis.com/token", {
        "client_id": client_id,
        "client_secret": client_secret,
        "code": received["code"],
        "code_verifier": verifier,
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
    })
    if status != 200 or "refresh_token" not in token:
        sys.exit(f"Google refused the code: {token.get('error_description') or token.get('error') or status}.")
    missing = missing_scopes(token.get("scope", ""))
    if missing:
        sys.exit("These permissions were left unticked; run it again and tick every box:\n  " + "\n  ".join(missing))
    print(json.dumps({
        "refresh_token": token["refresh_token"],
        # Absent (or 0) once the project is "In production"; 604800 means it's still in "Testing".
        "refresh_token_expires_in": token.get("refresh_token_expires_in"),
    }))


def _access_token():
    status, token = _post_form("https://oauth2.googleapis.com/token", {
        "client_id": _env("GOOGLE_CLIENT_ID"),
        "client_secret": _env("GOOGLE_CLIENT_SECRET"),
        "refresh_token": _env("GOOGLE_REFRESH_TOKEN"),
        "grant_type": "refresh_token",
    })
    if status != 200:
        sys.exit(f"Google refused the refresh token: {token.get('error_description') or token.get('error')}.")
    return token["access_token"]


def _calendar(method, path, body=None):
    headers = {"Authorization": f"Bearer {_access_token()}", "Content-Type": "application/json"}
    data = json.dumps(body).encode() if body is not None else None
    return _request(method, f"{CALENDAR_API}{path}", body=data, headers=headers)


def calendar():
    """Prints the tennis calendar's id: the saved one if it still answers, else a new calendar.
    Only calendars this app created are reachable, so the saved id is how it's found again."""
    saved = os.environ.get("GOOGLE_CALENDAR_ID", "")
    if saved:
        status, _ = _calendar("GET", f"/calendars/{urllib.parse.quote(saved)}")
        if status == 200:
            print(saved)
            return
        print(f"The saved calendar answered {status}; making a new one.", file=sys.stderr)
    status, made = _calendar("POST", "/calendars", {"summary": CALENDAR_NAME, "timeZone": "Europe/London"})
    if status != 200:
        sys.exit(f"Couldn't create the calendar: {status} {made}.")
    print(made["id"])


def calendar_invite_self(email):
    """A test event tomorrow 12:00-13:00 London with `email` as guest, sent the way bookings' calendar invites will be."""
    day = (date.today() + timedelta(days=1)).isoformat()
    event = {
        "summary": "Tennis notifier test: delete me",
        "start": {"dateTime": f"{day}T12:00:00", "timeZone": "Europe/London"},
        "end": {"dateTime": f"{day}T13:00:00", "timeZone": "Europe/London"},
        "attendees": [{"email": email}],
    }
    calendar_id = urllib.parse.quote(_env("GOOGLE_CALENDAR_ID"))
    status, made = _calendar("POST", f"/calendars/{calendar_id}/events?sendUpdates=all", event)
    if status != 200:
        sys.exit(f"Couldn't create the test event: {status} {made}.")
    print(made["id"])


def delete_event(event_id):
    calendar_id = urllib.parse.quote(_env("GOOGLE_CALENDAR_ID"))
    status, body = _calendar("DELETE", f"/calendars/{calendar_id}/events/{urllib.parse.quote(event_id)}?sendUpdates=all")
    if status not in (200, 204, 410):
        sys.exit(f"Couldn't delete the test event: {status} {body}.")


def describe_check(report):
    """The lines describing GET /google's report (GoogleCheck in google.ts), and whether everything is in place."""
    if not isinstance(report, dict):
        return ["✗ The check gave no report. Is the api function deployed?"], False
    if "access" not in report:
        return [f"✗ The check was refused: {report.get('error')}"], False
    if report["access"] != "granted":
        lines = [f"✗ Google access {report['access']}: {report['error']}"]
        if report["access"] == "revoked":
            lines.append("  Run: scripts/google.sh reauth")
        return lines, False
    lines, ok = [], True
    calendar_check = report["calendar"]
    if calendar_check["reachable"]:
        lines.append(f"✓ The tennis calendar answers: {calendar_check['name']}")
    else:
        lines.append(f"✗ The tennis calendar does not answer: {calendar_check['error']}")
        ok = False
    sheet = report["sheet"]
    if "error" in sheet:
        lines.append(f"✗ The sheet: {sheet['error']}")
        ok = False
    else:
        lines.append(f"✓ Found {sheet['where']}, with columns: {', '.join(sheet['found']) or 'none'}")
        if sheet["missing"]:
            lines.append(f"✗ Missing columns: {', '.join(sheet['missing'])}")
            ok = False
    return lines, ok


def report():
    try:
        parsed = json.load(sys.stdin)
    except ValueError:
        parsed = None
    lines, ok = describe_check(parsed)
    for line in lines:
        print(f"  {line}")
    sys.exit(0 if ok else 1)


def main(argv):
    commands = {"consent": consent, "calendar": calendar, "calendar-invite-self": calendar_invite_self, "delete-event": delete_event,
                "report": report}
    if not argv or argv[0] not in commands:
        sys.exit(__doc__)
    commands[argv[0]](*argv[1:])


if __name__ == "__main__":
    main(sys.argv[1:])
