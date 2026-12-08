"""Every UPDATE and DELETE in a function has a WHERE clause.

Supabase loads pg_safeupdate for requests through its API, which refuses an UPDATE or
DELETE without one ("UPDATE requires a WHERE clause"). The test database doesn't have
it, so a function that breaks the rule passes every other test and fails in production.
Only each function's latest definition counts: an earlier one was replaced.
"""

import re
from pathlib import Path

MIGRATIONS = sorted((Path(__file__).resolve().parent.parent / "supabase" / "migrations").glob("*.sql"))
FUNCTION = re.compile(r"create (?:or replace )?function (\w+)\(.*?\$\$(.*?)\$\$", re.S | re.I)
# The statement from `update <table> [alias] set` or `delete from` to its semicolon or
# the end of the body.
WRITE = re.compile(r"\b(?:update\s+\w+(?:\s+\w+)?\s+set|delete\s+from)\b[^;]*", re.I)


def latest_functions():
    latest = {}
    for path in MIGRATIONS:
        for name, body in FUNCTION.findall(path.read_text()):
            latest[name] = (path.name, body)
    return latest


def test_every_update_and_delete_in_a_function_has_a_where_clause():
    offences = [
        f"{file}: {name}: {' '.join(write.split())[:80]}"
        for name, (file, body) in latest_functions().items()
        for write in WRITE.findall(body)
        if not re.search(r"\bwhere\b", write, re.I)
    ]
    assert latest_functions()
    assert offences == []
