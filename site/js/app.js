import { availableYears, defaultYear, overview, selectNotes } from "./aggregate.js";
import { csv, excel, save, tidyRows } from "./export.js";
import { el, renderNotes, renderResults } from "./render.js";
import { T } from "./texts.js";

const $ = (id) => document.getElementById(id);
let data;
let years;
const state = { programme: "", projects: null, year: null, mode: "year", level: "" };

/** Projects with results in the chosen programme. */
function programmeProjects() {
  const reporting = new Set(data.series.map((s) => s.a));
  return data.activities
    .filter((a, n) => reporting.has(n) && (!state.programme || a.programmes.includes(state.programme)))
    .sort((a, b) => a.title.localeCompare(b.title));
}

function readUrl() {
  const q = new URLSearchParams(location.search);
  state.programme = data.programmes.some((p) => p.id === q.get("programme") && p.reporting) ? q.get("programme") : "";
  state.year = years.includes(Number(q.get("year"))) ? Number(q.get("year")) : defaultYear(years);
  state.mode = q.get("view") === "upto" ? "upto" : "year";
  state.level = Object.keys(T.levels).includes(q.get("level")) ? q.get("level") : "";
  const list = q.get("projects")?.split(",") ?? q.get("without")?.split(",");
  state.projects = null;
  if (list) {
    const known = programmeProjects().map((a) => a.id);
    state.projects = new Set(known.filter((id) => list.includes(id) === q.has("projects")));
  }
}

function writeUrl() {
  const q = new URLSearchParams();
  if (state.programme) q.set("programme", state.programme);
  q.set("year", state.year);
  q.set("view", state.mode);
  if (state.level) q.set("level", state.level);
  if (state.projects) {
    const rest = programmeProjects().map((a) => a.id).filter((id) => !state.projects.has(id));
    if (rest.length && rest.length < state.projects.size) q.set("without", rest.join(","));
    else q.set("projects", [...state.projects].join(","));
  }
  history.replaceState(null, "", `?${q}`);
}

function buildFilters() {
  const option = (p) => el("option", { value: p.id, disabled: !p.reporting }, p.reporting ? `${p.title} (${p.reporting})` : p.title);
  const group = (label, list) => (list.length ? el("optgroup", { label }, ...list.map(option)) : null);
  const programme = el("select", { id: "programme" }, el("option", { value: "" }, T.allProgrammes),
    group(T.withResults, data.programmes.filter((p) => p.reporting)),
    group(T.withoutResults, data.programmes.filter((p) => !p.reporting)));
  const year = el("select", { id: "year" }, ...years.map((y) => el("option", { value: String(y) }, String(y))));
  const level = el("select", { id: "level" }, el("option", { value: "" }, T.allLevels),
    ...Object.entries(T.levels).filter(([k]) => data.indicators.some((i) => i.level === k))
      .map(([k, label]) => el("option", { value: k }, label)));
  const radio = (value, label) => el("label", {}, el("input", { type: "radio", name: "view", value }), ` ${label}`);
  const labelled = (id, label, control, wide) =>
    el("div", { className: wide ? "wide" : "" }, el("label", { htmlFor: id }, label), control);

  $("filters").replaceChildren(
    labelled("programme", T.programme, programme, true),
    el("div", { className: "wide" }, el("span", { className: "label" }, T.projects),
      el("details", { className: "projects" }, el("summary", { className: "picker", id: "picked" }),
        el("div", { className: "panel" },
          el("input", { type: "search", id: "search", placeholder: T.searchProjects, "aria-label": T.searchProjects }),
          el("div", { className: "buttons" }, el("button", { type: "button", id: "all" }, T.selectAll),
            el("button", { type: "button", id: "none" }, T.selectNone)),
          el("div", { className: "list", id: "list" })))),
    labelled("year", T.year, year),
    labelled("level", T.level, level),
    el("fieldset", { className: "view" }, el("legend", {}, T.view), radio("year", T.viewYear), radio("upto", T.viewUpto)));

  programme.value = state.programme;
  year.value = String(state.year);
  level.value = state.level;
  document.querySelector(`input[name=view][value=${state.mode}]`).checked = true;

  programme.addEventListener("change", () => {
    state.programme = programme.value;
    state.projects = null;
    $("search").value = "";
    buildProjects();
    update();
  });
  year.addEventListener("change", () => { state.year = Number(year.value); update(); });
  level.addEventListener("change", () => { state.level = level.value; update(); });
  for (const input of document.querySelectorAll("input[name=view]")) {
    input.addEventListener("change", () => { state.mode = input.value; update(); });
  }
  $("filters").addEventListener("submit", (event) => event.preventDefault());

  // The buttons act on the projects that match the search.
  const setVisible = (checked) => {
    for (const box of $("list").querySelectorAll("label:not([hidden]) input")) box.checked = checked;
    readProjects();
  };
  $("all").addEventListener("click", () => setVisible(true));
  $("none").addEventListener("click", () => setVisible(false));
  $("list").addEventListener("change", readProjects);
  $("search").addEventListener("input", () => {
    const text = $("search").value.trim().toLowerCase();
    for (const label of $("list").children) label.hidden = !label.textContent.toLowerCase().includes(text);
  });
  const picker = document.querySelector("details.projects");
  document.addEventListener("click", (event) => { if (!picker.contains(event.target)) picker.open = false; });
  picker.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { picker.open = false; $("picked").focus(); }
  });
  $("filters").hidden = false;
  buildProjects();
}

