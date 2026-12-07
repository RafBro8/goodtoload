from __future__ import annotations

from pathlib import Path

import pytest

from goodtoload.engine import load_config, run_config
from goodtoload.infer import suggest_config
from goodtoload.rulesfile import (
    RulesError,
    check_rules,
    dump_rules,
    match_sources,
    parse_rules,
)

ROOT = Path(__file__).resolve().parents[1]


def test_the_sample_rules_files_are_valid() -> None:
    for name in ("ecommerce.yml", "ecommerce-clean.yml"):
        assert check_rules(load_config(ROOT / "rules" / name)) == []


def test_mistakes_are_explained_rather_than_crashing() -> None:
    config = {
        "datasets": {
            "products": {
                "source": "products.csv",
                "colour": "blue",
                "primary_key": "id",
                "fields": {
                    "price": {"type": "money", "min": "zero"},
                    "added": {"type": "date", "format": "%B %Y", "not_future": "yes"},
                    "name": {"min": 0, "allowed_values": []},
                },
                "relationships": [
                    {"field": "maker", "references": {"dataset": "makers", "field": "id"}}
                ],
            }
        },
        "extras": True,
    }

    problems = check_rules(config, columns={"products": ["sku", "price", "added", "name", "maker"]})

    assert problems == [
        "'extras' is not something rules can contain.",
        "products: 'colour' is not a setting GoodToLoad knows.",
        "products: the ID column 'id' is not a column in this file.",
        "products.price: type 'money' is not one GoodToLoad knows. Use decimal, date, email.",
        "products.price: a lowest value only applies to type: decimal.",
        "products.price: the lowest value must be a number.",
        "products.added: date format '%B %Y' is not supported. Use one of %Y-%m-%d, %m/%d/%Y, "
        "%d/%m/%Y, %d.%m.%Y.",
        "products.added: not_future must be true or false.",
        "products.name: a lowest value only applies to type: decimal.",
        "products.name: allowed_values must be a list with at least one value.",
        "products: a relationship points at 'makers', which is not in the rules.",
    ]


def test_unreadable_yaml_says_where() -> None:
    with pytest.raises(RulesError, match=r"on line \d"):
        parse_rules("datasets:\n  a:\n    source: [unclosed\n")
    with pytest.raises(RulesError, match="datasets:"):
        parse_rules("just some words")


def test_suggested_rules_survive_a_round_trip_through_yaml(tmp_path: Path) -> None:
    (tmp_path / "people.csv").write_text(
        "id,email,joined\n1,a@x.com,2026-01-01\n2,b@x.com,2026-01-02\n"
        "3,c@x.com,2026-01-03\n4,d@x.com,2026-01-04\n",
        encoding="utf-8",
    )
    config = suggest_config([tmp_path / "people.csv"], tmp_path)

    text = dump_rules(config)
    again = parse_rules(text)

    assert text.startswith("# GoodToLoad rules.")
    assert again == config
    assert check_rules(again) == []
    assert run_config(again, tmp_path).issues == []


def test_saved_rules_find_their_files_by_name() -> None:
    config = {
        "datasets": {
            "customers": {"source": "data/Customers.csv"},
            "orders": {"source": "C:\\exports\\orders.csv"},
            "payments": {"source": "payments.csv"},
        }
    }

    problems = match_sources(config, ["customers.csv", "orders.csv"])

    assert config["datasets"]["customers"]["source"] == "customers.csv"
    assert config["datasets"]["orders"]["source"] == "orders.csv"
    assert problems == [
        "payments: the rules expect a file called payments.csv, which was not provided."
    ]
