from datetime import date

import psycopg

from tests.db.test_bookings import THU_15_OCT, bookings, record, refused, slot
from tests.db.test_cancellation_alerts import member
from tests.db.test_invites_and_members import FRIEND, owner
from tests.db.test_players import add


def ids(db, owner_id):
    return [b["id"] for b in bookings(db, owner_id)]


def set_players(db, owner_id, booking_ids, players, note=None):
    return db.call("set_booking_players", owner_id, list(booking_ids), list(players), note)


# --- changing players and note --------------------------------------------------


def test_the_owner_sets_the_players_and_note_of_several_bookings_at_once(db):
    o = owner(db)
    anna, bob, cy = add(db, o, "Anna"), add(db, o, "Bob"), add(db, o, "Cy")
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15), slot(1, THU_15_OCT, 18)], [anna["id"]], note="old")
    two, three, other = ids(db, o)

    set_players(db, o, [two, three], [bob["id"], cy["id"]], note="  bring balls ")

    assert [(b["court"], b["hour"], b["players"], b["note"]) for b in bookings(db, o)] == [
        (2, 15, ["Bob", "Cy"], "bring balls"),
        (3, 15, ["Bob", "Cy"], "bring balls"),
        (1, 18, ["Anna"], "old"),
    ]


def test_players_cant_change_once_any_of_the_bookings_has_started_and_nothing_changes(db):
    o = owner(db)
    anna, bob = add(db, o, "Anna"), add(db, o, "Bob")
    record(db, o, [slot(2, THU_15_OCT, 15), slot(2, THU_15_OCT, 16)], [anna["id"]])
    fifteen, sixteen = ids(db, o)
    db.at("2026-10-15 15:00")

    e = refused(db, lambda: set_players(db, o, [sixteen, fifteen], [bob["id"]], note="late"))

    assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
    assert e.diag.message_primary == "Court 2 at 15:00 on Thu 15 Oct has already started."
    db.at("2026-10-15 14:59")
    assert [(b["players"], b["note"]) for b in bookings(db, o)] == [(["Anna"], None), (["Anna"], None)]


def test_a_called_off_booking_cant_get_new_players(db):
    o = owner(db)
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15)])
    [booking] = ids(db, o)
    db.call("call_off", o, [booking])

    e = refused(db, lambda: set_players(db, o, [booking], [anna["id"]]))

    assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
    assert e.diag.message_primary == "Court 2 at 15:00 on Thu 15 Oct has been called off."


def test_an_unknown_booking_or_player_is_bad_data_and_changes_nothing(db):
    o = owner(db)
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15)], [anna["id"]])
    [booking] = ids(db, o)

    for call in [lambda: set_players(db, o, [booking, 999], []),
                 lambda: set_players(db, o, [], []),
                 lambda: set_players(db, o, [booking], [999])]:
        assert refused(db, call).sqlstate[:2] in ("22", "23")
    assert bookings(db, o)[0]["players"] == ["Anna"]


# --- calling off ----------------------------------------------------------------


def test_a_called_off_booking_leaves_every_members_list_and_nothing_else_changes(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)], [anna["id"]], paid_by=anna["id"], note="balls")
    two, three = ids(db, o)
    before = db.rows("select court, date, hour, paid_by, amount, note, source, created_at from booking where id = %s", [two])

    db.call("call_off", o, [two])

    assert [b["court"] for b in bookings(db, friend)] == [3]
    assert ids(db, o) == [three]
    assert db.rows("select court, date, hour, paid_by, amount, note, source, created_at from booking where id = %s",
                   [two]) == before
    assert db.rows("select player_id from booking_player where booking_id = %s", [two]) == [(anna["id"],)]


def test_a_booking_that_has_started_cant_be_called_off(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15)])
    [booking] = ids(db, o)
    db.at("2026-10-15 15:30")

    e = refused(db, lambda: db.call("call_off", o, [booking]))

    assert e.diag.message_primary == "Court 2 at 15:00 on Thu 15 Oct has already started."
    assert db.one("select called_off_at from booking") is None


# --- owner only -----------------------------------------------------------------


