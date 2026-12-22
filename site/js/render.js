import { P, periodsOf } from "./aggregate.js";
import { T } from "./texts.js";

const format = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });

/** Create an element. Text is always set as text, so source data can never become HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

const missing = (text = T.notReported) => el("span", { className: "missing" }, text);

function figure(cell, suffix = "") {
  const td = el("td", { className: "num" });
  if (cell.value !== null) {
    td.append(format.format(cell.value) + suffix);
    if (cell.separate) td.append(el("span", { className: "side" }, T.notSummed(cell.separate)));
  } else {
    td.append(missing(cell.separate ? T.perProject : T.notReported));
  }
  return td;
}

function detailTable(data, view, indicator) {
  const table = el("table", {}, el("thead", {}, el("tr", {},
    ...[T.project, T.disaggregation, T.period].map((t) => el("th", { scope: "col" }, t)),
    ...[T.result, T.target].map((t) => el("th", { scope: "col", className: "num" }, t)),
    el("th", { scope: "col" }, T.comment))));
  const body = table.createTBody();
  for (const row of indicator.rows) {
    const separate = new Set(row.separate.map((s) => s.activity.id));
    const items = periodsOf(data, row.series, view.mode, view.year);
    items.sort((a, b) => a.activity.title.localeCompare(b.activity.title));
    for (const { activity, period: p } of items) {
      const value = (v) => (v === null ? missing() : format.format(v));
      const comments = [p[P.actualComment], p[P.targetComment] && `${T.target}: ${p[P.targetComment]}`].filter(Boolean);
      body.append(el("tr", {},
        el("td", {}, activity.title, el("span", { className: "side" }, activity.id)),
        el("td", {}, row.value),
        el("td", {}, `${p[P.start] || "?"} – ${p[P.end]}`),
        el("td", { className: "num" }, value(p[P.actual]),
          separate.has(activity.id) ? el("span", { className: "side" }, T.notSuitable) : null),
        el("td", { className: "num" }, value(p[P.target])),
        el("td", { className: "comment" }, comments.join("\n"))));
    }
  }
  return table;
}

function indicatorBody(data, view, indicator, columns, id) {
  const body = el("tbody");
  const button = el("button", { type: "button" }, T.showProjects);
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-label", `${T.showProjects}: ${indicator.title}`);
  body.append(el("tr", { className: "indicator" }, el("th", { colSpan: columns, scope: "rowgroup" },
    el("div", { className: "line" }, el("span", {}, indicator.title), button))));

  for (const row of indicator.rows) {
    const tr = el("tr", { className: "data" }, el("th", { scope: "row" }, row.type), el("td", {}, row.value));
    tr.append(...row.years.map((c) => figure(c)));
    if (view.mode === "upto") {
      const target = row.target.value === null && !row.target.separate
        ? el("td", { className: "num" }, "–") : figure(row.target);
      tr.append(figure(row.total), target,
        el("td", { className: "num" }, row.percent === null ? "–" : `${format.format(Math.round(row.percent))}%`));
    }
    tr.append(el("td", { className: "num" }, String(row.projects)));
    body.append(tr);
  }

  button.addEventListener("click", () => {
    let detail = body.querySelector(".detail");
    if (!detail) {
      detail = el("tr", { className: "detail", hidden: true, id }, el("td", { colSpan: columns }, detailTable(data, view, indicator)));
      body.append(detail);
      button.setAttribute("aria-controls", id);
    }
    detail.hidden = !detail.hidden;
    const label = detail.hidden ? T.showProjects : T.hideProjects;
    button.textContent = label;
    button.setAttribute("aria-expanded", String(!detail.hidden));
    button.setAttribute("aria-label", `${label}: ${indicator.title}`);
  });
  return body;
}

export function renderResults(target, data, view, actions) {
  const count = view.levels.reduce((n, l) => n + l.indicators.length, 0);
  target.replaceChildren(el("div", { className: "head" },
    el("div", {}, el("h2", {}, (view.mode === "year" ? T.headingYear : T.headingUpto)(view.year)),
      el("p", {}, T.summary(view.projects, count))),
    count ? actions : null));
  if (!count) {
    target.append(el("p", {}, T.empty));
    return;
  }
  if (view.mode === "upto") target.append(el("p", { className: "note" }, T.targetNote));
  const numbers = view.mode === "upto"
    ? [...view.years, T.total, T.target, T.percent, T.reporting] : [T.result, T.reporting];
  for (const { level, indicators } of view.levels) {
    const table = el("table", { "aria-label": T.levels[level] }, el("thead", {}, el("tr", {},
      el("th", { scope: "col" }, T.disaggregationType), el("th", { scope: "col" }, T.disaggregation),
      ...numbers.map((t) => el("th", { scope: "col", className: "num" }, String(t))))));
    indicators.forEach((indicator, n) =>
      table.append(indicatorBody(data, view, indicator, numbers.length + 2, `detail-${level}-${n}`)));
    target.append(el("h3", {}, T.levels[level]), el("div", { className: "scroll" }, table));
  }
}

export function renderNotes(target, data, notes) {
  target.replaceChildren(
    el("h2", {}, T.notesTitle),
    el("p", {}, T.sourcesLine(data.retrieved)),
    el("ul", {}, ...data.sources.map((s) => el("li", {}, el("a", { href: s.url }, s.name), T.sourceDate(s.date), s.addAcrossYears ? "" : T.yearlyLevels))),
    el("ul", {}, ...T.rules.map((r) => el("li", {}, r))));
  if (!notes.length) return;
  const details = el("details", {}, el("summary", {}, T.issuesTitle(notes.length)));
  details.addEventListener("toggle", () => {
    if (details.childElementCount > 1) return;
    for (const [kind, label] of Object.entries(T.issues)) {
      const list = notes.filter((n) => n.kind === kind);
      if (!list.length) continue;
      details.append(el("h3", {}, `${label} (${list.length})`), el("ul", {}, ...list.map((n) => {
        const a = data.activities[n.a];
        return el("li", {}, `${a.title} (${a.id}): ${n.indicator}${n.text ? `. ${n.text}` : ""}`);
      })));
    }
  });
  target.append(details);
}
