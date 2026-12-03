"""Tests de la lógica de equivalencia (se ejecutan con `python3 -m unittest`).

La base se construye en memoria con el mismo esquema que data/nombres.db y datos
sintéticos: los tests no dependen de la descarga ni de la red.
"""

from __future__ import annotations

import unittest

import logic


from tests.fixture import build_fixture


class TestNormalization(unittest.TestCase):
    def test_accents_are_stripped_like_ine(self):
        self.assertEqual(logic.norm("Sofía"), "SOFIA")
        self.assertEqual(logic.norm("Martín"), "MARTIN")

    def test_enye_is_preserved(self):
        self.assertEqual(logic.norm("Iñaki"), "IÑAKI")

    def test_compound_names_collapse_spaces(self):
        self.assertEqual(logic.norm("  María   Carmen "), "MARIA CARMEN")
        self.assertEqual(logic.norm("José-Luis"), "JOSE LUIS")

    def test_variants_are_not_merged(self):
        self.assertNotEqual(logic.norm("Robert"), logic.norm("Roberto"))


class TestDecade(unittest.TestCase):
    def test_decades(self):
        self.assertEqual(logic.decade_of(1988), 1980)
        self.assertEqual(logic.decade_of(1996), 1990)
        self.assertEqual(logic.decade_of(1925), 1920)
        self.assertEqual(logic.decade_of(2019), 2010)
        self.assertEqual(logic.decade_of(2024), 2020)


class TestHistory(unittest.TestCase):
    def setUp(self):
        self.conn = build_fixture()

    def tearDown(self):
        self.conn.close()

    def test_annual_lookup_is_exact(self):
        hit = logic.find_history(self.conn, "Mateo", 2025, "M")
        self.assertEqual((hit.tier, hit.rank, hit.count), ("annual", 1, 3142))
        self.assertEqual(hit.name, "MATEO")

    def test_pre_1996_falls_back_to_decade_cohort(self):
        hit = logic.find_history(self.conn, "roberto", 1988, "M")
        self.assertEqual((hit.tier, hit.rank), ("cohort", 3))
        self.assertEqual(hit.decade, 1980)

    def test_unknown_name_returns_none(self):
        self.assertIsNone(logic.find_history(self.conn, "Zzz", 1988, "M"))

    def test_variant_is_not_substituted(self):
        # ROBERT no está en la cohorte: no debe devolver ROBERTO.
        self.assertIsNone(logic.find_history(self.conn, "Robert", 1988, "M"))

    def test_sex_inference(self):
        self.assertEqual(logic.infer_sex(self.conn, "Laura"), ["F"])
        self.assertEqual(logic.infer_sex(self.conn, "Roberto"), ["M"])
        self.assertEqual(logic.infer_sex(self.conn, "Zzz"), [])


class TestCounterpart(unittest.TestCase):
    def setUp(self):
        self.conn = build_fixture()

    def tearDown(self):
        self.conn.close()

    def test_rank_maps_to_same_position_2025(self):
        hit = logic.find_history(self.conn, "Roberto", 1988, "M")
        cur = logic.current_counterpart(self.conn, hit)
        self.assertEqual((cur["tier"], cur["name"], cur["rank"]), ("annual", "MARTIN", 3))

    def test_rank_beyond_top100_uses_2020_cohort_proxy(self):
        hit = logic.HistHit(name="RARO", sex="M", year=1988, tier="cohort", rank=7,
                            count=10, decade=1980, permil=0.1, total=None)
        cur = logic.current_counterpart(self.conn, hit)
        self.assertEqual((cur["tier"], cur["name"]), ("cohort", "MIGUEL"))

    def test_current_year_absent_reports_last_available(self):
        self.assertEqual(logic.latest_annual_year(self.conn, "M"), 2025)


