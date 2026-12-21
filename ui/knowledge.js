"use strict";
let knowledgeCatalog;
let knowledgeQuery = "",
  knowledgeEvidence = "all";
const knowledgeIndex = new Map();
const knowledgeLevels = ["all", "guard", "editorial"];
function loadKnowledge(data) {
  if (data.schema !== 1) throw Error("Unsupported catalog schema");
  knowledgeCatalog = data;
  knowledgeIndex.clear();
  for (const entry of data.entries) {
    const { package: id, ru, en } = entry;
    knowledgeIndex.set(id, [ru.name, en.name, ru.impact, en.impact]);
  }
}
function localInfo(id) {
  return knowledgeIndex.get(id) || [];
}
function knowledgeRecord(id) {
  const entry = knowledgeCatalog.entries.find((item) => item.package === id);
  return entry
    ? {
        ...entry,
        source: knowledgeCatalog.sources[entry.source],
        ruleSource:
          entry.evidence === "guard" ? knowledgeCatalog.sources.guard : null,
      }
    : null;
}
function knowledgeNote(id) {
  const entry = knowledgeRecord(id);
  if (!entry) return "";
  return (
    '<details class="knowledgeNote"><summary>' +
    T("База знаний", "Knowledge base") +
    " · " +
    esc(knowledgeLabel(entry.evidence)) +
    "</summary>" +
    knowledgeSources(entry) +
    "</details>"
  );
}
function knowledgeSources(entry) {
  const other = entry[pref.en ? "ru" : "en"];
  return (
    "<p>" +
    esc(other.name) +
    " · " +
    esc(other.impact) +
    "</p><p>" +
    esc(entry.updated) +
    " · " +
    esc(entry.source) +
    "</p>" +
    (entry.ruleSource ? "<p>" + esc(entry.ruleSource) + "</p>" : "")
  );
}
function searchKnowledge({
  query = "",
  evidence = "all",
  detailed = false,
} = {}) {
  if (!knowledgeLevels.includes(evidence)) throw Error("Unknown evidence");
  const needle = query.trim().toLowerCase();
  const matches = knowledgeCatalog.entries.filter(
    (entry) =>
      (evidence === "all" || entry.evidence === evidence) &&
      [entry.package, ...localInfo(entry.package)]
        .join(" ")
        .toLowerCase()
        .includes(needle),
  );
  if (!detailed)
    return matches.map((entry) => [entry.package, localInfo(entry.package)]);
  return {
    mode: "knowledge",
    version: knowledgeCatalog.version,
    query,
    evidence,
    total: knowledgeIndex.size,
    entries: matches.map((entry) => knowledgeRecord(entry.package)),
  };
}
function knowledgeLabel(level) {
  if (level === "guard")
    return T("Есть явное правило защиты", "Explicit protection rule");
  if (level === "editorial")
    return T("Редакционное описание", "Editorial description");
  return T("Все записи", "All entries");
}
function knowledgeFilter() {
  const title = T("Основание записи", "Entry evidence");
  const queryLabel = T("Поиск по базе", "Search knowledge");
  return (
    '<input id="zsearch" value="' +
    esc(knowledgeQuery) +
    '" aria-label="' +
    queryLabel +
    '" placeholder="' +
    queryLabel +
    '"><select id="zevidence" aria-label="' +
    title +
    '">' +
    knowledgeLevels
      .map(
        (level) =>
          '<option value="' +
          level +
          '"' +
          (level === knowledgeEvidence ? " selected" : "") +
          ">" +
          knowledgeLabel(level) +
          "</option>",
      )
      .join("") +
    "</select>"
  );
}
function knowledgePanel(data) {
  const lang = pref.en ? "en" : "ru";
  return (
    '<section id="knowledgeResults"><h3>' +
    T("База знаний", "Knowledge base") +
    " · " +
    esc(data.version) +
    " · " +
    data.entries.length +
    " / " +
    data.total +
    "</h3><p>" +
    esc(knowledgeLabel(data.evidence)) +
    " · " +
    esc(data.query) +
    "</p><p>" +
    T(
      "Правило защиты сверено с кодом приложения. Оно не подтверждает наличие пакета в прошивке. Перед изменениями проверьте роли и зависимости в профиле.",
      "Protection rules are checked against the app code. They do not establish that a package is present on a firmware build. Check profile roles and dependencies before making changes.",
    ) +
    "</p>" +
    (data.entries.length
      ? ""
      : '<p role="status">' + T("Совпадений нет", "No matches") + "</p>") +
    data.entries
      .map((entry) => {
        const item = entry[lang];

        return (
          "<article><strong>" +
          esc(item.name) +
          "</strong> · <code>" +
          esc(entry.package) +
          "</code><p>" +
          esc(item.impact) +
          "</p><small>" +
          esc(knowledgeLabel(entry.evidence)) +
          " · " +
          esc(entry.updated) +
          "</small><details><summary>" +
          T("Источники и перевод", "Sources and translation") +
          "</summary>" +
          knowledgeSources(entry) +
          "</details><hr></article>"
        );
      })
      .join("") +
    "</section>"
  );
}
