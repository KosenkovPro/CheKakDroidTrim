"use strict";

function summarizePackage(data, id, profile) {
  if (
    data.mode !== "apk_components" ||
    data.package !== id ||
    data.profile !== profile ||
    data.parts?.[0]?.split !== ""
  )
    throw Error("Comparison target mismatch");
  const base = data.parts[0];
  const sdk = base.declarations.find((d) => d.tag === "uses-sdk")?.attrs || {};
  const values = {
    versionName: base.attrs["android:versionName"] ?? null,
    versionCode: base.attrs["android:versionCode"] ?? null,
    versionCodeMajor: base.attrs["android:versionCodeMajor"] ?? null,
    minSdk: sdk["android:minSdkVersion"] ?? null,
    targetSdk: sdk["android:targetSdkVersion"] ?? null,
    apkCount: data.parts.length,
    bytes: 0,
    activities: 0,
    aliases: 0,
    receivers: 0,
    services: 0,
    providers: 0,
    explicitlyExported: 0,
  };
  const sets = {
    splits: new Set(),
    permissions: new Set(),
    features: new Set(),
    libraries: new Set(),
    actions: new Set(),
  };
  const kinds = new Map([
    ["activity", "activities"],
    ["activity-alias", "aliases"],
    ["receiver", "receivers"],
    ["service", "services"],
    ["provider", "providers"],
  ]);
  const files = [];
  for (const part of data.parts) {
    if (
      part.attrs.package !== id ||
      !Number.isSafeInteger(part.file.bytes) ||
      part.file.bytes < 0
    )
      throw Error("Invalid APK metadata");
    values.bytes += part.file.bytes;
    files.push({
      split: part.split,
      sha256: part.file.sha256,
      bytes: part.file.bytes,
    });
    if (part.split) sets.splits.add(part.split);
    for (const c of part.components) {
      const key = kinds.get(c.kind);
      if (key) values[key]++;
      if (c.attrs["android:exported"] === "true") values.explicitlyExported++;
      for (const filter of c.filters)
        for (const entry of filter.children || [])
          if (entry.tag === "action" && entry.attrs["android:name"])
            sets.actions.add(entry.attrs["android:name"]);
    }
    for (const d of part.declarations) {
      const name = d.attrs["android:name"];
      if (
        !name &&
        !(d.tag === "uses-feature" && d.attrs["android:glEsVersion"])
      )
        continue;
      const key = [
        "uses-permission",
        "uses-permission-sdk-23",
        "uses-permission-sdk-m",
      ].includes(d.tag)
        ? "permissions"
        : d.tag === "uses-feature"
          ? "features"
          : [
                "uses-library",
                "uses-static-library",
                "uses-sdk-library",
                "uses-native-library",
              ].includes(d.tag)
            ? "libraries"
            : null;
      if (!key) continue;
      const props = Object.keys(d.attrs)
        .sort()
        .filter((k) => k !== "android:name")
        .map((k) => [k, d.attrs[k]]);
      sets[key].add(JSON.stringify([name ?? null, d.tag, props]));
    }
  }
  return { values, sets, files };
}

