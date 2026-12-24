"use strict";

function referencePanel(data) {
  const prompt = data.prompts.find((p) => p.name === data.chosen);
  const label = {
    "package-review": T("Последствия отключения", "Disable impact"),
    "privacy-review": T("Конфиденциальность", "Privacy"),
    "compare-apps": T("Сравнение приложений", "Compare apps"),
    "diagnose-profile": T("Диагностика профиля", "Profile diagnostics"),
    "restore-preview": T("План восстановления", "Restore preview"),
    package: T("Пакет", "Package"),
    other: T("Второй пакет", "Second package"),
    snapshot: T("Имя снимка .json", "Snapshot filename .json"),
  };
  const choose = (id, title, items, selected) =>
    "<label>" + title + " " + select(id, items, selected) + "</label>";
  const output = data.output
    ? '<pre id="referenceText" tabindex="0" role="region" aria-label="' +
      T("Справка MCP", "MCP reference") + '">' + esc(data.output) + "</pre>"
    : "";
  return (
    '<section id="referencePanel" tabindex="-1"><h3>' +
    T("Справка MCP", "MCP reference") +
    "</h3>" +
    '<div class="row">' +
    data.resources
      .map((r, i) => btn("x:reference:read:" + i, r.name, "outline"))
      .join("") +
    "</div>" +
    '<div class="row">' +
    choose(
      "zrefTool",
      T("Инструмент", "Tool"),
      data.tools.map((n) => [n, n]),
      data.tool,
    ) +
    btn("x:reference:tool", T("Схема", "Schema"), "outline") +
    "</div>" +
    "<h4>" +
    T("Шаблоны запросов", "Prompt templates") +
    "</h4><p>" +
    T(
      "Создаётся только текст. Команды не выполняются.",
      "Generates text only. No commands run.",
    ) +
    "</p>" +
    '<div class="row">' +
    choose(
      "zrefPrompt",
      T("Сценарий", "Scenario"),
      data.prompts.map((p) => [p.name, label[p.name] || p.name]),
      prompt.name,
    ) +
    prompt.arguments
      .filter((a) => a.required)
      .map(
        (a) =>
          "<label>" +
          esc(label[a.name]) +
          ' <input id="zref-' +
          esc(a.name) +
          '" value="' +
          esc(data.args[a.name] || "") +
          '"></label>',
      )
      .join("") +
    btn(
      "x:reference:get",
      T("Сформировать текст", "Generate text"),
      "primary",
    ) +
    "</div>" +
    output +
    "</section>"
  );
}
let referenceSequence = 0;
async function referenceAction(action, index) {
  const requestId = ++referenceSequence;
  const original = report;
  const panel = $("#referencePanel");
  const read = (method, params = {}) =>
    invoke("mcp_reference", { method, params });
  let data;
  if (!action) {
    const [{ resources }, { prompts }, registry] = await Promise.all([
      read("resources/list"),
      read("prompts/list"),
      read("resources/read", { uri: "droidtrim://registry/tools" }),
    ]);
    data = {
      mode: "reference",
      resources,
      prompts,
      tools: JSON.parse(registry.contents[0].text)
        .map((t) => t.name)
        .sort(),
      chosen: prompts[0].name,
      args: { package: focus || "" },
      tool: "status",
    };
  } else {
    data = JSON.parse(report);
    if (data.mode !== "reference") return;
    for (const arg of ["package", "other", "snapshot"]) {
      const input = $("#zref-" + arg);
      if (input) data.args[arg] = input.value.trim();
    }
    data.tool = $("#zrefTool").value;
    data.chosen = $("#zrefPrompt").value;
    data.output = "";
    if (action === "get") {
      const prompt = data.prompts.find((p) => p.name === data.chosen);
      const args = { language: pref.en ? "en" : "ru" };
      for (const a of prompt.arguments.filter((a) => a.required))
        args[a.name] = data.args[a.name] || "";
      if (Object.values(args).some((v) => !v))
        throw T("Заполните все поля шаблона", "Complete all template fields");
      const v = await read("prompts/get", {
        name: data.chosen,
        arguments: args,
      });
      data.output = v.messages[0].content.text;
    } else if (action === "read" || action === "tool") {
      const uri =
        action === "read"
          ? data.resources[index].uri
          : "droidtrim://tools/" + data.tool;
      const result = (await read("resources/read", { uri })).contents[0];
      data.output =
        result.mimeType === "application/json"
          ? JSON.stringify(JSON.parse(result.text), null, 2)
          : result.text;
    }
  }
  if (
    requestId !== referenceSequence ||
    tab !== 5 ||
    original !== report ||
    panel !== $("#referencePanel")
  )
    return;
  report = JSON.stringify(data);
  if (!action) render();
  else $("#referencePanel").outerHTML = referencePanel(data);
  const el = $(
    action === "choose"
      ? "#zrefPrompt"
      : data.output
        ? "#referenceText"
        : "#referencePanel",
  );
  el?.focus();
  el?.scrollIntoView({ block: "nearest" });
}

