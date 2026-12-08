from tests.db.test_bookings import THU_15_OCT, record, slot
from tests.db.test_invites_and_members import owner
from tests.db.test_players import add


def lines(db):
    return db.call("sheet_lines")


def shape(line):
    return (line["date"], line["hour"], line["court"], line["paid_by"], line["players"], line["amount"])


# --- the lines the bookings call for -----------------------------------------------


def test_each_booking_is_one_line_with_its_court_payer_and_players(db):
    o = owner(db)
    anna, bob = add(db, o, "Anna Rossi")["id"], add(db, o, "Bob")["id"]

    record(db, o, [slot(3, THU_15_OCT, 15), slot(2, THU_15_OCT, 15)], [bob, anna], paid_by=anna)
    record(db, o, [slot(1, THU_15_OCT, 16)], [bob])

    assert [shape(l) for l in lines(db)] == [
        ("2026-10-15", 15, 2, "Anna Rossi", ["Anna Rossi", "Bob"], None),
        ("2026-10-15", 15, 3, "Anna Rossi", ["Anna Rossi", "Bob"], None),
        ("2026-10-15", 16, 1, "Jacopo", ["Bob"], None),  # the owner paid: their first name
    ]
    assert len({l["booking_id"] for l in lines(db)}) == 3


def test_a_line_carries_the_amount_only_when_the_system_saw_it(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])
    db.conn.execute("update booking set amount = 9.90 where court = 2")

    assert [(l["court"], l["amount"]) for l in lines(db)] == [(2, 9.9), (3, None)]


def test_called_off_bookings_have_no_line_and_ended_ones_only_until_written(db):
    o = owner(db)
    record(db, o, [slot(1, THU_15_OCT, 10), slot(2, THU_15_OCT, 10), slot(3, THU_15_OCT, 10)])
    db.call("call_off", o, [db.one("select id from booking where court = 3")])
    db.call("record_sheet_sync", [written(db, 1)], [], [])

    db.at("2026-10-15 11:00")

    assert [l["court"] for l in lines(db)] == [2]  # court 1 was written before it ended


def written(db, court, **fields):
    """A line as record_sheet_sync takes it, for the booking on `court`."""
    booking = db.one("select id from booking where court = %s and called_off_at is null", [court])
    return {"id": None, "booking_id": booking, "date": "2026-10-15", "hour": 15, "court": court,
            "paid_by": "Jacopo", "cost_written": None, "content_hash": "h1", **fields}


# --- a run ----------------------------------------------------------------------------


def start(db):
    return db.call("start_sheet_sync")


def synced(db, run):
    return db.call("mark_synced", "sheet", run["as_of"])


def failed(db, error="503 Backend Error", revoked=False):
    return db.call("mark_sync_failed", "sheet", error, revoked)


def sheet_state(db, owner_id):
    return db.call("member_state", owner_id)["sheet"]


def test_a_run_starts_only_when_something_is_pending_and_hands_over_what_it_needs(db):
    o = owner(db)
    synced(db, start(db))  # whatever the migration left pending
    assert start(db) is None

    add(db, o, "Anna")
    db.call("delete_player", o, add(db, o, "Bob")["id"])
    record(db, o, [slot(2, THU_15_OCT, 15)])
    run = start(db)

    assert [l["court"] for l in run["desired"]] == [2]
    assert run["managed"] == []
    assert run["players"] == ["Anna"]
    assert start(db) is None  # another run is under way


def test_every_change_to_bookings_or_players_marks_the_sheet_pending(db):
    o = owner(db)
    synced(db, start(db))
    assert db.call("sync_pending") is False

    record(db, o, [slot(2, THU_15_OCT, 15)])

    assert db.call("sync_pending") is True
    assert sheet_state(db, o)["pending"] is True


def test_what_was_written_is_kept_replaced_and_forgotten(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])
    db.call("record_sheet_sync", [written(db, 2), written(db, 3)], [], [])
    two, three = (db.one("select id from sheet_line where court = %s", [c]) for c in (2, 3))

    db.call("record_sheet_sync", [written(db, 2, id=two, hour=16, cost_written=9.9, content_hash="h2")], [three], [])

    managed = start(db)["managed"]
    assert [(m["id"], m["hour"], m["cost_written"], m["content_hash"], m["state"]) for m in managed] == [
        (two, 16, 9.9, "h2", "live"),
    ]


def test_a_line_is_handed_over_as_called_off_or_gone_so_the_run_can_leave_or_delete_it(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])
    db.call("record_sheet_sync", [written(db, 2), written(db, 3)], [], [])
    two, three = (db.one("select id from booking where court = %s", [c]) for c in (2, 3))

    db.call("call_off", o, [two])
    db.conn.execute("delete from booking where id = %s", [three])  # as correct_bookings deletes one left over

    assert sorted((m["court"], m["state"]) for m in start(db)["managed"]) == [(2, "called_off"), (3, "gone")]


def test_a_line_whose_booking_has_ended_is_no_longer_handed_over(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 10)])
    db.call("record_sheet_sync", [written(db, 2)], [], [])

    db.at("2026-10-15 11:00")

    assert start(db)["managed"] == []


def test_warnings_show_to_the_owner_and_keep_the_sheet_checked_without_waking_the_scan(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    db.call("record_sheet_sync", [], [], ["Anna has no column in the sheet."])
    synced(db, start(db))
    db.call("mark_synced", "calendar", db.call("start_calendar_sync")["as_of"])

    assert sheet_state(db, o) == {"pending": False, "stuck": False, "error": None,
                                  "warnings": ["Anna has no column in the sheet."]}
    assert db.call("sync_pending") is False
    assert start(db) is not None  # a retry from the site checks again

    db.call("record_sheet_sync", [], [], [])
    assert sheet_state(db, o)["warnings"] == []


def test_the_owner_is_told_the_sheet_is_stuck_in_its_own_words(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])

    notice = failed(db, "invalid_grant", revoked=True)

    assert notice["text"].startswith("The booking sheet isn't being updated")
    assert sheet_state(db, o)["stuck"] is True
    assert db.call("member_state", o)["calendar"]["stuck"] is False


def test_housekeep_forgets_lines_with_their_bookings_and_never_leaves_one_to_delete(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    db.call("record_sheet_sync", [written(db, 2)], [], [])

    db.at("2026-11-20 03:00")
    db.one("select housekeep()")

    assert db.one("select count(*) from sheet_line") == 0
