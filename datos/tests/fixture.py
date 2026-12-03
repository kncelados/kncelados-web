"""Fixture compartido: base sqlite en memoria con el mismo esquema y datos sintéticos."""

from __future__ import annotations

import sqlite3

from fetch import SCHEMA


def build_fixture() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.executescript(SCHEMA)
    # Anual 2025 (top 6 sintético) y 1996: la serie anual empieza en 1996.
    annual = [
        (2025, "M", 1, "MATEO", 3142), (2025, "M", 2, "HUGO", 2653),
        (2025, "M", 3, "MARTIN", 2620), (2025, "M", 4, "LEO", 2318),
        (2025, "M", 5, "MANUEL", 2289), (2025, "M", 6, "LUCAS", 2211),
        (2025, "F", 1, "SOFIA", 3569), (2025, "F", 2, "LUCIA", 2771),
        (1996, "M", 1, "DANIEL", 5646), (1996, "M", 2, "ALEJANDRO", 5567),
    ]
    conn.executemany("INSERT INTO annual VALUES (?,?,?,?,?)", annual)
    conn.executemany("INSERT INTO annual_totals VALUES (?,?,?)",
                     [(2025, "M", 165615), (2025, "F", 156069), (1996, "M", 186698)])
    # Cohorte 1980 (profunda) y cohorte 2020 (equivalente para puestos > 100).
    cohort = [
        (1980, "M", 1, "DAVID", 95397, 28.876), (1980, "M", 2, "JAVIER", 67691, 20.490),
        (1980, "M", 3, "ROBERTO", 20252, 6.130), (1980, "M", 4, "ANGEL", 18544, 5.614),
        (1980, "M", 5, "RAFAEL", 17000, 5.100), (1980, "M", 6, "JORGE", 16000, 4.800),
        (1980, "M", 7, "MIGUEL", 15000, 4.500), (1980, "M", 8, "LUCA", 5000, 1.500),
        (1980, "M", 9, "ROBERTO CARLOS", 3000, 0.900),
        (1980, "F", 1, "LAURA", 66325, 20.066), (1980, "F", 2, "LUCA", 4000, 1.200),
        (2020, "M", 1, "MATEO", 80000, 19.0), (2020, "M", 2, "HUGO", 70000, 17.0),
        (2020, "M", 3, "MARTIN", 60000, 15.0), (2020, "M", 4, "LEO", 50000, 12.0),
        (2020, "M", 5, "MANUEL", 40000, 10.0), (2020, "M", 6, "LUCAS", 30000, 8.0),
        (2020, "M", 7, "MIGUEL", 20000, 5.0),
    ]
    conn.executemany("INSERT INTO cohort VALUES (?,?,?,?,?,?)", cohort)
    conn.commit()
    return conn