function packageComparison(serial, profile, entries, differencesOnly = false) {
  const packages = entries.map(({ meta, apk, error }) => ({
    ...meta,
    files: apk?.files ?? null,
    error: error ?? null,
  }));
  const rows = [];
  function add(group, key, values) {
    const known = values.filter((x) => x !== null);
    const comparison =
      new Set(known).size > 1
        ? "different"
        : known.length < values.length
          ? "unknown"
          : "same";
    if (!differencesOnly || comparison !== "same")
      rows.push({ group, key, values, comparison });
  }
  for (const key of ["state", "category", "rating", "role", "confidence"])
    add(
      "profile",
      key,
      entries.map((e) => e.meta[key] ?? null),
    );
  const sample = entries.find((e) => e.apk)?.apk;
  if (sample) {
    for (const key of Object.keys(sample.values))
      add(
        "apk",
        key,
        entries.map((e) => e.apk?.values[key] ?? null),
      );
    for (const group of Object.keys(sample.sets)) {
      const union = new Set(
        entries.flatMap((e) => (e.apk ? [...e.apk.sets[group]] : [])),
      );
      for (const id of [...union].sort()) {
        let key = id;
        if (["permissions", "features", "libraries"].includes(group)) {
          const [name, tag, attrs] = JSON.parse(id);
          key = [name, tag, ...attrs.map(([k, v]) => k + "=" + v)]
            .filter(Boolean)
            .join(" · ");
        }
        add(
          group,
          key,
          entries.map((e) => (e.apk ? e.apk.sets[group].has(id) : null)),
        );
      }
    }
  }
  return {
    mode: "compare_packages",
    serial,
    profile,
    packages,
    differencesOnly,
    partial: packages.some((p) => p.error !== null),
    rows,
  };
}
if (typeof module !== "undefined")
  module.exports = { summarizePackage, packageComparison };

function comparisonPanel(data, page = 0) {
  const labels = {
    profile: T("Профиль", "Profile"),
    apk: "APK",
    splits: "Split APK",
    permissions: T("Запрошенные разрешения", "Requested permissions"),
    features: T("Функции устройства", "Device features"),
    libraries: T("Библиотеки", "Libraries"),
    actions: T("Действия фильтров", "Intent filter actions"),
    state: T("Состояние", "State"),
    category: T("Категория", "Category"),
    rating: T("Оценка каталога", "Catalog rating"),
    role: T("Защищённая роль", "Protected role"),
    confidence: T("Источник оценки", "Assessment source"),
    versionName: T("Версия", "Version"),
    versionCode: "versionCode",
    versionCodeMajor: "versionCodeMajor",
    minSdk: "minSdk",
    targetSdk: "targetSdk",
    apkCount: T("Число APK", "APK count"),
    bytes: T("Размер APK, байт", "APK size, bytes"),
    activities: "Activity",
    aliases: "Activity alias",
    receivers: "Receiver",
    services: "Service",
    providers: "Provider",
    explicitlyExported: "android:exported=true",
  };
  const size = 80;
  const pages = Math.max(1, Math.ceil(data.rows.length / size));
  if (!Number.isInteger(page) || page < 0 || page >= pages)
    throw Error("Invalid page");
  const cell = (key, value) => {
    if (value === null)
      return '<span class="muted">' + T("Нет данных", "Unknown") + "</span>";
    if (typeof value === "boolean")
      return value ? T("Да", "Yes") : T("Нет", "No");
    if (key === "state") return esc(stateName(value));
    if (key === "confidence")
      return esc(
        {
          system: T("Система", "System"),
          catalog: T("Каталог", "Catalog"),
          unknown: T("Неизвестно", "Unknown"),
        }[value] || value,
      );
    return esc(value);
  };
  let group = "",
    body = "";
  for (const row of data.rows.slice(page * size, (page + 1) * size)) {
    if (group !== row.group) {
      group = row.group;
      body +=
        '<tr class="cmpGroup"><th colspan="' +
        (data.packages.length + 1) +
        '">' +
        esc(labels[group]) +
        "</th></tr>";
    }
    const key = ["apk", "profile"].includes(group) ? labels[row.key] : row.key;
    body +=
      '<tr class="' +
      row.comparison +
      '"><th scope="row">' +
      esc(key) +
      (row.comparison === "different"
        ? "<br><small>" + T("Различие", "Difference") + "</small>"
        : "") +
      "</th>" +
      row.values.map((v) => "<td>" + cell(row.key, v) + "</td>").join("") +
      "</tr>";
  }
  const numbered = data.packages.some((p) => p.package.length > 26);
  const headers = data.packages
    .map(({ package: id }, i) => {
      const name = numbered ? i + 1 + " · " + id : id;
      const label =
        numbered && id.length > 20 ? i + 1 + " · …" + id.slice(-18) : name;
      return (
        '<th scope="col"><button class="accent" data-do="x:open:' +
        esc(encodeURIComponent(id)) +
        '" title="' +
        esc(id) +
        '" aria-label="' +
        esc(name) +
        '">' +
        esc(label) +
        "</button></th>"
      );
    })
    .join("");
  const legend = numbered
    ? '<details class="cmpLegend"><summary>' +
      T("Полные имена пакетов", "Full package names") +
      "</summary><ol>" +
      data.packages.map((p) => "<li>" + esc(p.package) + "</li>").join("") +
      "</ol></details>"
    : "";
  const issues = data.packages
    .filter((p) => p.error !== null)
    .map((p) => '<p class="warn">' + esc(p.package + " · " + p.error) + "</p>")
    .join("");
  return (
    '<section id="pkgComparison" tabindex="-1"><h3>' +
    T("Сравнение приложений", "App comparison") +
    " · " +
    esc(data.serial) +
    " · #" +
    esc(data.profile) +
    "</h3><p>" +
    T(
      "Состояние и роли по последней синхронизации. Манифесты всех APK читаются последовательно. Запрошенные разрешения могут быть не выданы. Экспорт учитывает только явное значение true.",
      "State and roles come from the last sync. APK manifests are read sequentially. Requested permissions may not be granted. Export counts only explicit true values.",
    ) +
    "</p>" +
    issues +
    '<div class="row"><strong>' +
    T("Различий", "Differences") +
    " · " +
    data.rows.filter((r) => r.comparison === "different").length +
    "</strong>" +
    (data.differencesOnly
      ? T("Совпадения скрыты", "Identical rows hidden")
      : "") +
    (pages > 1
      ? btn(
          "x:cmpPage:" + (page - 1),
          T("Назад", "Previous"),
          "outline",
          "",
          page === 0,
        ) +
        (page + 1) +
        " / " +
        pages +
        btn(
          "x:cmpPage:" + (page + 1),
          T("Далее", "Next"),
          "outline",
          "",
          page + 1 === pages,
        )
      : "") +
    "</div>" +
    legend +
    '<div class="cmpScroll" tabindex="0" role="region" aria-label="' +
    T("Таблица сравнения", "Comparison table") +
    '"><table style="min-width:' +
    (data.packages.length + 1) * 175 +
    'px"><thead><tr><th scope="col">' +
    T("Показатель", "Property") +
    "</th>" +
    headers +
    "</tr></thead><tbody>" +
    body +
    "</tbody></table></div></section>"
  );
}

