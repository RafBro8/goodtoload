"""Row rules that check one column against two others, and the messages
a person reads when a value is wrong."""

from __future__ import annotations

from pathlib import Path

from goodtoload.engine import parse_calculation, run_config
from goodtoload.rulesfile import check_rules

ORDERS = """order_id,status,quantity,unit_price,line_total
1,Paid,2,8.50,17.00
2,Paid,2,5.50,12.00
3,Paid,3,0.10,0.30
4,Paid,free,2.95,8.85
5,Pending,1,7.00,9.00
"""

TOTALS = {
    "name": "total_is_quantity_times_price",
    "field": "line_total",
    "calculation": "quantity * unit_price",
}


def orders_rules(rule: dict) -> dict:
    return {
        "datasets": {
            "orders": {
                "source": "orders.csv",
                "required_columns": ["quantity", "unit_price", "line_total"],
                "row_rules": [rule],
            }
        }
    }


def run(tmp_path: Path, rule: dict):
    (tmp_path / "orders.csv").write_text(ORDERS, encoding="utf-8")
    return run_config(orders_rules(rule), tmp_path)


def test_a_calculation_flags_the_row_that_does_not_add_up(tmp_path: Path) -> None:
    result = run(tmp_path, TOTALS)

    # Order 2 is wrong; 0.10 x 3 agrees to the cent; "free" isn't a number,
    # so its own check reports it, not this one; order 5 is 9.00 against 7.00.
    assert [i.row_number for i in result.issues] == [3, 6]
    assert result.issues[0].message == (
        "line_total is 12.00, but quantity × unit_price is 11.00."
    )


def test_a_calculation_honours_when(tmp_path: Path) -> None:
    rule = {**TOTALS, "when": {"field": "status", "equals": "Paid"}}
    assert [i.row_number for i in run(tmp_path, rule).issues] == [3]


def test_calculations_read_every_operator_and_names_with_spaces() -> None:
    assert parse_calculation("quantity * unit_price") == ("quantity", "*", "unit_price")
    assert parse_calculation("subtotal+tax") == ("subtotal", "+", "tax")
    assert parse_calculation("Unit Cost - Discount") == ("Unit Cost", "-", "Discount")
    assert parse_calculation("total / count") == ("total", "/", "count")
    assert parse_calculation("quantity") is None
    assert parse_calculation(12) is None


def test_division_by_zero_is_skipped_not_a_crash(tmp_path: Path) -> None:
    (tmp_path / "orders.csv").write_text("total,count,average\n10,0,5\n10,2,5\n", encoding="utf-8")
    rule = {"name": "average", "field": "average", "calculation": "total / count"}
    config = {"datasets": {"orders": {"source": "orders.csv", "row_rules": [rule]}}}
    assert run_config(config, tmp_path).issues == []


def test_a_formula_written_as_must_equal_is_caught_before_it_flags_every_row() -> None:
    rule = {"name": "totals", "field": "line_total", "must_equal": "quantity * unit_price"}
    assert check_rules(orders_rules(rule)) == [
        "orders: row rule 'totals' would compare line_total with the words "
        "'quantity * unit_price'. To check the sum, write calculation: "
        "quantity * unit_price instead of must_equal."
    ]
    # A real value that happens to contain a slash is left alone.
    not_a_formula = {"name": "na", "field": "line_total", "must_equal": "N/A"}
    assert check_rules(orders_rules(not_a_formula)) == []


def test_a_calculation_must_name_real_columns_and_an_operator() -> None:
    columns = {"orders": ["quantity", "unit_price", "line_total"]}
    bad_column = orders_rules({**TOTALS, "name": "t", "calculation": "qty * unit_price"})
    assert check_rules(bad_column, columns) == [
        "orders: row rule 't' uses 'qty' is not a column in this file."
    ]
    no_operator = orders_rules({**TOTALS, "calculation": "quantity"})
    assert "a calculation is two columns" in check_rules(no_operator)[0]
    both = orders_rules({**TOTALS, "must_equal": 1})
    assert "either must_equal or calculation" in check_rules(both)[0]


def test_the_stray_space_message_shows_where_the_space_is(tmp_path: Path) -> None:
    csv = 'city\n" Mokena"\n"Frankfort "\n" Lenox "\nMokena\n'
    (tmp_path / "people.csv").write_text(csv, encoding="utf-8")
    config = {"datasets": {"people": {"source": "people.csv", "fields": {"city": {"trim": True}}}}}
    messages = [i.message for i in run_config(config, tmp_path).issues]
    assert messages == [
        "Value ' Mokena' has a space before it.",
        "Value 'Frankfort ' has a space after it.",
        "Value ' Lenox ' has spaces before and after it.",
    ]