def test_only_the_owner_can_change_players_or_call_off(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15)])
    [booking] = ids(db, o)

    for call in [lambda: set_players(db, friend, [booking], [anna["id"]]),
                 lambda: db.call("call_off", friend, [booking]),
                 lambda: db.call("set_booking_players", friend, None, None, None),
                 lambda: db.call("call_off", friend, None)]:
        assert isinstance(refused(db, call), psycopg.errors.InsufficientPrivilege)
    assert bookings(db, o)[0]["players"] == []


# --- deleting a player ----------------------------------------------------------


def players_of(db, owner_id):
    """Each booking's players, upcoming or not, by date, hour and court."""
    return db.rows(
        "select b.court, b.hour, coalesce(array_agg(p.name order by p.name) filter (where p.id is not null), '{}'),"
        " (select name from player where id = b.paid_by)"
        " from booking b left join booking_player bp on bp.booking_id = b.id left join player p on p.id = bp.player_id"
        " group by b.id order by b.date, b.hour, b.court")


def test_deleting_a_player_takes_them_off_bookings_that_havent_started_only(db):
    o = owner(db)
    anna, bob = add(db, o, "Anna"), add(db, o, "Bob")
    record(db, o, [slot(2, THU_15_OCT, 15), slot(2, THU_15_OCT, 16)], [anna["id"], bob["id"]])
    db.at("2026-10-15 15:30")

    db.call("delete_player", o, anna["id"])

    assert players_of(db, o) == [(2, 15, ["Anna", "Bob"], None), (2, 16, ["Bob"], None)]
    assert [p["name"] for p in db.call("list_players", o)] == ["Bob"]


def test_deleting_the_payer_doesnt_make_their_bookings_the_owners(db):
    o = owner(db)
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15), slot(2, THU_15_OCT, 16)], [anna["id"]], paid_by=anna["id"])
    db.at("2026-10-15 15:30")

    db.call("delete_player", o, anna["id"])

    assert players_of(db, o) == [(2, 15, ["Anna"], "Anna"), (2, 16, [], "Anna")]
    assert [b["paid_by"] for b in bookings(db, o)] == ["Anna"]


def test_a_deleted_player_cant_be_chosen_or_saved_again(db):
    o = owner(db)
    anna = add(db, o, "Anna")
    record(db, o, [slot(2, THU_15_OCT, 15)], [anna["id"]], paid_by=anna["id"])
    [booking] = ids(db, o)
    db.call("delete_player", o, anna["id"])

    for call in [lambda: record(db, o, [slot(1, THU_15_OCT, 18)], [anna["id"]]),
                 lambda: record(db, o, [slot(1, THU_15_OCT, 18)], paid_by=anna["id"]),
                 lambda: set_players(db, o, [booking], [anna["id"]])]:
        e = refused(db, call)
        assert isinstance(e, psycopg.errors.ObjectNotInPrerequisiteState)
        assert e.diag.message_primary == "Anna has been deleted from your players."
    assert db.call("save_player", o, anna["id"], "Anna", None) is None
    db.call("delete_player", o, anna["id"])  # again: nothing to do


# --- housekeeping ---------------------------------------------------------------


def test_housekeep_deletes_bookings_30_days_after_their_hour_and_nothing_sooner(db):
    o = owner(db)
    record(db, o, [slot(2, THU_15_OCT, 15), slot(2, THU_15_OCT, 16)])
    db.call("call_off", o, [ids(db, o)[1]])

    db.at("2026-11-14 14:59")
    db.one("select housekeep()")
    assert db.rows("select hour from booking order by hour") == [(15,), (16,)]

    db.at("2026-11-14 15:00")
    db.one("select housekeep()")
    assert db.rows("select hour from booking order by hour") == [(16,)]

    db.at("2026-11-14 16:00")
    db.one("select housekeep()")
    assert db.rows("select hour from booking") == []


def test_housekeep_clears_a_deleted_player_once_no_booking_names_them(db):
    o = owner(db)
    anna, bob = add(db, o, "Anna"), add(db, o, "Bob")
    record(db, o, [slot(2, THU_15_OCT, 15)], [anna["id"]])
    record(db, o, [slot(2, date(2026, 10, 20), 15)], paid_by=bob["id"])
    db.at("2026-10-15 15:30")
    db.call("delete_player", o, anna["id"])
    db.call("delete_player", o, bob["id"])

    db.at("2026-11-14 15:00")
    db.one("select housekeep()")

    assert db.rows("select name from player order by name") == [("Bob",)]
