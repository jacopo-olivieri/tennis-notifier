from urllib.parse import parse_qs, urlsplit

from scripts.google_auth import SCOPES, auth_url, describe_check, missing_scopes, sheet_id


def test_the_consent_url_asks_for_both_scopes_offline_with_pkce():
    url = urlsplit(auth_url("client.apps.googleusercontent.com", "http://127.0.0.1:5000/", "st", "chal"))
    query = {k: v[0] for k, v in parse_qs(url.query).items()}

    assert f"{url.scheme}://{url.netloc}{url.path}" == "https://accounts.google.com/o/oauth2/v2/auth"
    assert query == {
        "client_id": "client.apps.googleusercontent.com",
        "redirect_uri": "http://127.0.0.1:5000/",
        "response_type": "code",
        "scope": "https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/spreadsheets",
        "access_type": "offline",
        "prompt": "consent",
        "state": "st",
        "code_challenge": "chal",
        "code_challenge_method": "S256",
    }


def test_the_consent_url_suggests_the_account_when_given():
    url = auth_url("client.apps.googleusercontent.com", "http://127.0.0.1:5000/", "st", "chal", "owner@example.com")

    assert parse_qs(urlsplit(url).query)["login_hint"] == ["owner@example.com"]


def test_scopes_unticked_on_the_consent_screen_are_missing():
    assert missing_scopes(" ".join(SCOPES)) == []
    assert missing_scopes("https://www.googleapis.com/auth/spreadsheets") == [
        "https://www.googleapis.com/auth/calendar.app.created"
    ]


def test_the_sheet_id_comes_from_its_address_or_is_pasted_alone():
    sheet = "1AbC-dEf_123456789012345678901234567890"
    assert sheet_id(f"https://docs.google.com/spreadsheets/d/{sheet}/edit?gid=0#gid=0") == sheet
    assert sheet_id(f"  {sheet}\n") == sheet
    assert sheet_id("https://example.com/not-a-sheet") is None


def test_the_check_report_names_what_was_found_and_what_is_missing():
    report = {
        "access": "granted",
        "calendar": {"reachable": True, "name": "Tennis"},
        "sheet": {"where": "the bookings table on 2026", "found": ["date", "time"], "missing": ["cost", "Bob"]},
    }

    assert describe_check(report) == ([
        "✓ The tennis calendar answers: Tennis",
        "✓ Found the bookings table on 2026, with columns: date, time",
        "✗ Missing columns: cost, Bob",
    ], False)


def test_a_complete_check_passes():
    report = {
        "access": "granted",
        "calendar": {"reachable": True, "name": "Tennis"},
        "sheet": {"where": "the bookings table on 2026", "found": ["date"], "missing": []},
    }

    assert describe_check(report) == ([
        "✓ The tennis calendar answers: Tennis",
        "✓ Found the bookings table on 2026, with columns: date",
    ], True)


def test_revoked_access_says_how_to_re_authorise():
    report = {"access": "revoked", "error": "invalid_grant: Token has been expired or revoked."}

    assert describe_check(report) == ([
        "✗ Google access revoked: invalid_grant: Token has been expired or revoked.",
        "  Run: scripts/google.sh reauth",
    ], False)


def test_a_refusal_or_no_report_is_a_failure():
    assert describe_check({"error": "owner_only"}) == (["✗ The check was refused: owner_only"], False)
    assert describe_check(None) == (["✗ The check gave no report. Is the api function deployed?"], False)
