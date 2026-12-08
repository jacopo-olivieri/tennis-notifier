"""Holds: a court the booking run put in the owner's Camden basket and took to payment."""

from datetime import date
from decimal import Decimal

import psycopg
import pytest

from tests.db.test_bookings import bookings, record, slot
from tests.db.test_cancellation_alerts import member
from tests.db.test_invites_and_members import FRIEND, OWNER, owner
from tests.db.test_players import add

THU_15_OCT = date(2026, 10, 15)
PAY_URL = "https://pay.camden.heycentric.io/portal-1?data=e30&signature=sig"


def start(db, owner_id, slots):
    return db.call("start_hold", owner_id, list(slots))


def create(db, owner_id, slots, pay_url=PAY_URL, camden_ref="98765", amount=Decimal("14.30"),
           expires_at="2026-10-14T08:30:00Z"):
    return db.call("create_hold", owner_id, list(slots), pay_url, camden_ref, amount, expires_at)


def holds(db, member_id):
    return db.call("member_state", member_id).get("holds")


def test_a_saved_hold_is_shown_to_the_owner_with_its_link_and_expiry(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])

    saved = create(db, o, [slot(1, THU_15_OCT, 15)])

    hold = {
        "id": saved["hold"]["id"], "pay_url": PAY_URL, "amount": 14.30,
        # 08:30 UTC is 09:30 in London in October.
        "expires_at": "2026-10-14T09:30:00", "expired": False,
        "slots": [{"court": 1, "date": "2026-10-15", "hour": 15}],
    }
    assert saved == {"hold": hold, "chat_id": OWNER}
    assert holds(db, o) == [hold]


def test_a_run_for_several_courts_saves_the_ones_that_reached_the_basket_and_frees_the_rest(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15), slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)])

    # Court 2 had gone, so the run saved Courts 1 and 3.
    create(db, o, [slot(3, THU_15_OCT, 15), slot(1, THU_15_OCT, 15)])

    assert [s["court"] for s in holds(db, o)[0]["slots"]] == [1, 3]
    start(db, o, [slot(2, THU_15_OCT, 15)])  # Court 2 isn't held, so it can be tried again


def test_members_never_receive_holds(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    start(db, o, [slot(1, THU_15_OCT, 15)])
    create(db, o, [slot(1, THU_15_OCT, 15)])

    assert holds(db, friend) is None


def test_a_hold_past_its_expiry_stays_listed_as_expired_until_its_hour_starts(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])
    create(db, o, [slot(1, THU_15_OCT, 15)])

    db.at("2026-10-15 14:59")
    assert [h["expired"] for h in holds(db, o)] == [True]

    db.at("2026-10-15 15:00")
    assert holds(db, o) == []


def test_a_hold_without_an_amount_expiry_or_booking_number_is_still_saved(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])

    saved = create(db, o, [slot(1, THU_15_OCT, 15)], camden_ref=None, amount=None, expires_at=None)

    assert (saved["hold"]["amount"], saved["hold"]["expires_at"], saved["hold"]["expired"]) == (None, None, False)


# --- who may, and one run at a time ---------------------------------------------


def test_only_the_owner_can_start_or_save_a_hold(db):
    owner(db)
    friend = member(db, FRIEND, "Friend")

    with pytest.raises(psycopg.errors.InsufficientPrivilege), db.conn.transaction():
        start(db, friend, [slot(1, THU_15_OCT, 15)])
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        create(db, friend, [slot(1, THU_15_OCT, 15)])


def test_a_second_run_is_refused_while_one_is_under_way(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])

    with pytest.raises(psycopg.errors.ObjectNotInPrerequisiteState, match="already holding a court"):
        start(db, o, [slot(2, THU_15_OCT, 15)])


def test_a_run_may_start_once_the_last_one_saved_its_hold_or_ended(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])
    create(db, o, [slot(1, THU_15_OCT, 15)])
    start(db, o, [slot(2, THU_15_OCT, 15)])
    db.call("end_hold_run", o)

    start(db, o, [slot(3, THU_15_OCT, 15)])


def test_a_run_that_never_reported_back_stops_blocking_after_five_minutes(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])

    db.at("2026-10-14 09:05")
    start(db, o, [slot(2, THU_15_OCT, 15)])


