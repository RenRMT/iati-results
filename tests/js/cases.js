// Test cases shared by Node (cases.test.mjs) and the browser (index.html).
import { availableYears, defaultYear, overview, selectNotes } from "../../site/js/aggregate.js";
import { csv, detailRows, overviewRows, tidyRows } from "../../site/js/export.js";
import { workbook } from "../../site/js/xlsx.js";

function equal(actual, expected) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) throw new Error(`expected ${e}, got ${a}`);
}

const period = (year, actual, target = null, comment = "") => [`${year}-01-01`, `${year}-12-31`, year, target, actual, "", comment];
const series = (a, i, type, value, periods, sum = true) => ({ a, i, type, value, sum, periods });
const data = {
  respectAggregationStatus: true,
  sources: [{ addAcrossYears: true }, { addAcrossYears: false }],
  activities: [
    { id: "A", source: 0, title: "Alpha", programmes: ["X", "Y"] },
    { id: "B", source: 0, title: "Beta", programmes: ["X"] },
    { id: "C", source: 0, title: "Gamma", programmes: ["Y"] },
  ],
  indicators: [
    { level: "1", title: "Trained", measure: "1" },
    { level: "2", title: "Share", measure: "2" },
    { level: "3", title: "Policy", measure: "5" },
  ],
  series: [
    series(0, 0, "Total", "Total", [period(2022, 10, 100), period(2023, 0.1), period(2023, 0.2), period(2025, 7, 50)]),
    series(1, 0, "Total", "Total", [period(2022, 5), period(2023, null, 20)]),
    series(2, 0, "Total", "Total", [period(2022, 1000)], false),
    series(0, 0, "Sex", "Female", [period(2022, 4)]),
    series(0, 1, "None", "Not disaggregated", [period(2023, 40, 80)]),
    series(1, 1, "None", "Not disaggregated", [period(2023, 60)]),
    series(1, 2, "None", "Not disaggregated", [period(2023, null, null, "=New, law")]),
    series(2, 0, "Age", "Youth", [["2024-01-01", "2204-12-31", null, null, 9, "", ""]]),
  ],
  notes: [{ a: 0, kind: "year" }, { a: 2, kind: "year" }],
};
const pick = (extra) => ({ programme: "", projects: null, level: "", mode: "upto", year: 2023, ...extra });
const row = (view, title, value) => view.levels.flatMap((l) => l.indicators).find((i) => i.title === title)?.rows.find((r) => r.value === value);

