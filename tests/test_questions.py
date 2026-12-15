"""The quick questions: checks the suggestions could not decide on their own."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from goodtoload.engine import load_dataset, run_config
from goodtoload.infer import open_questions, suggest_config

# Messy enough that no check is switched on for customer_id, email, amount or
# order_date: each is too far from agreeing with itself.
MESSY = """customer_id,email,amount,order_date,price,notes
C-1,ann@example.com,10.00,01/15/2026,5,first
C-1,bob@example,N/A,02/03/2026,-1,second
C-2,not given,ten,soon,-2,third
C-2,,-5,03/10/2026,-3,fourth
C-3,x,12,unknown,4,fifth
"""

CLEAN = """customer_id,email,status,joined,zip,total
C-001,ann@example.com,Active,01/15/2026,60448,120.00
C-002,bob@example.com,Active,02/03/2026,60448-1234,80.50
C-003,cara@example.com,Inactive,03/10/2026,60423,45.00
C-004,dan@example.com,Active,03/11/2026,60462,10.00
C-005,eve@example.com,Inactive,03/12/2026,60477,0.00
"""


def questions_for(tmp_path: Path, text: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    path = tmp_path / "orders.csv"
    path.write_text(text, encoding="utf-8")
    config = suggest_config([path], tmp_path)
    loaded = {"orders": load_dataset("orders", path)}
    return config, open_questions(config, loaded)


def answer_yes(config: dict[str, Any], questions: list[dict[str, Any]]) -> dict[str, Any]:
    """What the page does with a yes: merge each question's change into the rules."""
    for q in questions:
        rules = config["datasets"][q["dataset"]]
        if "primary_key" in q["patch"]:
            rules["primary_key"] = q["patch"]["primary_key"]
        else:
            rules.setdefault("fields", {}).setdefault(q["column"], {}).update(q["patch"]["field"])
    return config


def test_messy_columns_named_for_a_check_get_a_question(tmp_path: Path) -> None:
    _, questions = questions_for(tmp_path, MESSY)
    by_column = {q["column"]: q for q in questions}

    assert {q["column"]: q["id"].split("\u0000")[2] for q in questions} == {
        "customer_id": "unique",
        "email": "email",
        "amount": "number",
        "order_date": "date",
        "price": "not_negative",
    }
    assert by_column["customer_id"]["patch"] == {"primary_key": "customer_id"}
    assert by_column["email"]["patch"] == {"field": {"type": "email"}}
    assert by_column["amount"]["patch"] == {"field": {"type": "decimal", "min": 0}}
    assert by_column["price"]["patch"] == {"field": {"min": 0}}
    # Written the way most of the column is, and an order date is never ahead.
    assert by_column["order_date"]["patch"] == {
        "field": {"type": "date", "format": "%m/%d/%Y", "not_future": True}
    }
    assert by_column["order_date"]["question"] == (
        "Should order_date always be a real date, written like 03/31/2026 and never in the future?"
    )
    assert by_column["email"]["not_checked"] == "whether email holds real email addresses"


def test_saying_yes_finds_the_problems_the_suggestions_missed(tmp_path: Path) -> None:
    config, questions = questions_for(tmp_path, MESSY)
    before = run_config(config, tmp_path).issues

    config = answer_yes(config, questions)
    after = run_config(config, tmp_path).issues

    assert len(after) > len(before)
    found = {(issue.field, issue.row_number) for issue in after}
    assert ("customer_id", 3) in found  # the second C-1
    assert ("email", 3) in found  # bob@example
    assert ("amount", 4) in found  # ten
    assert ("order_date", 4) in found  # soon
    assert ("price", 3) in found  # -1

    # Every question is now answered by a check, so none is asked again.
    loaded = {"orders": load_dataset("orders", tmp_path / "orders.csv")}
    assert open_questions(config, loaded) == []


def test_tidy_data_raises_no_questions(tmp_path: Path) -> None:
    _, questions = questions_for(tmp_path, CLEAN)
    assert questions == []


def test_a_linked_column_is_not_asked_to_be_unique(tmp_path: Path) -> None:
    config, _ = questions_for(tmp_path, MESSY)
    config["datasets"]["orders"]["relationships"] = [
        {"field": "customer_id", "references": {"dataset": "orders", "field": "notes"}}
    ]
    loaded = {"orders": load_dataset("orders", tmp_path / "orders.csv")}
    assert "customer_id" not in {q["column"] for q in open_questions(config, loaded)}


def test_a_tiny_file_with_a_repeated_id_says_so_in_the_question(tmp_path: Path) -> None:
    # Two rows are too few to infer a key, so the uniqueness check is only a
    # question. The question names the repeat, so it is not silently missed.
    config, questions = questions_for(tmp_path, "customer_id,name\nC1,Ann\nC1,Bob\n")
    unique = next(q for q in questions if q["id"].endswith("\u0000unique"))
    assert unique["question"] == (
        "customer_id C1 appears 2 times. Should every customer_id be different, one per row?"
    )
    assert run_config(config, tmp_path).issues == []

    found = run_config(answer_yes(config, [unique]), tmp_path).issues
    assert [(issue.field, issue.row_number) for issue in found] == [("customer_id", 3)]


def test_the_question_counts_other_repeats_and_stays_plain_without_any(tmp_path: Path) -> None:
    _, questions = questions_for(tmp_path, MESSY)
    unique = next(q for q in questions if q["column"] == "customer_id")
    assert unique["question"].startswith(
        "customer_id C-1 appears 2 times, and 1 other value repeats. "
    )

    _, questions = questions_for(tmp_path, "customer_id,name\nC1,Ann\nC2,Bob\n")
    unique = next(q for q in questions if q["column"] == "customer_id")
    assert unique["question"] == "Should every customer_id be different, one per row?"
