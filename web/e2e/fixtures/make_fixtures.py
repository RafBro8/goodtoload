"""Writes the files e2e/goodtoload.spec.ts drops into the site.

customers-export.csv is what Excel on Windows saves as "CSV" in Europe and
from many older systems: semicolon-separated, Windows-1252, with exactly ten
planted problems. shop.xlsx is a workbook with two sheets of data (three
planted problems) and one empty sheet that should be skipped. orders.json is
a store export with nested fields (four planted problems), and shop.db is a
SQLite database whose declared foreign key catches an order for a customer
who doesn't exist.

  python make_fixtures.py .     (needs openpyxl: pip install -e ".[dev]")
"""

import json
import sqlite3
import sys
from datetime import date
from pathlib import Path

from openpyxl import Workbook

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)

rows = [
    "Customer ID;Name;Email;Status;Joined;ZIP;Total",
    "C-001;Ana Müller;ana@example.com;Active;01/15/2026;60448;120.00",
    "C-002;Bob Ray;bob@example;Active;02/03/2026;60448-1234;80.50",
    "C-003;Cara Diaz;cara@example.com;active;03/10/2026;60423;45.00",
    "C-003;Dan Wu;dan@example.com;Active;03/11/2026;60462;10.00",
    "C-005;Eve Chen; eve@example.com;Inactive;12/31/2099;60477;-5.00",
    "C-006;Fay Ito;fay@example.com;Active;04/01/2026;60448;60.00",
    "C-006;Fay Ito;fay@example.com;Active;04/01/2026;60448;60.00",
    "C-008;Gus Park;gus@example.com;Inactive;04/02/2026;60451;",
    "C-009;Hal Ng;hal@example.com;Active;04/03/2026;60448;25.00;extra",
    "C-010;Ivy Lee;ivy@example.com;Active;04/04/2026;60448;15.00",
]
(out / "customers-export.csv").write_bytes("\r\n".join(rows).encode("cp1252"))

workbook = Workbook()
products = workbook.active
products.title = "Products"
products.append(["SKU", "Product", "Price", "Stock", "Added"])
for n in range(1, 12):
    products.append([f"P-{n:03}", f"Product {n}", 4.5 + n, n * 3, date(2026, 1, n)])
products.append(["P-012", "Gift card", "free", 5, date(2026, 1, 12)])
products.append(["P-013", "Mug", 9.99, -2, date(2026, 1, 13)])
staff = workbook.create_sheet("Staff")
staff.append(["Name", "Email", "Role"])
staff_rows = [
    ("Ann", "Owner"),
    ("Bob", "Stylist"),
    ("Cy", "stylist"),
    ("Di", "Stylist"),
    ("Ed", "Stylist"),
]
for name, role in staff_rows:
    staff.append([name, f"{name.lower()}@shop.com", role])
workbook.create_sheet("Notes")
workbook.save(out / "shop.xlsx")

# A store export as JSON: orders with a nested customer and line items, and
# four planted problems (a bad email, a repeated id, a negative total and a
# town spelled two ways).
orders = []
towns = ["Mokena", "Frankfort", "Mokena", "Orland Park", "Mokena", "Frankfort", "Mokena", "Lemont"]
for n in range(1, 9):
    orders.append(
        {
            "id": 1000 + n,
            "email": f"buyer{n}@example.com",
            "total_price": f"{n * 12.5:.2f}",
            "created_at": f"2026-11-{n + 10:02}",
            "customer": {"first_name": f"Buyer {n}", "town": towns[n - 1]},
            "line_items": [{"sku": f"P-{n:03}", "quantity": 1}],
        }
    )
orders[2]["email"] = "buyer3@example"
orders[4]["id"] = 1004
orders[5]["total_price"] = "-12.00"
orders[6]["customer"]["town"] = "mokena"
(out / "orders.json").write_text(json.dumps({"orders": orders}, indent=2), encoding="utf-8")

# A SQLite database whose tables declare their keys: order C belongs to a
# customer who doesn't exist, which only the declared link can catch.
db_path = out / "shop.db"
db_path.unlink(missing_ok=True)
db = sqlite3.connect(db_path)
db.executescript(
    """
    CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT, town TEXT);
    CREATE TABLE orders (
        order_no TEXT PRIMARY KEY,
        customer_id INTEGER REFERENCES customers(id),
        total REAL
    );
    INSERT INTO customers VALUES
        (1, 'ann@example.com', 'Mokena'), (2, 'bob@example.com', 'Frankfort'),
        (3, 'cy@example.com', 'Mokena'), (4, 'di@example.com', 'Orland Park'),
        (5, 'ed@example.com', 'Mokena');
    INSERT INTO orders VALUES
        ('A', 1, 10.5), ('B', 2, 20.0), ('C', 9, 15.0), ('D', 3, 5.25), ('E', 4, 8.0);
    """
)
db.commit()
db.close()

# A bakery workbook with nothing linking its sheets and no totals checked:
# what the rule editor adds. Order O3 is for a customer who doesn't exist,
# and O2's total isn't quantity times price (2 x 5.50 is 11.00).
bakery = Workbook()
customers = bakery.active
customers.title = "Customers"
customers.append(["customer_id", "name"])
for row in [("C1", "Ana"), ("C2", "Ben"), ("C3", "Chloe")]:
    customers.append(row)
bakery_orders = bakery.create_sheet("Orders")
bakery_orders.append(["order_id", "customer_id", "quantity", "unit_price", "line_total"])
for row in [
    ("O1", "C1", 2, 8.50, 17.00),
    ("O2", "C2", 2, 5.50, 12.00),
    ("O3", "C9", 1, 7.00, 7.00),
    ("O4", "C3", 3, 3.75, 11.25),
]:
    bakery_orders.append(row)
bakery.save(out / "bakery.xlsx")
print("written to", out)