export const cases = [
  ["sums across projects and leaves out unsuitable results", () => {
    const r = row(overview(data, pick({ mode: "year", year: 2022 })), "Trained", "Total");
    equal(r.years, [{ value: 15, projects: 2, separate: 1 }]);
    equal(r.separate[0].years[0].value, 1000);
  }],
  ["the aggregation flag can be switched off", () => {
    const r = row(overview({ ...data, respectAggregationStatus: false }, pick({ mode: "year", year: 2022 })), "Trained", "Total");
    equal(r.years, [{ value: 1015, projects: 3, separate: 0 }]);
  }],
  ["compares years, with total and target up to the selected year only", () => {
    const view = overview(data, pick());
    const r = row(view, "Trained", "Total");
    equal(view.years, [2022, 2023]);
    equal(r.years.map((c) => c.value), [15, 0.3]);
    equal([r.total.value, r.target.value, r.percent], [15.3, 120, 12.75]);
  }],
  ["yearly levels are added across projects, but not across years", () => {
    const levels = {
      ...data,
      activities: [data.activities[0], { ...data.activities[1], source: 1 }, { ...data.activities[2], source: 1 }],
      series: [
        series(0, 0, "Total", "Total", [period(2022, 1, 1), period(2023, 2)]),
        series(1, 0, "Total", "Total", [period(2022, 100, 50), period(2023, 90)]),
        series(2, 0, "Total", "Total", [period(2023, 10, 20)]),
      ],
    };
    const r = row(overview(levels, pick()), "Trained", "Total");
    equal(r.years.map((c) => c.value), [101, 102]);
    equal(r.total, { value: 13, projects: 2, separate: 1 });
    equal(r.target, { value: 21, projects: 2, separate: 1 });
    equal(row(overview(levels, pick({ year: 2022 })), "Trained", "Total").total.value, 101);
  }],
  ["never sums percentages", () => {
    const r = row(overview(data, pick()), "Share", "Not disaggregated");
    equal([r.years[1].value, r.total.value, r.target.value, r.percent], [null, null, null, null]);
    equal(r.separate.map((s) => s.years[1].value), [40, 60]);
  }],
  ["a disaggregation without a figure is not reported, not zero", () => {
    equal(row(overview(data, pick()), "Trained", "Female").years.map((c) => c.value), [4, null]);
  }],
  ["no percentage without a target", () => {
    equal(row(overview(data, pick()), "Trained", "Female").percent, null);
  }],
  ["periods without a plausible year are left out", () => {
    equal(row(overview(data, pick({ year: 2025 })), "Trained", "Youth"), undefined);
  }],
  ["filters by programme, project and level", () => {
    equal(overview(data, pick({ programme: "Y" })).projects, 2);
    equal(row(overview(data, pick({ projects: new Set(["B"]) })), "Trained", "Total").total.value, 5);
    equal(overview(data, pick({ projects: new Set() })).levels, []);
    equal(overview(data, pick({ level: "2" })).levels.map((l) => l.level), ["2"]);
    equal(selectNotes(data, pick({ programme: "X" })).length, 1);
  }],
  ["a project in two programmes counts once", () => {
    equal(overview(data, pick()).projects, 3);
  }],
  ["total comes first, levels in order", () => {
    const view = overview(data, pick());
    equal(view.levels.map((l) => l.level), ["1", "2", "3"]);
    equal(view.levels[0].indicators[0].rows.map((r) => r.value), ["Total", "Female"]);
  }],
  ["years and default year", () => {
    equal(availableYears(data), [2025, 2023, 2022]);
    equal(defaultYear([2027, 2025, 2023], new Date(2026, 5, 1)), 2025);
  }],
  ["CSV rows carry every value once", () => {
    const rows = tidyRows(overview(data, pick())).slice(1);
    const values = (kind, title) => rows.filter((r) => r[0] === kind && r[3] === title && r[5] !== "Female").map((r) => r[8]);
    equal(values("Result", "Trained"), [15, 0.3]);
    equal(values("Total", "Trained"), [15.3]);
    equal(values("Target", "Trained"), [120]);
    equal(values("Result", "Share"), []);
    equal(values("Result per project", "Share"), [null, 40, null, 60]);
    equal(values("Result per project", "Trained"), [1000, null]);
    equal(tidyRows(overview(data, pick({ mode: "year" }))).some((r) => ["Total", "Target"].includes(r[0])), false);
  }],
  ["overview rows have as many columns as the header", () => {
    const rows = overviewRows(overview(data, pick()));
    equal(rows.every((r) => r.length === rows[0].length), true);
  }],
  ["details include comments", () => {
    equal(detailRows(data, overview(data, pick())).some((r) => r[11] === "=New, law"), true);
  }],
  ["CSV quotes text and disarms formulas", () => {
    equal(csv([["=New, law", 'a "b"', -5, null, "-x"]]), "\ufeff\"'=New, law\",\"a \"\"b\"\"\",-5,,'-x\r\n");
  }],
  ["the Excel file is a zip with escaped text", () => {
    const bytes = workbook([{ name: "A", rows: [["h"], ["<b> & \u0001"], [1.5]] }]);
    equal([...bytes.slice(0, 4)], [80, 75, 3, 4]);
    const text = new TextDecoder().decode(bytes);
    equal(text.includes("&lt;b&gt; &amp; </t>") && text.includes("<v>1.5</v>"), true);
  }],
];