// Preserve state-only responses for existing automation. The expanded report
// distinguishes a missing row from a row explicitly marked Uninstalled.
function deviceComparison(left, right, source, target, serial, other) {
  function info(scan, profile, id) {
    const { model, sdk, fingerprint } = buildInfo(scan);
    return {serial: id, profile: profile.id, generation: profileGeneration(scan, profile.id),
      model, sdk, fingerprint, packages: Object.keys(profile.rows).length};
  }
  function code(scan, profile, p) {
    const versions = scan.meta?.versions?.[profile.id];
    if (!versions || !Object.hasOwn(versions, p)) return null;
    return versionCode(versions[p])?.toString() ?? null;
  }
  const counts = {onlySource: 0, onlyTarget: 0, states: 0, versions: 0, unknownVersions: 0, identical: 0};
  const entries = [];
  const names = new Set([...Object.keys(source.rows), ...Object.keys(target.rows)]);
  for (const p of [...names].sort()) {
    const a = Object.hasOwn(source.rows, p), b = Object.hasOwn(target.rows, p);
    const before = a ? source.rows[p] : null, after = b ? target.rows[p] : null;
    const sourceCode = a ? code(left, source, p) : null;
    const targetCode = b ? code(right, target, p) : null;
    const stateChanged = a && b && before !== after;
    let version = null;
    if (!a) counts.onlyTarget++;
    else if (!b) counts.onlySource++;
    else {
      if (stateChanged) counts.states++;
      if (sourceCode === null || targetCode === null) {
        counts.unknownVersions++;
        version = "unknown";
      } else if (sourceCode !== targetCode) {
        counts.versions++;
        version = BigInt(sourceCode) < BigInt(targetCode) ? "higher" : "lower";
      } else if (!stateChanged) {
        counts.identical++;
        continue;
      } else version = "same";
    }
    entries.push({package:p, before, after, sourceCode, targetCode, stateChanged, version});
  }
  return {mode:"compare_devices", source:info(left,source,serial), target:info(right,target,other),
    total:names.size, counts, entries};
}

