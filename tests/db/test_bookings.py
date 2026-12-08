from datetime import date

import psycopg
import pytest

from tests.db.test_cancellation_alerts import member
from tests.db.test_invites_and_members import FRIEND, owner
from tests.db.test_players import add
from tests.db.test_save_watches import snapshot

THU_15_OCT = date(2026, 10, 15)


def slot(court, day, hour):
    return {"court": court, "date": day.isoformat(), "hour": hour}


def record(db, owner_id, slots, players=(), paid_by=None, note=None):
    return db.call("record_bookings", owner_id, list(slots), list(players), paid_by, note)


def bookings(db, member_id):
    return db.call("member_state", member_id)["bookings"]


# --- recording ----------------------------------------------------------------


def test_the_owner_records_a_booking_and_every_member_sees_it(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    anna, bob = add(db, o, "Anna", "anna@example.com"), add(db, o, "Bob")

    record(db, o, [slot(2, THU_15_OCT, 15)], [bob["id"], anna["id"]], note="bring balls")

    assert bookings(db, friend) == [
        {"court": 2, "date": "2026-10-15", "hour": 15, "players": ["Anna", "Bob"], "note": "bring balls"},
    ]


def test_recording_makes_one_booking_per_court_and_hour_all_alike(db):
    o = owner(db)
    anna = add(db, o, "Anna")

    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15), slot(2, THU_15_OCT, 16), slot(3, THU_15_OCT, 16)],
           [anna["id"]], paid_by=anna["id"], note="bring balls")

    assert [(b["court"], b["hour"], b["players"], b["paid_by"], b["note"]) for b in bookings(db, o)] == [
        (2, 15, ["Anna"], "Anna", "bring balls"),
        (3, 15, ["Anna"], "Anna", "bring balls"),
        (2, 16, ["Anna"], "Anna", "bring balls"),
        (3, 16, ["Anna"], "Anna", "bring balls"),
    ]


def test_a_booking_can_be_saved_with_no_players_and_no_note(db):
    o = owner(db)

    record(db, o, [slot(1, THU_15_OCT, 10)], note="  ")

    assert bookings(db, o) == [{"id": bookings(db, o)[0]["id"], "court": 1, "date": "2026-10-15", "hour": 10,
                                "players": [], "player_ids": [], "paid_by": None, "note": None}]


def test_the_payer_is_the_owner_unless_another_player_is_chosen(db):
    o = owner(db)
    anna, bob = add(db, o, "Anna"), add(db, o, "Bob")

    record(db, o, [slot(1, THU_15_OCT, 10)], [anna["id"]])
    record(db, o, [slot(1, THU_15_OCT, 11)], [anna["id"]], paid_by=bob["id"])

    assert [b["paid_by"] for b in bookings(db, o)] == [None, "Bob"]


def test_the_same_slot_twice_in_one_request_is_one_booking(db):
    o = owner(db)

    record(db, o, [slot(1, THU_15_OCT, 10), slot(1, THU_15_OCT, 10)])

    assert len(bookings(db, o)) == 1


# --- refusals -----------------------------------------------------------------


def refused(db, call):
    db.conn.execute("savepoint s")
    with pytest.raises(psycopg.errors.Error) as e:
        call()
    db.conn.execute("rollback to savepoint s")
    return e.value


def test_a_slot_that_has_started_is_refused_and_nothing_is_recorded(db):
    o = owner(db)
    db.at("2026-10-15 15:00")

    e = refused(db, lambda: record(db, o, [slot(1, THU_15_OCT, 16), slot(2, THU_15_OCT, 15)]))

    assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
    assert e.diag.message_primary == "Court 2 at 15:00 on Thu 15 Oct has already started."
    assert bookings(db, o) == []


def test_a_slot_the_group_already_has_booked_is_refused(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])

    e = refused(db, lambda: record(db, o, [slot(3, THU_15_OCT, 15), slot(2, THU_15_OCT, 15)]))

    assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
    assert e.diag.message_primary == "Court 2 at 15:00 on Thu 15 Oct is already booked."
    assert [b["court"] for b in bookings(db, o)] == [2]


def test_a_called_off_booking_leaves_its_slot_free_to_record_again(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    db.conn.execute("update booking set called_off_at = london_now()")

    record(db, o, [slot(2, THU_15_OCT, 15)])

    assert len(bookings(db, o)) == 1


@pytest.mark.parametrize("slots", [[], None, [{"court": 4, "date": "2026-10-15", "hour": 10}]])
def test_no_slots_or_a_court_that_isnt_one_is_bad_data(db, slots):
    o = owner(db)

    e = refused(db, lambda: db.call("record_bookings", o, slots, [], None, None))

    assert e.sqlstate[:2] in ("22", "23")


def test_an_unknown_player_or_payer_is_bad_data(db):
    o = owner(db)

    for call in [lambda: record(db, o, [slot(1, THU_15_OCT, 10)], [999]),
                 lambda: record(db, o, [slot(1, THU_15_OCT, 10)], paid_by=999)]:
        assert refused(db, call).sqlstate == "23503"
    assert bookings(db, o) == []


# --- the free-slot warning ----------------------------------------------------


def test_a_slot_the_latest_check_shows_free_is_recorded_with_a_warning(db):
    o = owner(db)
    snapshot(db, {2: {(THU_15_OCT, 15)}})

    result = record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])

    assert result == {"warnings": [{"court": 2, "date": "2026-10-15", "hour": 15}]}
    assert len(bookings(db, o)) == 2


def test_no_warning_when_the_latest_check_shows_the_slot_booked(db):
    o = owner(db)
    snapshot(db, {})

    assert record(db, o, [slot(2, THU_15_OCT, 15)]) == {"warnings": []}


# --- owner only ---------------------------------------------------------------


def test_only_the_owner_can_record(db):
    owner(db)
    friend = member(db, FRIEND, "Friend")

    e = refused(db, lambda: record(db, friend, [slot(1, THU_15_OCT, 10)]))

    assert isinstance(e, psycopg.errors.InsufficientPrivilege)
    assert db.one("select count(*) from booking") == 0


def test_a_non_owner_sending_nothing_is_still_refused_as_not_the_owner(db):
    owner(db)
    friend = member(db, FRIEND, "Friend")

    e = refused(db, lambda: db.call("record_bookings", friend, None, None, None, None))

    assert isinstance(e, psycopg.errors.InsufficientPrivilege)


# --- what members receive -----------------------------------------------------


def test_members_see_names_and_never_an_email_address_or_payer(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    anna = add(db, o, "Anna", "anna@example.com")
    record(db, o, [slot(1, THU_15_OCT, 10)], [anna["id"]], paid_by=anna["id"])

    state = db.call("member_state", friend)

    assert state["bookings"] == [{"court": 1, "date": "2026-10-15", "hour": 10, "players": ["Anna"], "note": None}]
    assert "anna@example.com" not in str(state)
    assert "anna@example.com" not in str(db.call("member_state", o))


def test_members_see_only_upcoming_live_bookings_in_order(db):
    o = owner(db)
    record(db, o, [slot(3, THU_15_OCT, 10), slot(1, THU_15_OCT, 11), slot(1, THU_15_OCT, 10), slot(2, THU_15_OCT, 12)])
    db.conn.execute("update booking set called_off_at = london_now() where court = 2")

    db.at("2026-10-15 10:00")

    assert [(b["court"], b["hour"]) for b in bookings(db, o)] == [(1, 11)]


def test_bookings_are_empty_before_any_are_recorded(db):
    o = owner(db)

    assert bookings(db, o) == []
