import contextlib
import datetime as dt
import io
import json
import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_data as b  # noqa: E402

CONFIG = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
CONFIG["sources"] = [{"name": "One", "url": "http://one"}]
FIXTURE = ROOT / "tests/fixtures/small.xml"


class Conversion(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data, cls.unknown = b.convert([ET.parse(FIXTURE).getroot()], CONFIG, dt.date(2026, 1, 3))

    def activity(self, activity_id):
        return next(a for a in self.data["activities"] if a["id"] == activity_id)

    def series(self, activity_id, title):
        a = self.data["activities"].index(self.activity(activity_id))
        return [s for s in self.data["series"]
                if s["a"] == a and self.data["indicators"][s["i"]]["title"] == title]

    def notes(self, kind):
        return [n for n in self.data["notes"] if n["kind"] == kind]

    def test_programmes(self):
        self.assertEqual(self.activity("P1")["programmes"], ["PROG", "PROG2"])
        self.assertEqual(self.activity("SUB")["programmes"], ["PROG", "PROG2"])
        self.assertEqual(self.activity("LONE")["programmes"], [b.NO_PROGRAMME])
        programmes = {p["id"]: p for p in self.data["programmes"]}
        self.assertEqual(programmes["PROG"]["title"], "Programme")
        self.assertEqual((programmes["PROG"]["projects"], programmes["PROG"]["reporting"]), (2, 2))
        self.assertIn(b.NO_PROGRAMME, programmes)

    def test_programmes_without_hierarchy_rule(self):
        data, _ = b.convert([ET.parse(FIXTURE).getroot()], CONFIG | {"programmeHierarchy": None}, dt.date(2026, 1, 3))
        sub = next(a for a in data["activities"] if a["id"] == "SUB")
        self.assertEqual(sub["programmes"], ["PROG", "PROG2"])

    def test_title_suffixes(self):
        [female] = self.series("P1", "People trained")
        self.assertEqual((female["type"], female["value"]), ("Sex", "Female"))
        [company] = self.series("P1", "Finance")
        self.assertEqual((company["type"], company["value"]), ("Origin", "Non-Dutch companies"))
        self.assertEqual(dict(self.unknown), {"Oak": 1})

    def test_spelling_variants_share_an_indicator(self):
        self.assertEqual(self.series("P1", "People trained")[0]["i"], self.series("LONE", "People trained")[0]["i"])

    def test_formal_dimensions(self):
        plain, split = sorted(self.series("SUB", "People reached"), key=lambda s: s["type"])
        self.assertEqual((plain["type"], plain["periods"][0][4]), ("None", 7))
        self.assertEqual((split["type"], split["value"]), ("age x sex", "youth x female"))
        self.assertEqual(split["periods"][0][3:5], [9, 3])

    def test_year_is_the_end_year(self):
        periods = self.series("P1", "People trained")[0]["periods"]
        self.assertEqual([p[2] for p in periods], [2024, None])
        self.assertEqual(len(self.notes("year")), 1)

    def test_blank_and_text_values_are_not_zero(self):
        self.assertEqual([p[4] for p in self.series("P1", "Finance")[0]["periods"]], [None, None])
        self.assertEqual([n["text"] for n in self.notes("not-numeric")], ["result 'n/a'"])
        for raw in (None, "", " ", "nan", "inf", "1,000"):
            self.assertIsNone(b.number(raw))
        self.assertEqual(b.number("0"), 0)

    def test_aggregation_flag(self):
        self.assertTrue(self.series("P1", "People trained")[0]["sum"])
        self.assertFalse(self.series("SUB", "People reached")[0]["sum"])

    def test_notes(self):
        for kind in ("repeated", "cumulative", "no-period"):
            self.assertEqual(len(self.notes(kind)), 1, kind)

    def test_output_is_valid_json(self):
        self.assertEqual(json.loads(b.dump(self.data)), self.data)


class Safety(unittest.TestCase):
    def test_wrong_file(self):
        with self.assertRaises(ValueError):
            b.parse("<html/>")

    def test_size(self):
        size = lambda n: {"sources": [{"name": "One", "url": "u", "activities": n}]}
        b.check_size(size(50), size(100))
        b.check_size(size(1), None)
        b.check_size(size(1), {"stats": {}})
        with self.assertRaises(ValueError):
            b.check_size(size(49), size(100))
        with self.assertRaises(ValueError):
            b.check_size(size(0), None)


class SeveralSources(unittest.TestCase):
    def test_first_source_wins_and_parents_are_found_across_files(self):
        activity = ('<iati-activity hierarchy="{h}"><iati-identifier>{i}</iati-identifier>'
                    '<title><narrative>{t}</narrative></title>{extra}</iati-activity>')
        result = ('<related-activity type="1" ref="TOP"/><result type="1"><indicator measure="1"><title><narrative>'
                  'N</narrative></title><period><period-end iso-date="2020-12-31"/><actual value="1"/></period>'
                  '</indicator></result>')
        file = lambda *items: ET.fromstring("<iati-activities>" + "".join(items) + "</iati-activities>")
        one = file(activity.format(h=2, i="A", t="new", extra=result))
        two = file(activity.format(h=1, i="A", t="old", extra=result),
                   activity.format(h=2, i="B", t="b", extra=result), activity.format(h=1, i="TOP", t="Top", extra=""))
        config = CONFIG | {"sources": [{"name": "1", "url": "1"}, {"name": "2", "url": "2", "addAcrossYears": False}]}
        data, _ = b.convert([one, two], config, dt.date(2026, 1, 3))
        self.assertEqual([(a["title"], a["source"], a["programmes"]) for a in data["activities"]],
                         [("new", 0, ["TOP"]), ("b", 1, ["TOP"])])
        self.assertEqual([s["addAcrossYears"] for s in data["sources"]], [True, False])

    def test_fallback(self):
        source = {"name": "x", "url": (ROOT / "missing.xml").as_uri(), "fallback": "tests/fixtures/small.xml"}
        with contextlib.redirect_stdout(io.StringIO()) as log:
            self.assertEqual(b.load(source).tag, "iati-activities")
        self.assertIn("WARNING", log.getvalue())
        with self.assertRaises(OSError):
            b.load({"name": "x", "url": source["url"]})


if __name__ == "__main__":
    unittest.main()
