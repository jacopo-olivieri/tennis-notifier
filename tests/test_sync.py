import urllib.error

from notifier import scan, sync


def test_nothing_pending_wakes_nothing(monkeypatch):
    requests = []
    monkeypatch.setattr(sync, "rpc", lambda fn, **_: False)
    monkeypatch.setattr(sync.urllib.request, "urlopen", lambda *a, **k: requests.append(a))

    sync.retry_sync()

    assert requests == []


def test_a_pending_change_asks_the_edge_function_to_retry_with_the_shared_secret(monkeypatch):
    requests = []

    class Reply:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def read(self):
            return b'{"calendar": "synced"}'

    monkeypatch.setenv("SUPABASE_URL", "https://abc.supabase.co/")
    monkeypatch.setenv("SYNC_SECRET", "s3cret")
    monkeypatch.setattr(sync, "rpc", lambda fn, **_: fn == "sync_pending")
    monkeypatch.setattr(sync.urllib.request, "urlopen", lambda req, timeout: requests.append(req) or Reply())

    sync.retry_sync()

    [req] = requests
    assert (req.get_method(), req.full_url) == ("POST", "https://abc.supabase.co/functions/v1/api/sync")
    assert req.get_header("X-sync-secret") == "s3cret"


def test_trouble_reaching_the_edge_function_or_the_database_is_only_printed(monkeypatch, capsys):
    def refuse(*_, **__):
        raise urllib.error.HTTPError("u", 500, "Internal Server Error", {}, None)

    monkeypatch.setenv("SUPABASE_URL", "https://abc.supabase.co")
    monkeypatch.setenv("SYNC_SECRET", "s3cret")
    monkeypatch.setattr(sync, "rpc", lambda fn, **_: True)
    monkeypatch.setattr(sync.urllib.request, "urlopen", refuse)
    sync.retry_sync()

    monkeypatch.setattr(sync, "rpc", refuse)
    sync.retry_sync()

    assert capsys.readouterr().out.count("sync retry failed") == 2


def test_the_scan_pings_then_notices_payment_then_retries_google(monkeypatch):
    order = []
    monkeypatch.setattr(scan, "rpc", lambda fn, **_: False if fn == "release_claim_held" else
                        {"all_complete": True, "messages": [], "failed": []} if fn == "record_scan" else None)
    monkeypatch.setattr(scan, "scan_court", lambda court: {"weeks": 5, "slots": []})
    monkeypatch.setattr(scan, "send_heads_up", lambda: [])
    monkeypatch.setattr(scan.time, "sleep", lambda _: None)
    monkeypatch.setattr(scan, "ping", lambda check: order.append("ping"))
    monkeypatch.setattr(scan, "confirm_paid_holds", lambda: order.append("payments"))
    monkeypatch.setattr(scan, "retry_sync", lambda: order.append("retry"))

    scan.main()

    assert order == ["ping", "payments", "retry"]


def test_a_release_night_still_notices_payment_and_retries_google(monkeypatch):
    order = []
    monkeypatch.setattr(scan, "rpc", lambda fn, **_: fn == "release_claim_held")
    monkeypatch.setattr(scan, "confirm_paid_holds", lambda: order.append("payments"))
    monkeypatch.setattr(scan, "retry_sync", lambda: order.append("retry"))

    scan.main()

    assert order == ["payments", "retry"]
