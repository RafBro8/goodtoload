from __future__ import annotations

from collections import Counter
from pathlib import Path

from openpyxl import Workbook

from goodtoload.engine import run_config
from goodtoload.infer import suggest_config

MESSY = """customer_id,email,status,joined,zip,total
C-001,ann@example.com,Active,01/15/2026,60448,120.00
C-002,bob@example,Active,02/03/2026,60448-1234,80.50
C-003,cara@example.com,active,03/10/2026,60423,45.00
C-003,dan@example.com,Active,03/11/2026,60462,10.00
C-005, eve@example.com,Inactive,12/31/2099,60477,-5.00
C-006,fay@example.com,Active,04/01/2026,60448,60.00
C-006,fay@example.com,Active,04/01/2026,60448,60.00
C-008,gus@example.com,Inactive,04/02/2026,60451,
"""

CLEAN = """customer_id,email,status,joined,zip,total
C-001,ann@example.com,Active,01/15/2026,60448,120.00
C-002,bob@example.com,Active,02/03/2026,60448-1234,80.50
C-003,cara@example.com,Inactive,03/10/2026,60423,45.00
C-004,dan@example.com,Active,03/11/2026,60462,10.00
C-005,eve@example.com,Inactive,03/12/2026,60477,0.00
"""


def audit(tmp_path: Path, name: str, text: str):
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    config = suggest_config([path], tmp_path)
    return config, run_config(config, tmp_path)


def test_suggested_rules_read_the_columns_for_what_they_are(tmp_path: Path) -> None:
    config, _ = audit(tmp_path, "customers.csv", MESSY)
    rules = config["datasets"]["customers"]

    assert rules["source"] == "customers.csv"
    assert rules["primary_key"] == "customer_id"
    assert rules["unique_rows"] is True
    fields = rules["fields"]
    assert fields["email"]["type"] == "email"
    assert fields["status"]["consistent_case"] is True
    assert fields["joined"] == {
        "trim": True,
        "type": "date",
        "format": "%m/%d/%Y",
        "not_future": True,
    }
    assert fields["total"]["type"] == "decimal"
    assert fields["total"]["min"] == 0
    assert fields["total"]["required"] is True
    # A ZIP+4 is a correct ZIP code, not a number with a typo in it.
    assert "type" not in fields["zip"]


def test_a_messy_file_reports_exactly_its_real_problems(tmp_path: Path) -> None:
    _, result = audit(tmp_path, "customers.csv", MESSY)

    found = Counter((issue.rule, issue.row_number) for issue in result.issues)
    assert found == Counter(
        {
            ("primary_key_unique", 5): 1,  # C-003 twice
            ("primary_key_unique", 8): 1,  # C-006, the copied row
            ("duplicate_row", 8): 1,
            ("email_format", 3): 1,  # bob@example
            ("extra_spaces", 6): 1,  # " eve@example.com"
            ("inconsistent_spelling", 4): 1,  # active vs Active
            ("not_future", 6): 1,  # joined in 2099
            ("min_value", 6): 1,  # a negative total
            ("required_value", 9): 1,  # the one empty total
        }
    )


def test_a_clean_file_raises_no_false_alarms(tmp_path: Path) -> None:
    _, result = audit(tmp_path, "customers.csv", CLEAN)

    assert result.issues == []
    assert result.quality_score == 100.0


def test_each_sheet_of_a_workbook_is_its_own_dataset(tmp_path: Path) -> None:
    workbook = Workbook()
    products = workbook.active
    products.title = "Products"
    products.append(["sku", "price"])
    for n in range(1, 10):
        products.append([f"A{n}", n + 0.5])
    products.append(["A10", "free"])
    staff = workbook.create_sheet("Staff")
    for row in [["name", "email"], ["Ann", "ann@x.com"], ["Bob", "bob@x.com"]]:
        staff.append(row)
    workbook.create_sheet("Notes")  # empty, so skipped
    workbook.save(tmp_path / "shop.xlsx")

    config = suggest_config([tmp_path / "shop.xlsx"], tmp_path)
    result = run_config(config, tmp_path)

    assert list(config["datasets"]) == ["shop Products", "shop Staff"]
    assert config["datasets"]["shop Products"]["sheet"] == "Products"
    assert [(i.dataset, i.rule, i.actual_value) for i in result.issues] == [
        ("shop Products", "decimal_type", "free")
    ]


def test_a_broken_file_shape_is_reported_whatever_the_rules(tmp_path: Path) -> None:
    _, result = audit(tmp_path, "export.csv", "name,,city\nAnn,1,Mokena\nBob,2,New Lenox,IL\n")

    assert [(i.rule, i.field, i.row_number) for i in result.issues] == [
        ("column_name", "column_2", None),
        ("row_length", None, 3),
    ]
