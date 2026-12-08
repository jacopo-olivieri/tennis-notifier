import psycopg
import pytest

from tests.db.test_cancellation_alerts import member
from tests.db.test_invites_and_members import FRIEND, owner


def add(db, owner_id, name, email=None):
    return db.call("save_player", owner_id, None, name, email)


# --- adding, editing and deleting -------------------------------------------


def test_the_owner_adds_players_and_sees_them_by_name(db):
    o = owner(db)

    bob = add(db, o, "Bob", "bob@example.com")
    anna = add(db, o, "Anna", "anna@example.com")

    assert db.call("list_players", o) == [
        {"id": anna["id"], "name": "Anna", "email": "anna@example.com"},
        {"id": bob["id"], "name": "Bob", "email": "bob@example.com"},
    ]


def test_the_owner_renames_a_player_and_changes_their_address(db):
    o = owner(db)
    bob = add(db, o, "Bob", "bob@example.com")

    saved = db.call("save_player", o, bob["id"], "Robert", "robert@example.com")

    assert saved == {"id": bob["id"], "name": "Robert", "email": "robert@example.com"}
    assert db.call("list_players", o) == [saved]


def test_a_player_may_have_no_email_address_and_a_blank_one_counts_as_none(db):
    o = owner(db)

    assert add(db, o, "Anna")["email"] is None
    assert add(db, o, "Bob", "  ")["email"] is None
    assert add(db, o, "Cy", "")["email"] is None


def test_the_owner_clears_a_players_address(db):
    o = owner(db)
    bob = add(db, o, "Bob", "bob@example.com")

    db.call("save_player", o, bob["id"], "Bob", "")

    assert db.call("list_players", o) == [{"id": bob["id"], "name": "Bob", "email": None}]


def test_the_owner_deletes_a_player(db):
    o = owner(db)
    anna, bob = add(db, o, "Anna"), add(db, o, "Bob")

    db.call("delete_player", o, bob["id"])

    assert db.call("list_players", o) == [anna]


def test_saving_a_player_who_has_been_deleted_returns_nothing(db):
    o = owner(db)
    bob = add(db, o, "Bob")
    db.call("delete_player", o, bob["id"])

    assert db.call("save_player", o, bob["id"], "Bob", None) is None
    assert db.call("list_players", o) == []


# --- what a player must have ------------------------------------------------


def test_names_and_addresses_are_saved_without_surrounding_spaces(db):
    o = owner(db)

    assert add(db, o, "  Anna ", " anna@example.com ") | {"id": 0} == {"id": 0, "name": "Anna", "email": "anna@example.com"}


@pytest.mark.parametrize("name", ["", "   ", None])
def test_a_player_needs_a_name(db, name):
    o = owner(db)

    with pytest.raises(psycopg.errors.IntegrityError):
        add(db, o, name)


@pytest.mark.parametrize("email", ["bob", "bob@", "@example.com", "bob@example", "bob smith@example.com"])
def test_an_address_that_isnt_one_is_refused(db, email):
    o = owner(db)

    with pytest.raises(psycopg.errors.IntegrityError):
        add(db, o, "Bob", email)


# --- owner only ---------------------------------------------------------------


@pytest.mark.parametrize("function, args", [
    ("save_player", (None, "Mallory", "mallory@example.com")),
    ("save_player", (1, "Mallory", None)),
    ("delete_player", (1,)),
    ("list_players", ()),
])
def test_player_functions_refuse_a_member_who_isnt_the_owner(db, function, args):
    o = owner(db)
    add(db, o, "Bob", "bob@example.com")
    friend = member(db, FRIEND, "Friend")

    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.call(function, friend, *args)


def test_a_refused_member_changes_nothing(db):
    o = owner(db)
    bob = add(db, o, "Bob", "bob@example.com")
    friend = member(db, FRIEND, "Friend")

    for call in [
        lambda: db.call("save_player", friend, None, "Mallory", None),
        lambda: db.call("save_player", friend, bob["id"], "Mallory", "mallory@example.com"),
        lambda: db.call("delete_player", friend, bob["id"]),
    ]:
        db.conn.execute("savepoint s")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            call()
        db.conn.execute("rollback to savepoint s")

    assert db.call("list_players", o) == [bob]


def test_a_members_state_never_carries_a_players_email_address(db):
    o = owner(db)
    add(db, o, "Bob", "bob@example.com")
    friend = member(db, FRIEND, "Friend")

    assert "bob@example.com" not in str(db.call("member_state", friend))
    assert "bob@example.com" not in str(db.call("member_state", o))


def test_a_non_owner_sending_no_name_is_still_refused_as_not_the_owner(db):
    owner(db)
    friend = member(db, FRIEND, "Friend")

    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.call("save_player", friend, None, None, None)


def test_a_removed_owner_id_is_refused(db):
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        db.call("list_players", 12345)
