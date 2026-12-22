"""Convert an organisation's IATI activity file into the JSON used by the site.

Usage:
  python scripts/build_data.py                       download the sources in config.json
  python scripts/build_data.py --input a.xml b.xml   use local files, in the same order
"""
import argparse
import datetime as dt
import hashlib
import json
import math
import sys
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"
NO_DISAGGREGATION = ("None", "Not disaggregated")
NO_PROGRAMME = "none"


def clean(text):
    return " ".join((text or "").split())


def narrative(element, language):
    """Text in the preferred language, otherwise the first non-empty text."""
    if element is None:
        return ""
    texts = [(n.get(XML_LANG, "").lower(), clean(n.text)) for n in element.findall("narrative")]
    texts = [t for t in texts if t[1]]
    for lang, text in texts:
        if lang == language:
            return text
    return texts[0][1] if texts else ""


def number(value):
    """A finite number, or None when the value is blank or not numeric."""
    try:
        result = float((value or "").strip())
    except ValueError:
        return None
    if not math.isfinite(result):
        return None
    return int(result) if result.is_integer() else result


class TitleSplitter:
    """Splits 'Indicator - Female' into title, disaggregation type and value."""

    def __init__(self, rules):
        known = [(s.casefold(), kind, value)
                 for kind, values in rules.items()
                 for value, spellings in values.items()
                 for s in spellings]
        self.known = sorted(known, key=lambda k: -len(k[0]))
        self.unknown = Counter()

    def split(self, title):
        for suffix, kind, value in self.known:
            ending = " - " + suffix
            if title.casefold().endswith(ending):
                return title[:-len(ending)].strip(), kind, value
        if " - " in title:
            self.unknown[title.rsplit(" - ", 1)[1]] += 1
        return (title, *NO_DISAGGREGATION)


def programme_ids(activities, hierarchy):
    """Map each activity id to the ids of its top-level activities."""
    parents = {i: [] for i in activities}
    for i, activity in activities.items():
        for related in activity.findall("related-activity"):
            ref = clean(related.get("ref"))
            if ref not in activities or ref == i:
                continue
            if related.get("type") == "1":
                parents[i].append(ref)
            elif related.get("type") == "2":
                parents[ref].append(i)

    def is_programme(i):
        return bool(hierarchy) and activities[i].get("hierarchy") == hierarchy

    result = {}
    for start in activities:
        found, seen, queue = [], {start}, [start]
        while queue:
            i = queue.pop()
            if is_programme(i) or not parents[i]:
                if i != start or is_programme(i):
                    found.append(i)
                continue
            for parent in parents[i]:
                if parent not in seen:
                    seen.add(parent)
                    queue.append(parent)
        result[start] = sorted(found)
    # Without a hierarchy rule, a top activity with children is its own programme.
    tops = {p for ids in result.values() for p in ids}
    for i in tops:
        result[i] = [i]
    return result


def values_by_dimension(period, tag, language):
    """Group target or actual elements by their formal IATI dimensions."""
    groups = defaultdict(list)
    for element in period.findall(tag):
        dims = [(clean(d.get("name")), clean(d.get("value"))) for d in element.findall("dimension")]
        dims += [("Location", clean(l.get("ref"))) for l in element.findall("location")]
        groups[tuple(sorted(dims))].append(
            (element.get("value"), narrative(element.find("comment"), language)))
    return groups


def parse(xml):
    root = ET.fromstring(xml)
    if root.tag != "iati-activities":
        raise ValueError(f"Not an IATI activity file: root element is <{root.tag}>")
    return root


