import { P, periodsOf } from "./aggregate.js";
import { T } from "./texts.js";
import { workbook } from "./xlsx.js";

const NOTE_PARTIAL = (n) => `${n} more project(s) not added up; see the rows per project`;
const NOTE_ACROSS = (n) => `${n} project(s) left out of the total and target: not suitable for adding up, or several yearly levels`;
const NOTE_SEPARATE = "Not suitable for adding up; shown per project";

/** One row per year, indicator and disaggregation, plus total and target rows when comparing. */
export function tidyRows(view) {
  const rows = [["Row type", "Year", "Result level", "Indicator", "Disaggregation type",
    "Disaggregation", "Project number", "Project", "Value", "Number of projects", "Note"]];
  for (const { level, indicators } of view.levels) {
    for (const indicator of indicators) {
      for (const row of indicator.rows) {
        const add = (kind, year, id, name, value, projects, note) => rows.push(
          [kind, year, T.levels[level], indicator.title, row.type, row.value, id, name, value, projects, note]);
        const summable = row.separate.length < row.series.length;
        if (summable) {
          const line = (kind, year, c) => add(kind, year, "", "", c.value, c.projects,
            [c.value === null ? T.notReported : "", c.separate ? (kind === "Result" ? NOTE_PARTIAL : NOTE_ACROSS)(c.separate) : ""].filter(Boolean).join("; "));
          row.years.forEach((c, n) => line("Result", view.years[n], c));
          if (view.mode === "upto") {
            line("Total", `up to ${view.year}`, row.total);
            line("Target", `up to ${view.year}`, row.target);
          }
        }
        for (const s of row.separate) {
          s.years.forEach((c, n) => {
            for (const value of c.values.length ? c.values : [null]) {
              add("Result per project", view.years[n], s.activity.id, s.activity.title, value,
                value === null ? 0 : 1, value === null ? `${T.notReported}; ${NOTE_SEPARATE}` : NOTE_SEPARATE);
            }
          });
        }
      }
    }
  }
  return rows;
}

/** The table as shown on the page. */
export function overviewRows(view) {
  const upto = view.mode === "upto";
  const rows = [["Result level", "Indicator", "Disaggregation type", "Disaggregation", "Project",
    ...view.years.map(String), ...(upto ? [T.total, T.target, T.percent] : []), T.reporting, "Note"]];
  for (const { level, indicators } of view.levels) {
    for (const indicator of indicators) {
      for (const row of indicator.rows) {
        const add = (project, f, projects, note) => rows.push([T.levels[level], indicator.title, row.type, row.value,
          project, ...f.years.map((c) => c.value ?? (c.values?.length ? c.values.join("; ") : null)),
          ...(upto ? [f.total.value, f.target.value, f.percent] : []), projects, note]);
        const separate = row.separate.length;
        if (separate < row.series.length) {
          const across = upto ? Math.max(row.total.separate, row.target.separate) : 0;
          add("", row, row.projects, [separate ? NOTE_PARTIAL(separate) : "",
            across ? NOTE_ACROSS(across) : ""].filter(Boolean).join("; "));
        }
        for (const s of row.separate) add(s.activity.title, s, 1, NOTE_SEPARATE);
      }
    }
  }
  return rows;
}

export function detailRows(data, view) {
  const rows = [["Year", "Result level", "Indicator", "Disaggregation type", "Disaggregation", "Project number",
    "Project", "Period start", "Period end", "Result", "Target", "Result comment", "Target comment"]];
  for (const { indicators } of view.levels) {
    for (const indicator of indicators) {
      for (const row of indicator.rows) {
        for (const { activity, period: p } of periodsOf(data, row.series, view.mode, view.year)) {
          rows.push([p[P.year], T.levels[indicator.level], indicator.title, row.type, row.value, activity.id,
            activity.title, p[P.start], p[P.end], p[P.actual], p[P.target], p[P.actualComment], p[P.targetComment]]);
        }
      }
    }
  }
  return rows;
}

export function csv(rows) {
  const field = (value) => {
    if (value === null || value === undefined) return "";
    // Text that starts like a formula could run when the file is opened in Excel.
    const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return "\ufeff" + rows.map((row) => row.map(field).join(",")).join("\r\n") + "\r\n";
}

/** about: [[label, value], ...] describing the selection. */
export function excel(data, view, about) {
  return workbook([
    { name: "Overview", rows: overviewRows(view), widths: [12, 70, 20, 28, 40] },
    { name: "Data", rows: tidyRows(view), widths: [18, 12, 12, 70, 20, 28, 30, 40, 14, 12, 50] },
    { name: "Projects", rows: detailRows(data, view), widths: [8, 12, 70, 20, 28, 30, 40, 12, 12, 12, 12, 50, 50] },
    { name: "About", rows: [["About this file", ""], ...about, ...T.rules.map((r, n) => [n ? "" : "Counting rules", r])], widths: [24, 120] },
  ]);
}

export function save(content, type, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
