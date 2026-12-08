from tests.db.test_bookings import THU_15_OCT, bookings, record, slot
from tests.db.test_cancellation_alerts import OWNER, member
from tests.db.test_invites_and_members import FRIEND, owner
from tests.db.test_players import add


def entries(db):
    return db.call("calendar_entries")


def shape(entry):
    """What an entry covers: date, hours, courts and guests."""
    return (entry["date"], entry["start_hour"], entry["end_hour"], entry["courts"], entry["guests"])


# --- the spec's three examples ----------------------------------------------------


def test_two_side_by_side_courts_with_the_same_four_players_are_one_entry(db):
    o = owner(db)
    four = [add(db, o, n, f"{n.lower()}@example.com")["id"] for n in ["Anna", "Bob", "Cy", "Di"]]

    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)], four)

    assert [shape(e) for e in entries(db)] == [
        ("2026-10-15", 15, 16, [2, 3], ["anna@example.com", "bob@example.com", "cy@example.com", "di@example.com"]),
    ]


def test_one_court_two_hours_with_a_player_in_both_gives_each_player_their_own_stretch(db):
    o = owner(db)
    jacopo, anna, bob = (add(db, o, n, f"{n.lower()}@example.com")["id"] for n in ["Jacopo", "Anna", "Bob"])

    record(db, o, [slot(2, THU_15_OCT, 10)], [jacopo, anna])
    record(db, o, [slot(2, THU_15_OCT, 11)], [jacopo, bob])

    assert [shape(e) for e in entries(db)] == [
        ("2026-10-15", 10, 11, [2], ["anna@example.com"]),
        ("2026-10-15", 10, 12, [2], ["jacopo@example.com"]),
        ("2026-10-15", 11, 12, [2], ["bob@example.com"]),
    ]
    jacopos = entries(db)[1]
    assert [(h["hour"], h["court"], h["players"]) for h in jacopos["hours"]] == [
        (10, 2, ["Anna", "Jacopo"]),
        (11, 2, ["Bob", "Jacopo"]),
    ]


def test_two_courts_at_one_hour_with_different_players_are_one_entry_per_court(db):
    o = owner(db)
    anna, bob, cy, di = (add(db, o, n, f"{n.lower()}@example.com")["id"] for n in ["Anna", "Bob", "Cy", "Di"])

    record(db, o, [slot(2, THU_15_OCT, 15)], [anna, bob])
    record(db, o, [slot(3, THU_15_OCT, 15)], [cy, di])

    assert [shape(e) for e in entries(db)] == [
        ("2026-10-15", 15, 16, [2], ["anna@example.com", "bob@example.com"]),
        ("2026-10-15", 15, 16, [3], ["cy@example.com", "di@example.com"]),
    ]


# --- stretches --------------------------------------------------------------------


def test_a_player_on_two_courts_at_once_and_on_the_next_hour_has_one_stretch(db):
    o = owner(db)
    anna = add(db, o, "Anna", "anna@example.com")["id"]

    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15), slot(1, THU_15_OCT, 16)], [anna])

    assert [shape(e) for e in entries(db)] == [("2026-10-15", 15, 17, [1, 2, 3], ["anna@example.com"])]


def test_three_back_to_back_hours_are_one_entry_and_removing_the_middle_one_splits_it(db):
    o = owner(db)
    anna = add(db, o, "Anna", "anna@example.com")["id"]
    record(db, o, [slot(2, THU_15_OCT, h) for h in (15, 16, 17)], [anna])
    assert [shape(e) for e in entries(db)] == [("2026-10-15", 15, 18, [2], ["anna@example.com"])]

    middle = db.one("select id from booking where hour = 16")
    db.call("call_off", o, [middle])

    assert [shape(e) for e in entries(db)] == [
        ("2026-10-15", 15, 16, [2], ["anna@example.com"]),
        ("2026-10-15", 17, 18, [2], ["anna@example.com"]),
    ]


def test_hours_on_different_dates_are_different_entries(db):
    o = owner(db)
    anna = add(db, o, "Anna", "anna@example.com")["id"]

    record(db, o, [slot(2, THU_15_OCT, 23), slot(2, THU_15_OCT.replace(day=16), 0)], [anna])

    assert [(e["date"], e["start_hour"], e["end_hour"]) for e in entries(db)] == [
        ("2026-10-15", 23, 24), ("2026-10-16", 0, 1),
    ]