function clientAccessPanel(data) {
  const { active, preview, names } = data;
  const modes = [
    ["off", T("Выключен", "Off")],
    ["inspect", T("Анализ", "Inspect")],
    ["reference", T("Только справка", "Reference only")],
    ["full", T("Все инструменты", "Full access")],
  ];
  const label = (mode) => modes.find(([key]) => key === mode)[1];
  const args = ["--mcp", "--access", preview.mode];
  if (preview.allowList) args.push("--allow-tools", preview.tools.join(","));
  return (
    '<section id="clientAccess" tabindex="-1"><h3>' +
    T("Права клиента MCP", "MCP client permissions") +
    "</h3><details><summary>" +
    T("Текущий процесс", "Current process") +
    " · " +
    label(active.mode) +
    " · " +
    active.tools.length +
    "</summary><p>" +
    esc(active.tools.join(", ")) +
    "</p></details>" +
    "<p>" +
    T(
      "Здесь можно подготовить параметры следующего запуска. Права текущего процесса не изменятся. Анализ допускает чтение данных устройств и локальных отчётов. Только справка работает без ADB. Полный режим сохраняет подтверждения операций.",
      "Prepare arguments for the next launch. Current permissions stay unchanged. Inspect allows reading device data and local reports. Reference only runs without ADB. Full mode retains confirmation checks.",
    ) +
    "</p>" +
    '<div class="row"><label>' +
    T("Режим", "Mode") +
    " " +
    select("zclientMode", modes.slice(1), preview.mode) +
    "</label><label>" +
    T(
      "Имена через запятую, пусто для всех в режиме",
      "Comma-separated names, blank for all in mode",
    ) +
    ' <input id="zclientNames" value="' +
    esc(names) +
    '"></label>' +
    btn(
      "x:clientAccess:preview",
      T("Проверить параметры", "Check arguments"),
      "outline",
    ) +
    "</div>" +
    '<div id="clientValidated"><h4>' +
    T("Проверенные параметры args", "Validated args") +
    '</h4><pre id="clientArgs" tabindex="0" role="region" aria-label="' +
    T("Проверенные параметры args", "Validated args") + '">' +
    esc(JSON.stringify(args)) +
    "</pre>" +
    "<details><summary>" +
    T("Доступные инструменты", "Available tools") +
    " · " +
    preview.tools.length +
    "</summary><p>" +
    esc(preview.tools.join(", ")) +
    "</p></details></div></section>"
  );
}
async function clientAccessAction(action) {
  const seq = ++referenceSequence,
    original = report;
  const mode = action ? $("#zclientMode").value : "inspect";
  const names = action
    ? $("#zclientNames")
        .value.split(",")
        .map((n) => n.trim())
        .join(",")
    : "";
  const [active, preview] = await Promise.all([
    invoke("mcp_access"),
    invoke("mcp_permissions", { mode, allow: names || null }),
  ]);
  if (seq !== referenceSequence || tab !== 5 || original !== report) return;
  report = JSON.stringify({ mode: "clientAccess", active, preview, names });
  render();
  $("#clientAccess").focus();
  $("#clientAccess").scrollIntoView({ block: "start" });
}
