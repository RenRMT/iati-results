// All counting rules. No page code here, so the rules can be tested on their own.

export const LEVEL_ORDER = ["1", "2", "3", "9"];
const TYPE_ORDER = ["Total", "None", "Sex", "Age"];
// Position of each field in a period record in results.json.
export const P = { start: 0, end: 1, year: 2, target: 3, actual: 4, targetComment: 5, actualComment: 6 };

const round = (n) => Math.round(n * 1e6) / 1e6;
const total = (values) => (values.length ? round(values.reduce((a, b) => a + b, 0)) : null);

/** Only counts (measure 1) that the publisher marks as suitable may be added up. */
export function canSum(data, series) {
  return data.indicators[series.i].measure === "1" &&
    (series.sum || !data.respectAggregationStatus);
}

/**
 * Some sources report yearly levels (such as jobs in that year) or repeat earlier figures.
 * Several figures of one project may then not be added up into a total across years.
 */
function canTotal(data, series, inScope) {
  if (data.sources[data.activities[series.a].source].addAcrossYears) return true;
  return [P.actual, P.target].every((field) =>
    series.periods.filter((p) => inScope(p) && p[field] !== null).length <= 1);
}

/** selection: { programme: id|"", projects: Set of activity ids|null, level: ""|"1".. } */
export function selectSeries(data, selection) {
  return data.series.filter((s) => {
    const activity = data.activities[s.a];
    return (!selection.programme || activity.programmes.includes(selection.programme)) &&
      (!selection.projects || selection.projects.has(activity.id)) &&
      (!selection.level || data.indicators[s.i].level === selection.level);
  });
}

/** Years with at least one reported result, newest first. */
export function availableYears(data) {
  const years = new Set();
  for (const s of data.series) {
    for (const p of s.periods) {
      if (p[P.year] !== null && (p[P.actual] !== null || p[P.actualComment])) years.add(p[P.year]);
    }
  }
  return [...years].sort((a, b) => b - a);
}

export function defaultYear(years, today = new Date()) {
  return years.find((y) => y < today.getFullYear()) ?? years[0] ?? null;
}

/** One figure. value null means not reported; separate counts projects left out of the sum. */
function cell(data, seriesList, inScope, field, acrossYears = false) {
  const summed = [];
  const summedProjects = new Set();
  const separateProjects = new Set();
  for (const s of seriesList) {
    const values = s.periods.filter((p) => inScope(p) && p[field] !== null).map((p) => p[field]);
    if (!values.length) continue;
    if (canSum(data, s) && (!acrossYears || canTotal(data, s, inScope))) {
      summed.push(...values);
      summedProjects.add(s.a);
    } else {
      separateProjects.add(s.a);
    }
  }
  return { value: total(summed), projects: summedProjects.size, separate: separateProjects.size };
}

function figures(data, seriesList, years) {
  const upTo = (p) => p[P.year] !== null && years.includes(p[P.year]);
  const result = {
    years: years.map((y) => cell(data, seriesList, (p) => p[P.year] === y, P.actual)),
    total: cell(data, seriesList, upTo, P.actual, true),
    target: cell(data, seriesList, upTo, P.target, true),
  };
  result.percent = result.target.value > 0 && result.total.value !== null
    ? round((result.total.value / result.target.value) * 100) : null;
  return result;
}

/** Figures of one project, where values that may not be added up stay separate. */
function projectFigures(data, s, years) {
  if (canSum(data, s)) return figures(data, [s], years);
  const single = (field, year) => {
    const values = s.periods.filter((p) => p[P.year] === year && p[field] !== null).map((p) => p[field]);
    return { value: values.length === 1 ? values[0] : null, values, projects: values.length ? 1 : 0, separate: 0 };
  };
  const none = { value: null, projects: 0, separate: 0 };
  return { years: years.map((y) => single(P.actual, y)), total: none, target: none, percent: null };
}

/**
 * mode "year": results of the selected year.
 * mode "upto": every year up to and including the selected year, with total and target.
 */
export function overview(data, selection) {
  const { mode, year } = selection;
  const inRange = (p) => p[P.year] !== null && (mode === "year" ? p[P.year] === year : p[P.year] <= year);
  const chosen = selectSeries(data, selection).filter((s) => s.periods.some(inRange));

  let years = [year];
  if (mode === "upto") {
    const first = Math.min(year, ...chosen.flatMap((s) => s.periods.filter(inRange).map((p) => p[P.year])));
    years = Array.from({ length: year - first + 1 }, (_, n) => first + n);
    // Leave out empty years before the first reported result (some periods started long ago).
    const used = new Set(chosen.flatMap((s) => s.periods.filter(inRange).map((p) => p[P.year])));
    years = years.filter((y) => used.has(y) || y === year);
  }

  const byIndicator = new Map();
  for (const s of chosen) {
    if (!byIndicator.has(s.i)) byIndicator.set(s.i, new Map());
    const rows = byIndicator.get(s.i);
    const key = `${s.type}\u0000${s.value}`;
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(s);
  }

  const typeRank = (t) => (TYPE_ORDER.includes(t) ? TYPE_ORDER.indexOf(t) : TYPE_ORDER.length);
  const indicators = [...byIndicator].map(([i, rows]) => ({
    ...data.indicators[i],
    rows: [...rows.values()].map((list) => ({
      type: list[0].type,
      value: list[0].value,
      projects: new Set(list.map((s) => s.a)).size,
      ...figures(data, list, years),
      separate: list.filter((s) => !canSum(data, s))
        .map((s) => ({ activity: data.activities[s.a], ...projectFigures(data, s, years) })),
      series: list,
    })).sort((a, b) => typeRank(a.type) - typeRank(b.type) ||
      a.type.localeCompare(b.type) || a.value.localeCompare(b.value)),
  }));
  indicators.sort((a, b) => a.title.localeCompare(b.title));

  const levels = LEVEL_ORDER
    .map((level) => ({ level, indicators: indicators.filter((n) => n.level === level) }))
    .filter((l) => l.indicators.length);
  return { mode, year, years, levels, projects: new Set(chosen.map((s) => s.a)).size };
}

/** Every reported period behind a row or an overview. */
export function periodsOf(data, seriesList, mode, year) {
  return seriesList.flatMap((s) => s.periods
    .filter((p) => p[P.year] !== null && (mode === "year" ? p[P.year] === year : p[P.year] <= year))
    .map((p) => ({ series: s, activity: data.activities[s.a], indicator: data.indicators[s.i], period: p })));
}

export function selectNotes(data, selection) {
  return data.notes.filter((n) => {
    const activity = data.activities[n.a];
    return (!selection.programme || activity.programmes.includes(selection.programme)) &&
      (!selection.projects || selection.projects.has(activity.id));
  });
}