# --- who is invited -----------------------------------------------------------------


def test_a_booking_with_no_players_is_an_entry_with_no_guests(db):
    o = owner(db)

    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)], note="bring balls")

    [entry] = entries(db)
    assert shape(entry) == ("2026-10-15", 15, 16, [2, 3], [])
    assert entry["hours"] == [
        {"hour": 15, "court": 2, "players": [], "note": "bring balls"},
        {"hour": 15, "court": 3, "players": [], "note": "bring balls"},
    ]


def test_a_player_without_an_email_is_named_in_the_entry_but_not_invited(db):
    o = owner(db)
    anna, bob = add(db, o, "Anna", "Anna@Example.com")["id"], add(db, o, "Bob")["id"]

    record(db, o, [slot(2, THU_15_OCT, 15)], [anna, bob])

    [entry] = entries(db)
    assert entry["guests"] == ["anna@example.com"]
    assert entry["hours"][0]["players"] == ["Anna", "Bob"]


def test_an_entry_of_players_none_of_whom_has_an_email_has_no_guests(db):
    o = owner(db)
    bob = add(db, o, "Bob")["id"]

    record(db, o, [slot(2, THU_15_OCT, 15)], [bob])

    assert [(shape(e), e["hours"][0]["players"]) for e in entries(db)] == [
        (("2026-10-15", 15, 16, [2], []), ["Bob"]),
    ]


# --- what is left out -----------------------------------------------------------------


def test_called_off_bookings_produce_nothing(db):
    o = owner(db)
    anna = add(db, o, "Anna", "anna@example.com")["id"]
    record(db, o, [slot(2, THU_15_OCT, 15)], [anna])

    db.call("call_off", o, [db.one("select id from booking")])

    assert entries(db) == []


def test_an_entry_lasts_until_it_ends_and_a_game_under_way_follows_changes_to_later_hours(db):
    o = owner(db)
    anna = add(db, o, "Anna", "anna@example.com")["id"]
    record(db, o, [slot(2, THU_15_OCT, h) for h in (15, 16, 17)], [anna])

    db.at("2026-10-15 15:30")
    assert [shape(e) for e in entries(db)] == [("2026-10-15", 15, 18, [2], ["anna@example.com"])]

    db.call("call_off", o, [db.one("select id from booking where hour = 17")])
    assert [shape(e) for e in entries(db)] == [("2026-10-15", 15, 17, [2], ["anna@example.com"])]

    db.at("2026-10-15 17:00")
    assert entries(db) == []


# --- the pending mark ---------------------------------------------------------------


def pending(db):
    """Whether a calendar change is waiting (sync_pending() also counts the sheet's)."""
    return db.one("select dirty_since is not null from sync_state where target = 'calendar'")


def start(db):
    return db.call("start_calendar_sync")


def synced(db, run):
    return db.call("mark_synced", "calendar", run["as_of"])


def failed(db, error="503 Backend Error", revoked=False):
    return db.call("mark_sync_failed", "calendar", error, revoked)


def test_every_kind_of_change_marks_the_calendar_pending(db):
    o = owner(db)
    assert pending(db) is False

    def after(change):
        synced(db, start(db))
        assert pending(db) is False
        change()
        return pending(db)

    anna = add(db, o, "Anna", "anna@example.com")
    assert pending(db) is True
    assert after(lambda: record(db, o, [slot(2, THU_15_OCT, 15)], [anna["id"]])) is True
    booking = db.one("select id from booking")
    assert after(lambda: db.call("set_booking_players", o, [booking], [], "balls")) is True
    assert after(lambda: db.call("save_player", o, anna["id"], "Anna B", "annab@example.com")) is True
    assert after(lambda: db.call("delete_player", o, anna["id"])) is True
    assert after(lambda: db.call("call_off", o, [booking])) is True


def test_housekeeping_old_bookings_and_deleted_players_leaves_nothing_pending(db):
    o = owner(db)
    anna = add(db, o, "Anna", "anna@example.com")
    record(db, o, [slot(2, THU_15_OCT, 15)], [anna["id"]])
    db.at("2026-10-15 16:00")
    db.call("delete_player", o, anna["id"])
    db.at("2026-10-14 09:00")
    synced(db, start(db))

    db.at("2026-11-20 03:00")
    db.one("select housekeep()")

    assert db.one("select count(*) from booking") == 0
    assert db.one("select count(*) from player") == 0
    assert pending(db) is False


