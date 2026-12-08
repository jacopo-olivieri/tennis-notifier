from datetime import date

import psycopg
import pytest

from tests.db.test_bookings import THU_15_OCT, bookings, record, refused, slot
from tests.db.test_change_bookings import ids
from tests.db.test_cancellation_alerts import member
from tests.db.test_invites_and_members import FRIEND, owner
from tests.db.test_save_watches import snapshot
from tests.db.test_players import add

FRI_16_OCT = date(2026, 10, 16)


def correct(db, owner_id, booking_ids, slots, players=(), note=None):
    return db.call("correct_bookings", owner_id, list(booking_ids), None if slots is None else list(slots),
                   list(players), note)


def lines(db, owner_id):
    return [(b["court"], b["date"], b["hour"], b["players"], b["paid_by"], b["note"]) for b in bookings(db, owner_id)]


# --- moving a line --------------------------------------------------------------


def test_a_line_moves_to_another_date_hour_and_court_keeping_its_players_payer_and_note(db):
    o = owner(db)
    anna, bob = add(db, o, "Anna"), add(db, o, "Bob")
    record(db, o, [slot(2, THU_15_OCT, 15), slot(2, THU_15_OCT, 16)], [anna["id"], bob["id"]],
           paid_by=bob["id"], note="balls")
    before = ids(db, o)

    correct(db, o, before, [slot(3, FRI_16_OCT, 18), slot(3, FRI_16_OCT, 19)], [anna["id"], bob["id"]], "balls")

    assert lines(db, o) == [
        (3, "2026-10-16", 18, ["Anna", "Bob"], "Bob", "balls"),
        (3, "2026-10-16", 19, ["Anna", "Bob"], "Bob", "balls"),
    ]
    assert ids(db, o) == before  # the same bookings, moved


def test_a_line_can_be_corrected_twice(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])

    correct(db, o, ids(db, o), [slot(3, THU_15_OCT, 15)])
    correct(db, o, ids(db, o), [slot(1, THU_15_OCT, 15)])

    assert [b["court"] for b in bookings(db, o)] == [1]


def test_a_booking_already_on_a_chosen_slot_stays_and_the_others_move(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(2, THU_15_OCT, 16)])
    fifteen, sixteen = ids(db, o)

    correct(db, o, [fifteen, sixteen], [slot(2, THU_15_OCT, 16), slot(2, THU_15_OCT, 17)])

    assert db.rows("select id, hour from booking order by hour") == [(sixteen, 16), (fifteen, 17)]


# --- changing the number of slots -----------------------------------------------


def test_picking_a_second_court_adds_a_booking_like_the_others_on_the_line(db):
    o = owner(db)
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15)], [anna["id"]], paid_by=anna["id"], note="balls")

    correct(db, o, ids(db, o), [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)], [anna["id"]], "balls")

    assert lines(db, o) == [
        (2, "2026-10-15", 15, ["Anna"], "Anna", "balls"),
        (3, "2026-10-15", 15, ["Anna"], "Anna", "balls"),
    ]
    assert db.rows("select source from booking") == [("hand",), ("hand",)]


def test_dropping_a_court_deletes_its_booking_rather_than_calling_it_off(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])
    two, three = ids(db, o)

    correct(db, o, [two, three], [slot(2, THU_15_OCT, 15)])

    assert db.rows("select id, court, called_off_at from booking") == [(two, 2, None)]


# --- refusals -------------------------------------------------------------------


def unchanged(db):
    return db.rows("select id, court, date, hour, paid_by, note, called_off_at from booking order by id")


def test_a_line_with_a_booking_that_has_started_cant_be_corrected_and_nothing_changes(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(2, THU_15_OCT, 16)])
    before = unchanged(db)
    db.at("2026-10-15 15:00")

    e = refused(db, lambda: correct(db, o, [b for b, in db.rows("select id from booking")],
                                    [slot(3, THU_15_OCT, 17), slot(3, THU_15_OCT, 18)]))

    assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
    assert e.diag.message_primary == "Court 2 at 15:00 on Thu 15 Oct has already started."
    assert unchanged(db) == before


