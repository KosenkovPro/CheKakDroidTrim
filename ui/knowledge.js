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

function catalogDiff(plan) {
  const labels = {
    added: T("Добавлено", "Added"),
    changed: T("Изменено", "Changed"),
    removed: T("Удалено", "Removed"),
  };
  return Object.entries(labels)
    .map(
      ([key, label]) =>
        label + " " + plan.changes.filter((x) => x.kind === key).length,
    )
    .join(" · ");
}
async function updateKnowledge({ action, digest }) {
  const call = (action, approval = null) =>
    invoke("knowledge_update", { action, approval });
  if (action === "status" || action === "check") {
    const result = await call(action);
    if (stop) throw "cancelled";
    return result;
  }
  const reset = action === "reset";
  if (!reset && (action !== "install" || !/^[a-f0-9]{64}$/.test(digest || "")))
    throw T("Сначала проверьте обновления базы", "Check the catalog first");
  const plan = await call(reset ? "preview_reset" : "check");
  if (stop) throw "cancelled";
  if (!reset && plan.digest !== digest)
    throw T(
      "Редакция базы изменилась. Повторите проверку.",
      "Catalog changed. Check again.",
    );
  if (!plan.available) return plan;
  const message = [
    reset
      ? T(
          "Удалить локальное обновление и вернуть встроенную базу?",
          "Remove the local update and restore the built-in catalog?",
        )
      : T(
          "Установить обновление базы знаний?",
          "Install the knowledge catalog update?",
        ),
    plan.current + " → " + plan.target,
    catalogDiff(plan),
    reset ? "" : plan.source,
    "SHA-256 " + plan.digest,
    T(
      "Правила защиты пакетов не изменятся.",
      "Package protection rules will stay the same.",
    ),
  ]
    .filter(Boolean)
    .join("\n");
  if (!(await confirmPlan(message)) || stop) throw "cancelled";
  const { catalog, ...status } = await call(action, plan);
  loadKnowledge(catalog);
  refresh();
  return status;
}
function catalogPanel(v) {
  const state = {
    builtin: T("Используется встроенная база", "Using built-in catalog"),
    updated: T("Используется локальное обновление", "Using local update"),
    obsolete: T(
      "Локальная версия устарела. Используется встроенная база.",
      "Local version is obsolete. Using built-in catalog.",
    ),
    invalid: T(
      "Локальная база повреждена или несовместима. Используется встроенная база.",
      "Local catalog is invalid or incompatible. Using built-in catalog.",
    ),
  }[v.state];
  const check = btn(
    "x:knowledge_update:check",
    T("Проверить обновления базы", "Check catalog updates"),
    "outline",
    "",
    busy,
  );
  const reset =
    v.state !== "builtin"
      ? btn(
          "x:knowledge_update:reset",
          T("Вернуть встроенную базу", "Restore built-in catalog"),
          "warn",
          "",
          busy,
        )
      : "";
  const changes = v.available
    ? "<h4>" +
      esc(v.current) +
      " → " +
      esc(v.target) +
      "</h4><p>" +
      esc(catalogDiff(v)) +
      "</p>" +
      "<details><summary>" +
      T("Изменения", "Changes") +
      "</summary>" +
      v.changes
        .map(
          (x) =>
            "<p>" +
            esc({ added: "+", removed: "−", changed: "±" }[x.kind]) +
            " " +
            esc(x.package) +
            "</p>",
        )
        .join("") +
      "</details><p>SHA-256 " +
      esc(v.digest) +
      "</p>" +
      btn(
        "x:knowledge_update:install",
        T("Установить базу", "Install catalog"),
        "primary",
        "",
        busy,
      )
    : v.target
      ? "<p>" + T("Новой версии нет", "No newer version") + "</p>"
      : "";
  return (
    '<section id="catalogStatus" class="knowledgeNote"><h3>' +
    T("База знаний", "Knowledge base") +
    " · " +
    esc(v.current) +
    "</h3><p>" +
    esc(state) +
    "</p><p>" +
    T("Встроенная версия", "Built-in version") +
    " · " +
    esc(v.builtin) +
    "</p><p>" +
    esc(v.source) +
    "</p>" +
    changes +
    '<div class="row">' +
    check +
    reset +
    "</div></section>"
  );
}