def test_ending_a_run_is_for_the_owner_only(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    start(db, o, [slot(1, THU_15_OCT, 15)])

    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.call("end_hold_run", friend)


# --- what can be held ------------------------------------------------------------


@pytest.mark.parametrize("taken, message", [
    ("started", "Court 1 at 08:00 on Wed 14 Oct has already started."),
    ("booked", "Court 1 at 15:00 on Thu 15 Oct is already booked."),
    ("held", "Court 1 at 15:00 on Thu 15 Oct is already held for you."),
])
def test_a_court_that_has_started_is_booked_or_is_held_is_refused(db, taken, message):
    o = owner(db)
    wanted = slot(1, date(2026, 10, 14), 8) if taken == "started" else slot(1, THU_15_OCT, 15)
    if taken == "booked":
        record(db, o, [wanted])
    if taken == "held":
        start(db, o, [wanted])
        create(db, o, [wanted])

    with pytest.raises(psycopg.errors.ObjectNotInPrerequisiteState, match=message), db.conn.transaction():
        start(db, o, [wanted])

    start(db, o, [slot(2, THU_15_OCT, 15)])  # the refusal left no run under way


def test_a_run_needs_a_court(db):
    o = owner(db)

    with pytest.raises(psycopg.errors.InvalidParameterValue):
        start(db, o, [])


def test_housekeeping_clears_a_hold_once_its_hours_have_passed(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])
    create(db, o, [slot(1, THU_15_OCT, 15)])

    db.at("2026-10-15 15:59")
    db.call("housekeep")
    assert db.one("select count(*) from hold") == 1

    db.at("2026-10-15 16:00")
    db.call("housekeep")
    assert db.one("select count(*) from hold") == 0


def test_a_lapsed_hold_no_longer_stops_the_court_being_held_again(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])
    create(db, o, [slot(1, THU_15_OCT, 15)])  # lapses at 09:30

    db.at("2026-10-14 09:30")
    start(db, o, [slot(1, THU_15_OCT, 15)])


def test_a_hold_without_an_expiry_counts_as_lapsed_after_45_minutes(db):
    o = owner(db)
    start(db, o, [slot(1, THU_15_OCT, 15)])
    create(db, o, [slot(1, THU_15_OCT, 15)], expires_at=None)

    db.at("2026-10-14 09:44")
    assert [h["expired"] for h in holds(db, o)] == [False]
    db.at("2026-10-14 09:45")
    assert [h["expired"] for h in holds(db, o)] == [True]
    start(db, o, [slot(1, THU_15_OCT, 15)])


# --- becoming a booking -----------------------------------------------------------


def held(db, owner_id, slots, **kwargs):
    start(db, owner_id, slots)
    return create(db, owner_id, slots, **kwargs)["hold"]["id"]


def confirm(db, owner_id, hold_id):
    return db.call("confirm_hold", owner_id, hold_id)


def dismiss(db, owner_id, hold_id):
    return db.call("dismiss_hold", owner_id, hold_id)


def made(db):
    """The live bookings: (court, hour, source, paid_by, amount), by hour and court."""
    return db.rows("select court, hour, source, paid_by, amount from booking"
                   " where called_off_at is null order by date, hour, court")


def test_ive_paid_makes_one_booking_per_slot_made_by_tap_and_paid_by_the_owner(db):
    o = owner(db)
    h = held(db, o, [slot(2, THU_15_OCT, 15), slot(1, THU_15_OCT, 15)], amount=Decimal("14.30"))

    assert confirm(db, o, h) == 2

    assert made(db) == [(1, 15, "tap", None, Decimal("7.15")), (2, 15, "tap", None, Decimal("7.15"))]
    assert holds(db, o) == []


@pytest.mark.parametrize("amount, shares", [
    (Decimal("14.30"), [Decimal("4.77"), Decimal("4.77"), Decimal("4.76")]),  # the pennies add up
    (Decimal("15.00"), [Decimal("5.00")] * 3),
    (None, [None] * 3),
])
def test_each_booking_gets_its_share_of_the_amount_charged(db, amount, shares):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15), slot(2, THU_15_OCT, 15), slot(3, THU_15_OCT, 15)], amount=amount)

    confirm(db, o, h)

    assert [row[4] for row in made(db)] == shares


def test_the_new_bookings_take_players_and_go_to_the_calendar_and_the_sheet_with_their_cost(db):
    o = owner(db)
    anna = add(db, o, "Anna")["id"]
    db.conn.execute("update sync_state set dirty_since = null where target is not null")
    h = held(db, o, [slot(1, THU_15_OCT, 15)], amount=Decimal("7.15"))

    confirm(db, o, h)
    db.call("set_booking_players", o, [bookings(db, o)[0]["id"]], [anna], None)

    assert [(b["court"], b["players"], b["paid_by"]) for b in bookings(db, o)] == [(1, ["Anna"], None)]
    assert [(l["court"], l["paid_by"], l["amount"]) for l in db.call("sheet_lines")] == [(1, "Jacopo", 7.15)]
    assert db.one("select bool_and(dirty_since is not null) from sync_state") is True


def test_a_hold_past_its_expiry_can_still_be_confirmed_until_its_hour_starts(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)])  # lapses at 09:30

    db.at("2026-10-15 14:59")
    assert holds(db, o)[0]["expired"] is True
    confirm(db, o, h)

    assert [row[0] for row in made(db)] == [1]


def test_confirming_twice_makes_no_more_bookings(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)])
    confirm(db, o, h)

    assert confirm(db, o, h) == 0
    assert len(made(db)) == 1