def test_a_new_slot_that_has_started_is_refused_and_nothing_changes(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    before = unchanged(db)
    db.at("2026-10-15 12:30")

    e = refused(db, lambda: correct(db, o, ids(db, o), [slot(2, THU_15_OCT, 12)]))

    assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
    assert e.diag.message_primary == "Court 2 at 12:00 on Thu 15 Oct has already started."
    assert unchanged(db) == before


def test_a_new_slot_another_live_booking_holds_is_refused_and_nothing_changes(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    record(db, o, [slot(3, THU_15_OCT, 15)], note="someone else")
    [mine, _] = ids(db, o)
    before = unchanged(db)

    e = refused(db, lambda: correct(db, o, [mine], [slot(3, THU_15_OCT, 15)]))

    assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
    assert e.diag.message_primary == "Court 3 at 15:00 on Thu 15 Oct is already booked."
    assert unchanged(db) == before


def test_a_slot_a_called_off_booking_was_on_is_free_to_move_to(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)], note="other")
    two, three = ids(db, o)
    db.call("call_off", o, [three])

    correct(db, o, [two], [slot(3, THU_15_OCT, 15)])

    assert [b["court"] for b in bookings(db, o)] == [3]


def test_a_booking_whose_amount_the_system_saw_cant_be_moved_but_its_players_can_change(db):
    o = owner(db)
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])
    db.conn.execute("update booking set source = 'tap', amount = 12 where court = 3")
    line = ids(db, o)
    before = unchanged(db)

    for slots in ([slot(2, THU_15_OCT, 15)], [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 16)],
                  [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15), slot(1, THU_15_OCT, 15)]):
        e = refused(db, lambda: correct(db, o, line, slots))
        assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
        assert e.diag.message_primary == (
            "Court 3 at 15:00 on Thu 15 Oct was paid for on Camden Active, so it can't be corrected. Call it off instead.")
    assert unchanged(db) == before

    correct(db, o, line, [slot(3, THU_15_OCT, 15), slot(2, THU_15_OCT, 15)], [anna["id"]], "balls")
    assert [(b["players"], b["note"]) for b in bookings(db, o)] == [(["Anna"], "balls"), (["Anna"], "balls")]


@pytest.mark.parametrize("slots", [[], [{"court": 4, "date": "2026-10-15", "hour": 10}]])
def test_no_slots_or_a_court_that_isnt_one_is_bad_data(db, slots):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])

    e = refused(db, lambda: correct(db, o, ids(db, o), slots))

    assert e.sqlstate[:2] in ("22", "23")


def test_only_the_owner_can_correct(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    record(db, o, [slot(2, THU_15_OCT, 15)])

    for call in [lambda: correct(db, friend, ids(db, o), [slot(3, THU_15_OCT, 15)]),
                 lambda: db.call("correct_bookings", friend, None, None, None, None)]:
        assert isinstance(refused(db, call), psycopg.errors.InsufficientPrivilege)
    assert [b["court"] for b in bookings(db, o)] == [2]


# --- slots left as they are, and the free-slot warning ---------------------------


def test_with_no_slots_given_only_the_players_and_note_change(db):
    o = owner(db)
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])
    line = ids(db, o)

    result = correct(db, o, line, None, [anna["id"]], " balls ")

    assert result == {"warnings": []}
    assert lines(db, o) == [
        (2, "2026-10-15", 15, ["Anna"], None, "balls"),
        (3, "2026-10-15", 15, ["Anna"], None, "balls"),
    ]
    assert ids(db, o) == line


def test_new_slots_the_latest_check_shows_free_come_with_a_warning(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    snapshot(db, {2: {(THU_15_OCT, 15)}, 3: {(THU_15_OCT, 15)}})

    result = correct(db, o, ids(db, o), [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])

    assert result == {"warnings": [{"court": 3, "date": "2026-10-15", "hour": 15}]}


def test_a_payer_deleted_since_stays_the_payer_of_slots_added_to_the_line(db):
    o = owner(db)
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15)], paid_by=anna["id"])
    db.call("delete_player", o, anna["id"])

    correct(db, o, ids(db, o), [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])

    assert [(b["court"], b["paid_by"]) for b in bookings(db, o)] == [(2, "Anna"), (3, "Anna")]