function buildProjects() {
  $("list").replaceChildren(...programmeProjects().map((a) => el("label", {},
    el("input", { type: "checkbox", value: a.id, checked: !state.projects || state.projects.has(a.id) }),
    el("span", {}, a.title, el("small", {}, a.id)))));
  countProjects();
}

function countProjects() {
  const all = $("list").childElementCount;
  $("picked").textContent = state.projects ? T.someSelected(state.projects.size, all) : T.allSelected(all);
}

function readProjects() {
  const boxes = [...$("list").querySelectorAll("input")];
  const checked = boxes.filter((b) => b.checked).map((b) => b.value);
  state.projects = checked.length === boxes.length ? null : new Set(checked);
  countProjects();
  update();
}

function about() {
  const programme = data.programmes.find((p) => p.id === state.programme);
  return [
    ["Organisation", data.organisation],
    [T.programme, programme ? `${programme.title} (${programme.id})` : T.allProgrammes],
    [T.projects, state.projects ? [...state.projects].join(", ") : $("picked").textContent],
    [T.view, (state.mode === "year" ? T.headingYear : T.headingUpto)(state.year)],
    [T.level, state.level ? T.levels[state.level] : T.allLevels],
    ...data.sources.map((s) => ["Source", `${s.name}: ${s.url}${T.sourceDate(s.date)}${s.addAcrossYears ? "" : T.yearlyLevels}`]),
    ["Page", location.href],
    ["Target", T.targetNote],
  ];
}

function update() {
  writeUrl();
  const view = overview(data, state);
  const name = ["iati-results", state.programme, state.mode === "upto" ? `up-to-${state.year}` : state.year].filter(Boolean).join("_");
  const csvButton = el("button", { type: "button" }, T.downloadCsv);
  csvButton.addEventListener("click", () => save(csv(tidyRows(view)), "text/csv;charset=utf-8", `${name}.csv`));
  const excelButton = el("button", { type: "button" }, T.downloadExcel);
  excelButton.addEventListener("click", () => save(excel(data, view, about()),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `${name}.xlsx`));
  renderResults($("results"), data, view, el("div", { className: "actions" }, csvButton, excelButton));
  renderNotes($("notes"), data, selectNotes(data, state));
}

async function start() {
  document.title = T.appTitle;
  $("title").textContent = T.appTitle;
  $("status").textContent = T.loading;
  try {
    const response = await fetch("data/results.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
    years = availableYears(data);
    document.title = `${T.appTitle} – ${data.organisation}`;
    $("intro").textContent = T.intro(data.organisation);
    readUrl();
    buildFilters();
    update();
    $("status").hidden = true;
  } catch (error) {
    console.error(error);
    $("status").textContent = T.loadError;
  }
}

start();