class TestReliability(unittest.TestCase):
    def test_grades(self):
        self.assertEqual(logic.reliability("annual", "annual", 50), "alta")
        self.assertEqual(logic.reliability("cohort", "annual", 50), "media")
        self.assertEqual(logic.reliability("annual", "cohort", 50), "media-baja")
        self.assertEqual(logic.reliability("cohort", "cohort", 50), "baja")

    def test_boundary_is_low_reliability(self):
        self.assertEqual(logic.reliability("cohort", "cohort", 4999), "muy baja")


class TestCohortLabels(unittest.TestCase):
    def test_labels(self):
        self.assertEqual(logic.cohort_label(1920), "nacidos antes de 1930")
        self.assertEqual(logic.cohort_label(1980), "nacidos en 1980-1989")
        self.assertEqual(logic.cohort_label(2020), "nacidos en 2020-2024")


class TestRender(unittest.TestCase):
    def setUp(self):
        self.conn = build_fixture()

    def tearDown(self):
        self.conn.close()

    def test_required_format_lines(self):
        rep = logic.build_report(self.conn, "Roberto", 1988, "M")
        text = logic.render(rep, "Roberto")
        for line in (
            "Tu nombre en la actualidad",
            "* Nombre original: Roberto  (INE: ROBERTO)",
            "* Año de nacimiento: 1988",
            "* País: España",
            "* Sexo: hombre",
            "* Posición histórica: 3 ",
            "* Año del ranking actual: 2025",
            "* Nombre equivalente actual: Martin",
            "Explicación: Si hubieras nacido en 2025, tu nombre habría sido Martin",
            "Fiabilidad: MEDIA",
        ):
            self.assertIn(line, text)

    def test_pre_1996_and_post_1996_cohort_wording(self):
        old = logic.render(logic.build_report(self.conn, "Roberto", 1988, "M"), "Roberto")
        self.assertIn("no hay ranking anual antes de 1996", old)
        new_rep = logic.Report(hist=logic.HistHit(name="ROBERTO", sex="M", year=2005,
                                                  tier="cohort", rank=3, count=10,
                                                  decade=2000),
                               current=None, reliability="baja", annual_year=2025, annual_top=6)
        self.assertIn("fuera del top 100 anual de 2005", logic.render(new_rep, "Roberto"))

    def test_variants_are_reported_not_merged(self):
        # ROBERT no existe en la cohorte del fixture: no debe resolverse a ROBERTO.
        with self.assertRaises(LookupError):
            logic.build_report(self.conn, "Robert", 1988, "M")

    def test_similar_names_lists_variant(self):
        hit = logic.HistHit(name="ROBERT", sex="M", year=1988, tier="cohort", rank=3,
                            count=20, decade=1980)
        names = [n for _, n, _ in logic.similar_names(self.conn, hit)]
        self.assertIn("ROBERTO", names)

    def test_strict_mode_hides_variants(self):
        rep = logic.Report(
            hist=logic.HistHit(name="ROBERTO", sex="M", year=1988, tier="cohort", rank=3,
                               count=10, decade=1980),
            current=None, reliability="baja", annual_year=2025, annual_top=6,
            similar=[(251, "ROBERT", 1365)],
            other_sex_note="«ROBERTO» también figura como nombre de mujer (puesto 900).")
        normal = logic.render(rep, "Roberto")
        strict = logic.render(rep, "Roberto", strict=True)
        self.assertIn("Variantes próximas", normal)
        self.assertIn("también figura", normal)
        self.assertNotIn("Variantes próximas", strict)
        self.assertNotIn("también figura", strict)
        self.assertNotIn("ROBERT (puesto", strict)
        # El formato exigido no se toca en modo estricto.
        for line in ("Tu nombre en la actualidad", "* Nombre original: Roberto  (INE: ROBERTO)",
                     "* País: España", "* Posición histórica: 3 ", "Fiabilidad: BAJA"):
            self.assertIn(line, strict)


if __name__ == "__main__":
    unittest.main()