def test_a_run_clears_the_mark_only_if_nothing_changed_meanwhile(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    run = start(db)

    record(db, o, [slot(3, THU_15_OCT, 15)])

    assert synced(db, run) is False
    assert pending(db) is True
    assert synced(db, start(db)) is True
    assert pending(db) is False


def test_a_run_is_started_only_when_something_is_pending_and_no_other_run_is_under_way(db):
    o = owner(db)
    assert start(db) is None

    record(db, o, [slot(2, THU_15_OCT, 15)])
    run = start(db)
    assert [e["courts"] for e in run["desired"]] == [[2]]
    assert run["sent"] == []
    assert start(db) is None

    db.at("2026-10-14 09:05")  # a run that died without reporting stops holding the calendar
    assert start(db) is not None


def test_a_failed_run_leaves_the_mark_and_lets_the_next_run_start(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    start(db)

    failed(db)

    assert pending(db) is True
    assert start(db) is not None


# --- what was sent --------------------------------------------------------------------


def sent_entry(**fields):
    return {"id": None, "google_event_id": "evt1", "date": "2026-10-15", "start_hour": 15, "end_hour": 16,
            "courts": [2], "guests": ["anna@example.com"], "content_hash": "h1", **fields}


def test_what_was_sent_is_kept_replaced_and_withdrawn(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    entry_id = db.call("record_calendar_entry", sent_entry())

    db.call("record_calendar_entry", sent_entry(id=entry_id, end_hour=17, content_hash="h2"))
    assert start(db)["sent"] == [sent_entry(id=entry_id, end_hour=17, content_hash="h2")]
    failed(db)

    db.call("forget_calendar_entry", entry_id)
    assert start(db)["sent"] == []


def test_an_entry_that_has_ended_is_no_longer_planned_for(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(2, THU_15_OCT, 18)])
    db.call("record_calendar_entry", sent_entry())

    db.at("2026-10-15 15:59")
    assert len(start(db)["sent"]) == 1
    failed(db)

    db.at("2026-10-15 16:00")
    assert start(db)["sent"] == []


# --- the stuck notice -----------------------------------------------------------------


def test_the_owner_is_told_once_after_five_failures_in_a_row_and_a_success_clears_it(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])

    notices = [failed(db, f"503 try {n}") for n in range(1, 8)]

    assert notices[:4] == [None] * 4 and notices[5:] == [None, None]
    assert notices[4]["chat_id"] == OWNER
    assert "503 try 5" in notices[4]["text"]
    assert db.call("member_state", o)["calendar"] == {"pending": True, "stuck": True, "error": "503 try 7"}

    synced(db, start(db))
    assert db.call("member_state", o)["calendar"] == {"pending": False, "stuck": False, "error": None}
    assert [failed(db) for _ in range(4)] == [None] * 4


def test_a_notice_that_couldnt_be_sent_is_tried_again_at_the_next_failure(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    failed(db, revoked=True)

    db.call("notice_unsent", "calendar")

    assert db.call("member_state", o)["calendar"]["stuck"] is False
    assert failed(db, revoked=True)["chat_id"] == OWNER


def test_revoked_access_tells_the_owner_at_once(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])

    notice = failed(db, "invalid_grant: Token has been expired or revoked.", revoked=True)

    assert notice["chat_id"] == OWNER
    assert "scripts/google.sh reauth" in notice["text"]
    assert db.call("member_state", o)["calendar"]["stuck"] is True


def test_a_change_not_sent_yet_shows_to_the_owner_only(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    record(db, o, [slot(2, THU_15_OCT, 15)])
    failed(db)

    assert db.call("member_state", o)["calendar"] == {"pending": True, "stuck": False, "error": "503 Backend Error"}
    assert "calendar" not in db.call("member_state", friend)
    assert len(bookings(db, friend)) == 1


def test_housekeep_forgets_what_was_sent_once_the_entry_has_ended(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 18)])
    db.call("record_calendar_entry", sent_entry())
    db.call("record_calendar_entry", sent_entry(google_event_id="evt2", start_hour=18, end_hour=19))

    db.at("2026-10-15 16:00")
    db.one("select housekeep()")

    db.at("2026-10-15 09:00")
    assert [e["google_event_id"] for e in start(db)["sent"]] == ["evt2"]
