import io
import urllib.error
from pathlib import Path

import pytest

from notifier import payments

COMPLETED = (Path(__file__).parent.parent / "docs/research/sample_payment_status_completed.json").read_bytes()


def test_the_recorded_answer_for_a_paid_booking_reads_as_paid():
    assert payments.is_paid(200, COMPLETED) is True


@pytest.mark.parametrize("status, body", [
    (404, b'{"message":"payment-not-found"}'),  # before payment, as recorded in ticket 11
    (200, b'{"status":"PENDING"}'),
    (200, b'{"status":"completed"}'),
    (200, b'{"state":"COMPLETED"}'),
    (200, b'["COMPLETED"]'),
    (200, b"<html>Service unavailable</html>"),
    (200, b""),
    (500, COMPLETED),
])
def test_anything_but_a_completed_payment_reads_as_unpaid(status, body):
    assert payments.is_paid(status, body) is False


class Reply:
    def __init__(self, status, body):
        self.status, self.body = status, body

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def read(self):
        return self.body


def fake_lookup(monkeypatch, answers):
    """Fake the status lookup: answers maps a booking number to (status, body) or an exception."""
    asked = []

    def urlopen(req, timeout):
        asked.append(req)
        ref = req.full_url.rsplit("/", 2)[-2]
        answer = answers[ref]
        if isinstance(answer, Exception):
            raise answer
        status, body = answer
        if status >= 400:
            raise urllib.error.HTTPError(req.full_url, status, "error", {}, io.BytesIO(body))
        return Reply(status, body)

    monkeypatch.setattr(payments.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(payments.time, "sleep", lambda _: None)
    return asked


def fake_rpc(monkeypatch, awaiting):
    """Fake the SQL functions: holds_awaiting_payment gives `awaiting`; confirm_hold calls are kept."""
    confirmed = []

    def rpc(fn, **params):
        if fn == "holds_awaiting_payment":
            return awaiting
        assert fn == "confirm_hold"
        confirmed.append(params)
        return 1

    monkeypatch.setattr(payments, "rpc", rpc)
    return confirmed


def test_no_hold_awaiting_payment_asks_the_payment_provider_nothing(monkeypatch):
    asked = fake_lookup(monkeypatch, {})
    fake_rpc(monkeypatch, [])

    payments.confirm_paid_holds()

    assert asked == []


def test_a_hold_reported_paid_is_confirmed_as_the_owner_and_an_unpaid_one_is_left(monkeypatch):
    asked = fake_lookup(monkeypatch, {"540675": (200, COMPLETED), "540676": (404, b'{"message":"payment-not-found"}')})
    confirmed = fake_rpc(monkeypatch, [{"id": 7, "camden_ref": "540675", "owner_id": 1},
                                       {"id": 8, "camden_ref": "540676", "owner_id": 1}])

    payments.confirm_paid_holds()

    assert confirmed == [{"owner_id": 1, "hold_id": 7}]
    assert [(r.get_method(), r.full_url) for r in asked] == [
        ("GET", "https://pay.camden.heycentric.io/api/v1/portal/payments/external/540675/status"),
        ("GET", "https://pay.camden.heycentric.io/api/v1/portal/payments/external/540676/status"),
    ]


def test_a_lookup_that_fails_changes_nothing_and_the_next_hold_is_still_asked_about(monkeypatch, capsys):
    fake_lookup(monkeypatch, {"1": urllib.error.URLError("timed out"), "2": (500, b"oops"), "3": (200, COMPLETED)})
    confirmed = fake_rpc(monkeypatch, [{"id": n, "camden_ref": str(n), "owner_id": 1} for n in (1, 2, 3)])

    payments.confirm_paid_holds()

    assert confirmed == [{"owner_id": 1, "hold_id": 3}]
    assert "payment lookup failed" in capsys.readouterr().out


def test_trouble_with_the_database_is_only_printed(monkeypatch, capsys):
    fake_lookup(monkeypatch, {"1": (200, COMPLETED)})

    def refuse(fn, **_):
        if fn == "holds_awaiting_payment":
            return [{"id": 1, "camden_ref": "1", "owner_id": 1}]
        raise urllib.error.HTTPError("u", 400, "Bad Request", {}, None)  # e.g. a hold dismissed meanwhile

    monkeypatch.setattr(payments, "rpc", refuse)
    payments.confirm_paid_holds()

    def down(fn, **_):
        raise OSError("down")

    monkeypatch.setattr(payments, "rpc", down)
    payments.confirm_paid_holds()

    assert capsys.readouterr().out.count("failed") == 2