def convert(roots, config, today):
    """Combine the files in config["sources"]. The first file that has an activity wins."""
    language = config.get("language", "en").lower()
    splitter = TitleSplitter(config.get("disaggregation", {}))
    activities, source_of, sources = {}, {}, []
    for n, (root, source) in enumerate(zip(roots, config["sources"], strict=True)):
        elements = root.findall("iati-activity")
        for activity in elements:
            activity_id = clean(activity.findtext("iati-identifier"))
            activities.setdefault(activity_id, activity)
            source_of.setdefault(activity_id, n)
        sources.append({"name": source["name"], "url": source["url"], "activities": len(elements),
                        "addAcrossYears": source.get("addAcrossYears", True)})
    programmes_of = programme_ids(activities, config.get("programmeHierarchy"))
    max_year = today.year + config.get("maxYearsAhead", 10)

    out_activities, indicators, indicator_index, series, notes = [], [], {}, [], []
    stats = Counter()

    for activity_id, activity in activities.items():
        results = activity.findall("result")
        if not results:
            continue
        a = len(out_activities)
        out_activities.append({"id": activity_id, "source": source_of[activity_id],
                               "title": narrative(activity.find("title"), language) or activity_id,
                               "programmes": programmes_of[activity_id] or [NO_PROGRAMME]})

        def note(kind, title, text):
            notes.append({"a": a, "kind": kind, "indicator": title, "text": text})

        merged = {}
        for result in results:
            suitable = result.get("aggregation-status") not in ("0", "false")
            for element in result.findall("indicator"):
                stats["indicators"] += 1
                full_title = narrative(element.find("title"), language) or "(untitled indicator)"
                base, kind, value = splitter.split(full_title)
                level, measure = result.get("type") or "9", element.get("measure") or "1"
                key = (level, base.casefold().rstrip(" ."), measure)
                if key not in indicator_index:
                    indicator_index[key] = len(indicators)
                    indicators.append({"level": level, "title": base, "measure": measure})
                periods = element.findall("period")
                if not periods:
                    note("no-period", full_title, "")
                for period in periods:
                    stats["periods"] += 1
                    dates = [clean(d.get("iso-date")) if d is not None else ""
                             for d in (period.find("period-start"), period.find("period-end"))]
                    year = int(dates[1][:4]) if dates[1][:4].isdigit() else None
                    if year is None or not 1950 <= year <= max_year:
                        year = None
                        stats["implausibleYears"] += 1
                        note("year", full_title, f"{dates[0] or '?'} to {dates[1] or '?'}")
                    targets = values_by_dimension(period, "target", language)
                    actuals = values_by_dimension(period, "actual", language)
                    for dims in dict.fromkeys([*actuals, *targets]) or [()]:
                        dkind, dvalue = kind, value
                        if dims:
                            names = [d[0] for d in dims]
                            labels = [d[1] for d in dims]
                            if kind not in ("Total", NO_DISAGGREGATION[0]):
                                names.insert(0, kind)
                                labels.insert(0, value)
                            dkind, dvalue = " x ".join(names), " x ".join(labels)
                        ts, vs = targets.get(dims, []), actuals.get(dims, [])
                        for n in range(max(len(ts), len(vs), 1)):
                            t = ts[n] if n < len(ts) else (None, "")
                            v = vs[n] if n < len(vs) else (None, "")
                            for label, raw in (("target", t[0]), ("result", v[0])):
                                if clean(raw) and number(raw) is None:
                                    note("not-numeric", full_title, f"{label} '{clean(raw)}'")
                            skey = (indicator_index[key], dkind, dvalue, suitable)
                            merged.setdefault(skey, []).append(
                                [*dates, year, number(t[0]), number(v[0]), t[1], v[1]])

        for (i, kind, value, suitable), periods in merged.items():
            periods.sort(key=lambda p: (p[0], p[1]))
            title = indicators[i]["title"]
            title += "" if kind == NO_DISAGGREGATION[0] else f" - {value}"
            for (start, end), n in Counter((p[0], p[1]) for p in periods).items():
                if n > 1:
                    note("repeated", title, f"{n} entries for {start} to {end}")
            if any("cumul" in (p[5] + p[6]).lower() for p in periods):
                note("cumulative", title, "")
            series.append({"a": a, "i": i, "type": kind, "value": value,
                           "sum": suitable, "periods": periods})

    children = Counter(p for i, ids in programmes_of.items() for p in ids if p != i)
    with_periods = {series_["a"] for series_ in series}
    reporting = Counter(p for a in with_periods for p in out_activities[a]["programmes"])
    all_programmes = {p for ids in programmes_of.values() for p in ids}
    programmes = [{"id": p, "title": narrative(activities[p].find("title"), language) or p,
                   "projects": children[p], "reporting": reporting[p]} for p in all_programmes]
    if reporting[NO_PROGRAMME]:
        alone = sum(not ids for ids in programmes_of.values())
        programmes.append({"id": NO_PROGRAMME, "title": "No programme",
                           "projects": alone, "reporting": reporting[NO_PROGRAMME]})
    programmes.sort(key=lambda p: (p["title"].casefold(), p["id"]))

    data = {
        "organisation": config["organisation"],
        "sources": sources,
        "respectAggregationStatus": config.get("respectAggregationStatus", True),
        "stats": {"activities": len(activities), "programmes": len(all_programmes),
                  "indicators": stats["indicators"], "periods": stats["periods"],
                  "implausibleYears": stats["implausibleYears"]},
        "programmes": programmes, "activities": out_activities,
        "indicators": indicators, "series": series, "notes": notes,
    }
    content = json.dumps(data, sort_keys=True, ensure_ascii=False).encode("utf-8")
    # Dates stay out of the hash, so that an unchanged file does not count as a change.
    for source, root in zip(sources, roots):
        source["date"] = (root.get("generated-datetime") or "")[:10]
    head = {"retrieved": today.isoformat(),
            "contentHash": hashlib.sha256(content).hexdigest()}
    return head | data, splitter.unknown