def test_a_slot_that_already_has_a_booking_gets_no_second_one(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15), slot(2, THU_15_OCT, 15)], amount=Decimal("14.30"))
    record(db, o, [slot(2, THU_15_OCT, 15)])

    assert confirm(db, o, h) == 1

    assert made(db) == [(1, 15, "tap", None, Decimal("7.15")), (2, 15, "hand", None, None)]


def test_dismissing_removes_the_hold_and_makes_nothing(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)])
    db.at("2026-10-14 09:30")

    dismiss(db, o, h)

    assert holds(db, o) == []
    assert made(db) == []


def test_a_dismissed_hold_cannot_be_confirmed(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)])
    dismiss(db, o, h)

    with pytest.raises(psycopg.errors.ObjectNotInPrerequisiteState, match="dismissed"), db.conn.transaction():
        confirm(db, o, h)
    assert made(db) == []


def test_dismissing_a_confirmed_hold_leaves_its_bookings(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)])
    confirm(db, o, h)

    dismiss(db, o, h)

    assert len(made(db)) == 1


def test_confirming_or_dismissing_an_unknown_hold_finds_nothing(db):
    o = owner(db)

    assert confirm(db, o, 999) is None
    assert dismiss(db, o, 999) is None


def test_only_the_owner_can_confirm_or_dismiss_a_hold(db):
    o = owner(db)
    friend = member(db, FRIEND, "Friend")
    h = held(db, o, [slot(1, THU_15_OCT, 15)])

    with pytest.raises(psycopg.errors.InsufficientPrivilege), db.conn.transaction():
        confirm(db, friend, h)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        dismiss(db, friend, h)


def test_a_court_whose_confirmed_booking_was_called_off_can_be_held_again(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)])
    confirm(db, o, h)
    db.call("call_off", o, [bookings(db, o)[0]["id"]])

    start(db, o, [slot(1, THU_15_OCT, 15)])


def test_a_paid_hold_confirmed_after_its_hour_started_is_still_booked(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)])

    db.at("2026-10-15 15:10")
    confirm(db, o, h)

    assert [row[0] for row in made(db)] == [1]


def test_housekeeping_clears_confirmed_and_dismissed_holds_once_their_hours_are_over(db):
    o = owner(db)
    confirmed = held(db, o, [slot(1, THU_15_OCT, 15)])
    dismissed = held(db, o, [slot(2, THU_15_OCT, 15)])
    confirm(db, o, confirmed)
    dismiss(db, o, dismissed)

    db.call("housekeep")
    assert confirm(db, o, confirmed) == 0  # a second press from a stale page makes nothing

    db.at("2026-10-15 16:00")
    db.call("housekeep")
    assert db.one("select count(*) from hold") == 0


# --- noticing payment (the scan job) --------------------------------------------


def awaiting(db):
    return db.call("holds_awaiting_payment")


def test_the_scan_job_is_given_each_unpaid_hold_with_its_booking_number_and_the_owner(db):
    o = owner(db)
    first = held(db, o, [slot(1, THU_15_OCT, 15)], camden_ref="540675")
    second = held(db, o, [slot(2, THU_15_OCT, 15)], camden_ref="540676")

    assert awaiting(db) == [{"id": first, "camden_ref": "540675", "owner_id": o},
                            {"id": second, "camden_ref": "540676", "owner_id": o}]


def test_no_open_hold_means_nothing_to_ask_about(db):
    owner(db)

    assert awaiting(db) == []


def test_confirmed_dismissed_and_numberless_holds_are_not_asked_about(db):
    o = owner(db)
    confirm(db, o, held(db, o, [slot(1, THU_15_OCT, 15)]))
    dismiss(db, o, held(db, o, [slot(2, THU_15_OCT, 15)]))
    held(db, o, [slot(3, THU_15_OCT, 15)], camden_ref=None)

    assert awaiting(db) == []


def test_a_lapsed_hold_is_asked_about_until_its_hour_is_over(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)])  # lapses at 09:30, but may have been paid in time

    db.at("2026-10-15 15:59")
    assert [a["id"] for a in awaiting(db)] == [h]

    db.at("2026-10-15 16:00")
    assert awaiting(db) == []


def test_a_hold_the_lookup_reports_paid_is_confirmed_by_the_scan_job_like_ive_paid(db):
    o = owner(db)
    h = held(db, o, [slot(1, THU_15_OCT, 15)], amount=Decimal("14.30"))
    [a] = awaiting(db)

    assert confirm(db, a["owner_id"], a["id"]) == 1
    assert confirm(db, o, h) == 0  # a later "I've paid" makes nothing

    assert made(db) == [(1, 15, "tap", None, Decimal("14.30"))]
    assert awaiting(db) == []


def test_only_service_role_may_list_holds_awaiting_payment(db):
    db.conn.execute("create role stranger")
    db.conn.execute("set local role stranger")

    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        awaiting(db)