function deviceComparisonPanel(data, page = 0) {
  const {counts, source, target} = data;
  const pages = Math.max(1, Math.ceil(data.entries.length / 50));
  if (!Number.isInteger(page) || page < 0 || page >= pages) throw "Invalid comparison page";
  const label = (item) => esc(item.serial) + " · #" + item.profile + "<br>" +
    esc(item.model || "—") + " · API " + (item.sdk ?? "—") + "<br><small>" +
    esc(item.fingerprint || "—") + "</small>";
  const cell = (state, code) => "<td>" + (state === null ? T("Нет в списке", "Not listed")
    : esc(stateName(state)) + "<br><small>versionCode " + esc(code ?? "?") + "</small>") + "</td>";
  const body = data.entries.slice(page * 50, (page + 1) * 50).map(r => {
    const change = [];
    if (r.before === null) change.push(T("Только справа", "Right only"));
    if (r.after === null) change.push(T("Только слева", "Left only"));
    if (r.stateChanged) change.push(T("Другое состояние", "State differs"));
    if (r.version === "higher") change.push(T("Версия справа выше", "Higher version on right"));
    if (r.version === "lower") change.push(T("Версия справа ниже", "Lower version on right"));
    if (r.version === "unknown") change.push(T("Версии не сопоставлены", "Versions unavailable"));
    return "<tr><th scope='row'>" +
      (r.before !== null && source.serial === serial && source.profile === user?.id &&
        Object.hasOwn(user.rows, r.package)
        ? btn("x:open:" + encodeURIComponent(r.package), r.package, "accent", "", busy)
        : esc(r.package)) + "</th>" + cell(r.before,r.sourceCode) +
      cell(r.after,r.targetCode) + "<td>" + change.join("<br>") + "</td></tr>";
  }).join("");
  const stats = [
    [T("Всего", "Total"), data.total], [T("Совпадают", "Matching"), counts.identical],
    [T("Только слева", "Left only"), counts.onlySource], [T("Только справа", "Right only"), counts.onlyTarget],
    [T("Состояния различаются", "Different states"), counts.states],
    [T("Версии различаются", "Different versions"), counts.versions],
    [T("Версии не сопоставлены", "Versions unavailable"), counts.unknownVersions],
  ];
  return '<section id="deviceComparison" tabindex="-1"><h3>' + T("Сравнение устройств", "Device comparison") +
    "</h3><p>" + stats.map(([key,n]) => key + " " + n).join(" · ") +
    "</p><small>" + T("Одинаковые номера профилей не подтверждают личность владельца. Состояние и версия считаются отдельно.",
      "Matching profile numbers do not identify the owner. State and version differences are counted independently.") +
    "</small>" + (pages > 1 ? '<div class="row">' +
      btn("x:devicePage:"+(page-1),T("Назад","Previous"),"outline","",page===0) +
      (page+1)+" / "+pages + btn("x:devicePage:"+(page+1),T("Далее","Next"),"outline","",page+1===pages) +
      "</div>" : "") + '<div class="cmpScroll" tabindex="0" role="region" aria-label="' +
    T("Пакеты двух устройств","Packages on both devices") +
    '"><table><thead><tr><th scope="col">' + T("Пакет","Package") + '</th><th scope="col">' +
    label(source) + '</th><th scope="col">' + label(target) + '</th><th scope="col">' +
    T("Сравнение","Comparison") + "</th></tr></thead><tbody>" + body + "</tbody></table></div>" +
    (!data.entries.length ? "<p>" + T("Различий нет", "No differences") + "</p>" : "") + "</section>";
}