def check_size(new, old):
    """Refuse a source that is empty or lost more than half of its activities."""
    before = {s["url"]: s["activities"] for s in (old or {}).get("sources", [])}
    for source in new["sources"]:
        count, previous = source["activities"], before.get(source["url"], 0)
        if count == 0:
            raise ValueError(f"{source['name']} contains no activities")
        if count * 2 < previous:
            raise ValueError(f"{source['name']} dropped from {previous} to {count} activities; "
                             "keeping the previous data")


def dump(data):
    """JSON with one record per line, so that daily changes stay small in git."""
    parts = []
    for key, value in data.items():
        if isinstance(value, list) and value:
            body = ",\n".join(json.dumps(v, ensure_ascii=False, separators=(",", ":")) for v in value)
            parts.append(f"{json.dumps(key)}:[\n{body}\n]")
        else:
            parts.append(f"{json.dumps(key)}:{json.dumps(value, ensure_ascii=False)}")
    return "{\n" + ",\n".join(parts) + "\n}\n"


def download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "iati-results-lens"})
    with urllib.request.urlopen(request, timeout=300) as response:
        return response.read()


def load(source):
    """Download and parse a source, or use its stored copy when that fails."""
    try:
        return parse(download(source["url"]))
    except (OSError, ET.ParseError, ValueError) as error:
        if not source.get("fallback"):
            raise
        print(f"WARNING: {source['name']}: {error}. Using {source['fallback']} instead.")
        return parse((ROOT / source["fallback"]).read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", type=Path, default=ROOT / "config.json")
    parser.add_argument("--input", type=Path, nargs="+", help="local XML files, instead of downloading")
    parser.add_argument("--output", type=Path, default=ROOT / "site/data/results.json")
    args = parser.parse_args()

    config = json.loads(args.config.read_text(encoding="utf-8"))
    try:
        roots = ([parse(path.read_bytes()) for path in args.input] if args.input
                 else [load(source) for source in config["sources"]])
        data, unknown = convert(roots, config, dt.date.today())
        old = json.loads(args.output.read_text(encoding="utf-8")) if args.output.exists() else None
        check_size(data, old)
    except (OSError, ET.ParseError, ValueError) as error:
        sys.exit(f"ERROR: {error}\nNo data was written.")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix(".tmp")
    temporary.write_text(dump(data), encoding="utf-8", newline="\n")
    temporary.replace(args.output)
    print(json.dumps(data["stats"]))
    for source in data["sources"]:
        print(f"{source['name']}: {source['activities']} activities, dated {source['date'] or 'unknown'}")
    print("Data notes:", dict(Counter(n["kind"] for n in data["notes"])))
    print("Changed:", not old or old.get("contentHash") != data["contentHash"])
    for suffix, n in unknown.most_common():
        print(f"WARNING: unmapped title ending ({n}x): {suffix}")


if __name__ == "__main__":
    main()
