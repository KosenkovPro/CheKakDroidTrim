"use strict";
function renderVector(layers) {
  if (!layers?.length) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 120;
  const ctx = canvas.getContext("2d");
  ctx.beginPath();
  ctx.arc(60, 60, 60, 0, Math.PI * 2);
  ctx.clip();
  const num = (v) => new Float32Array(new Uint32Array([Number(v)]).buffer)[0];
  const color = (x) => {
    let m = x?.match(/0x([a-f0-9]{8})$/i);
    return m ? "#" + m[1].slice(2) + m[1].slice(0, 2) : null;
  };
  let rendered = 0;
  for (const layer of layers) {
    const field = (s, k) =>
      s.match(new RegExp("android:" + k + "\\([^)]*\\)=(.*)"))?.[1]?.trim();
    const size = (k) => num(field(layer, k)?.split(")").pop());
    const w = size("viewportWidth"),
      h = size("viewportHeight");
    if (!w || !h) {
      const background = color(layer);
      if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, 120, 120);
        rendered++;
      }
      continue;
    }
    ctx.save();
    ctx.translate(-30, -30);
    ctx.scale(180 / w, 180 / h);
    const groups = [];
    const chunks = layer.split(/(?=^[ ]*E: (?:group|clip-path|path) )/m);
    for (const chunk of chunks) {
      const tag = chunk.match(/^( *)E: (group|clip-path|path) /);
      if (!tag) continue;
      while (groups.length && groups.at(-1) >= tag[1].length) {
        ctx.restore();
        groups.pop();
      }
      const value = (k, fallback = 0) => {
        const raw = field(chunk, k);
        if (!raw) return fallback;
        const v = num(raw.split(")").pop());
        return Number.isFinite(v) ? v : fallback;
      };
      if (tag[2] === "group") {
        groups.push(tag[1].length);
        ctx.save();
        const x = value("pivotX"),
          y = value("pivotY");
        ctx.translate(x + value("translateX"), y + value("translateY"));
        ctx.rotate((value("rotation") * Math.PI) / 180);
        ctx.scale(value("scaleX", 1), value("scaleY", 1));
        ctx.translate(-x, -y);
        continue;
      }
      let data = field(chunk, "pathData")?.split('"')[1],
        fill = color(field(chunk, "fillColor")),
        stroke = color(field(chunk, "strokeColor"));
      if (tag[2] === "clip-path") {
        if (data)
          try {
            ctx.clip(new Path2D(data));
          } catch {}
        continue;
      }
      if (
        chunk.includes("E: gradient ") &&
        chunk.includes('"android:fillColor"')
      ) {
        try {
          const type = Number(field(chunk, "type")?.split(")").pop() || 0);
          const x = value("centerX"),
            y = value("centerY");
          const g =
            type === 1
              ? ctx.createRadialGradient(x, y, 0, x, y, value("gradientRadius"))
              : type === 2
                ? ctx.createConicGradient(0, x, y)
                : ctx.createLinearGradient(
                    value("startX"),
                    value("startY"),
                    value("endX"),
                    value("endY"),
                  );
          const stops = chunk.split("E: item ").slice(1);
          if (stops.length) {
            for (const item of stops)
              g.addColorStop(
                num(field(item, "offset")?.split(")").pop()),
                color(field(item, "color")),
              );
          } else {
            g.addColorStop(0, color(field(chunk, "startColor")));
            const mid = color(field(chunk, "centerColor"));
            if (mid) g.addColorStop(0.5, mid);
            g.addColorStop(1, color(field(chunk, "endColor")));
          }
          fill = g;
        } catch {}
      }
      if (!data || (!fill && !stroke)) continue;
      try {
        const path = new Path2D(data);
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill(
            path,
            field(chunk, "fillType")?.endsWith("0x1") ? "evenodd" : "nonzero",
          );
        }
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth =
            num(field(chunk, "strokeWidth")?.split(")").pop()) || 1;
          ctx.stroke(path);
        }
        rendered++;
      } catch {}
    }
    for (const _ of groups) ctx.restore();
    ctx.restore();
  }
  return rendered ? canvas.toDataURL() : null;
}
let storedMediaKeys;
function rememberMedia(key,data){
  if(media.size>=256&&!media.has(key))media.delete(media.keys().next().value);
  media.set(key,data);
}
function storedKeys(){
  return storedMediaKeys??=new Set(Object.keys(localStorage).filter(k=>k.startsWith("media:")));
}
if(typeof window!=="undefined")window.addEventListener("storage",e=>{
  if(!e.key||e.key.startsWith("media:")){storedMediaKeys=undefined;media.clear()}
});
function cachedMedia(p) {
  const key = mediaKey(p);
  if (!media.has(key)) {
    try {
      if(!storedKeys().has("media:"+key))return;
      const data = JSON.parse(localStorage.getItem("media:" + key));
      if(data)rememberMedia(key,data);
    } catch {}
  }
  return media.get(key);
}
function cacheMedia(p, v) {
  v.icon ??= renderVector(v.layers);
  delete v.layers;
  if (v.error) return;
  const key = mediaKey(p);
  rememberMedia(key,v);
  try {
    const keys=storedKeys(),name="media:"+key;
    while(keys.size>=80&&!keys.has(name)){
      const first=keys.values().next().value;
      localStorage.removeItem(first);
      keys.delete(first);
    }
    localStorage.setItem(name,JSON.stringify(v));
    keys.add(name);
  } catch {}
}
function graph(p, live = { items: [] }) {
  const edges = new Map(),
    adj = new Map();
  function add(from, to, source) {
    if (typeof from !== "string" || typeof to !== "string") return;
    let key = JSON.stringify([from, to]);
    if (!edges.has(key)) edges.set(key, { from, to, sources: [] });
    edges.get(key).sources.push(source);
    for (let [a, b] of [
      [from, to],
      [to, from],
    ]) {
      if (!adj.has(a)) adj.set(a, new Set());
      adj.get(a).add(b);
    }
  }
  for (const c of cats)
    for (const [id, x] of Object.entries(c.data)) {
      for (let v of x.dependencies || []) add(id, v, c.format);
      for (let v of x.neededBy || []) add(v, id, c.format);
    }
  for (const x of live.items)
    if (x.kind === "library" || x.kind === "optionalLibrary")
      add(x.from, x.to, "Android · " + x.kind + " · " + x.evidence);
  let seen = new Set(p ? [p] : Object.keys(user.rows));
  for (let id of seen) for (let v of adj.get(id) || []) seen.add(v);
  return {
    mode: "graph",
    root: p || null,
    nodes: [...seen].map((id) => ({ id, state: user.rows[id] ?? null })),
    edges: [...edges.values()].filter((x) => seen.has(x.from)),
    scope: "catalog + Android libraries",
    androidIssue: live.libraryIssue,
    scanned: live.scanned,
    related: live.items.filter((x) => !p || x.from === p || x.to === p),
  };
}
function firmwareReports() {
  return buildEvidence(buildInfo(d), community);
}
function scenario() {
  const reports = firmwareReports().filter((x) => x.outcome === "restored");
  return reports
    .filter(
      (x) =>
        user.rows[x.package] === "Enabled" &&
        !assess(row([x.package, "Enabled"])).role,
    )
    .map((x) => x.package);
}
function privacyControls(data) {
  const options = {
    background: T("Фоновая работа", "Background work"),
    camera: T("Камера", "Camera"),
    microphone: T("Микрофон", "Microphone"),
    notifications: T("Уведомления", "Notifications"),
    contacts: T("Чтение контактов", "Read contacts"),
  };
  return (
    "<h4>" +
    T("Профили ограничений", "Privacy restrictions") +
    "</h4><p>" +
    T(
      "Сначала проверьте план. Для изменения нужен расширенный режим.",
      "Review the plan first. Changes require advanced access.",
    ) +
    "</p>" +
    '<h4>' + T("Фоновая работа выбранных приложений", "Background work for selected apps") +
    " · " + selected.size + " / 10</h4>" +
    T("Выберите 2–10 приложений в списке, включая скрытые фильтром.", "Select 2–10 apps. Filtered-out selections are included.") +
    '<div class="row">' +
    btn("x:privacy_profile:preview:group",T("План группы","Preview group"),"outline","",busy || stale || selected.size < 2 || selected.size > 10) +
    btn("x:privacy_profile:preview_rollback:group",T("Возврат группы","Preview group rollback"),"outline","",busy || stale || selected.size < 2 || selected.size > 10) +
    "</div>" +
    Object.entries(options)
      .map(
        ([preset, label]) =>
          '<div class="row"><strong>' +
          label +
          "</strong>" +
          btn(
            "x:privacy_profile:preview:" + preset,
            T("План", "Preview"),
            "outline",
            "",
            busy || stale,
          ) +
          btn(
            "x:privacy_profile:preview_rollback:" + preset,
            T("План возврата", "Preview rollback"),
            "outline",
            "",
            busy || stale,
          ) +
          "</div>",
      )
      .join("")
  );
}
function privacyPanel(data) {
  const ops = data.android.appOps,
    permissions = data.android.permissions;
  const unique = (key) =>
    [...new Set(data.parts.flatMap((p) => p[key] || []))].sort();
  const section = (title, rows, open = false) =>
    "<details" +
    (open ? " open" : "") +
    "><summary>" +
    title +
    " · " +
    rows.length +
    "</summary>" +
    rows.map((row) => "<p>" + esc(row) + "</p>").join("") +
    "</details>";
  const granted = (entries) =>
    Object.entries(entries).map(
      ([name, value]) =>
        name +
        " · " +
        (value ? T("выдано", "granted") : T("не выдано", "not granted")),
    );
  const labels = {
    access: T("обращение", "access"),
    rejection: T("отказ", "rejection"),
    running: T("выполняется", "running"),
  };
  const skipped = data.parts.reduce((n, p) => n + (p.skippedStrings || 0), 0);
  return (
    '<div id="privacyReport"><h3>' +
    esc(data.package) +
    " · #" +
    data.profile +
    "</h3>" +
    "<p>" +
    esc(new Date(data.observedAt).toLocaleString(pref.locale || (pref.en ? "en-US" : "ru-RU"))) +
    " · " +
    data.parts.length +
    " APK</p>" +
    (data.issues.length
      ? section(T("Неполные данные", "Partial data"), data.issues, true)
      : "") +
    "<h4>" +
    T("Наблюдения Android", "Android observations") +
    "</h4><p>" +
    T(
      "Отметки AppOps не показывают сетевые соединения. Отсутствие отметок не исключает обращений.",
      "AppOps records do not show network connections. Missing records cannot rule out access.",
    ) +
    "</p>" +
    (data.permissionEvidence?.length
      ? section(T("Манифест, выдача и события", "Declarations, grants and events"),
          data.permissionEvidence.map(x => [
            x.permission,
            x.declaredBy.join(", ") || T("Нет в прочитанных декларациях", "Not in inspected declarations"),
            x.runtimeGranted === null ? T("Выдача неизвестна", "Grant unknown") :
              x.runtimeGranted ? T("Выдано", "Granted") : T("Не выдано", "Not granted"),
            ...x.modes.map(m => (m.uidPrefix ? "UID " : "") + m.mode),
            x.eventsReadable
              ? x.events.map(e => [labels[e.kind], e.when].filter(Boolean).join(" ")).join(", ") ||
                T("Нет записей событий", "No recorded events")
              : T("События недоступны", "Events unavailable"),
          ].join(" · ")), true)
      : "") +
    (ops
      ? section(
          T("События AppOps", "AppOps events"),
          ops.events.map((e) =>
            [e.op, labels[e.kind], e.when].filter(Boolean).join(" · "),
          ),
          true,
        ) +
        section(
          T("Режимы AppOps", "AppOps modes"),
          ops.modes.map(
            (m) => m.op + " · " + m.mode + (m.uidPrefix ? " · UID" : ""),
          ),
        ) +
        (ops.unparsed
          ? "<p>" +
            T("Не разобрано полей AppOps", "Unparsed AppOps fields") +
            " · " +
            ops.unparsed +
            "</p>"
          : "")
      : "") +
    (permissions
      ? section(
          T("Разрешения профиля", "Runtime permissions"),
          granted(permissions.runtime),
        ) +
        section(
          T("Разрешения установки", "Install permissions"),
          granted(permissions.install),
        )
      : "") +
    "<h4>" +
    T("Признаки в APK", "Static APK evidence") +
    "</h4><p>" +
    T(
      "Имена классов, адреса и подписки на события не подтверждают запуск или передачу данных.",
      "Class names, hosts and event filters do not prove execution or data transfer.",
    ) +
    "</p>" +
    section(T("Возможные SDK", "Possible SDKs"), unique("sdkHints"), true) +
    section(T("Хосты URL в DEX", "URL hosts in DEX"), unique("urlHosts")) +
    section(
      T("Хосты фильтров манифеста", "Manifest filter hosts"),
      unique("intentHosts"),
    ) +
    section(
      T("Автозапуск и обновление", "Startup and package updates"),
      data.parts.flatMap((p) =>
        p.startup.map((e) => e.receiver + " · " + e.action),
      ),
    ) +
    section(
      T("Запрошенные разрешения", "Requested permissions"),
      unique("requested"),
    ) +
    (skipped
      ? "<p>" +
        T("Пропущено строк DEX", "Skipped DEX strings") +
        " · " +
        skipped +
        "</p>"
      : "") +
    "</div>"
  );
}
function performancePanel(data) {
  const metric = {
    cpuPct: "CPU · %",
    availableMiB: T("Доступная ОЗУ · МиБ", "Available RAM · MiB"),
    dataFreeMiB: T("Свободно /data · МиБ", "Free /data · MiB"),
    batteryPct: T("Заряд · %", "Battery · %"),
    batteryC: T("Температура батареи · °C", "Battery temperature · °C"),
    processes: T("Процессы", "Processes"),
    services: T("Активные службы", "Active services"),
    registeredJobs: T("Зарегистрированные задания", "Registered jobs"),
    rxKiBs: T("Приём · КиБ/с", "Receive · KiB/s"),
    txKiBs: T("Передача · КиБ/с", "Transmit · KiB/s"),
  };
  if (data.target)
    Object.assign(metric, {
      appProcesses: T("Приложение · процессы", "App · processes"),
      appRssMiB: T("Приложение · RSS, МиБ", "App · RSS, MiB"),
      appServices: T("Приложение · службы", "App · services"),
      appJobs: T("Приложение · задания", "App · jobs"),
    });
  const targetName = (row) =>
    row.target
      ? esc(row.target.package) + " · #" + esc(row.target.user)
      : T("Устройство", "Device");
  const fmt = (n) =>
    Number.isFinite(n)
      ? n.toLocaleString(pref.locale || (pref.en ? "en-US" : "ru-RU"), {
          maximumFractionDigits: 2,
        })
      : "—";
  const stamp = (ms) =>
    esc(new Date(ms).toLocaleString(pref.locale || (pref.en ? "en-US" : "ru-RU")));
  const heading = (row) =>
    targetName(row) +
    " · " +
    stamp(row.startedAt) +
    " · " +
    fmt(row.count) +
    " × " +
    fmt(row.intervalMs) +
    " ms";
  const history = btn(
    "x:performance:history",
    T("История замеров", "Measurement history"),
    "outline",
    "",
    busy,
  );
  if (data.mode === "performance_history") {
    const rows = data.series;
    const reasons = {
      baseline: T("Исходная серия", "Baseline"),
      serial: T("Другое устройство", "Different device"),
      target: T("Другое приложение, UID или профиль", "Different app, UID or profile"),
      count: T("Другое число замеров", "Different sample count"),
      intervalMs: T("Другой интервал", "Different interval"),
      build: T("Другая сборка", "Different build"),
      order: T("Серия началась до конца исходной", "Started before the baseline ended"),
      metrics: T("Нет общих показателей", "No common metrics"),
    };
    const warning = data.unreadable
      ? "<p>" +
        T("Пропущено повреждённых серий", "Unreadable series skipped") +
        " · " +
        fmt(data.unreadable) +
        "</p>"
      : "";
    if (!rows.length)
      return (
        warning +
        "<p>" +
        T("Сохранённых серий пока нет", "No saved series yet") +
        "</p>"
      );
    return (
      warning +
      "<h3>" +
      T("История замеров", "Measurement history") +
      "</h3>" +
      "<label>" +
      T("До изменения", "Before change") +
      ' <select id="zperfBefore"' + (busy ? " disabled" : "") + ">" +
      rows
        .map(
          (r, i) =>
            '<option value="' +
            esc(r.id) +
            '" ' +
            ((data.before ? data.before === r.id : i === 1) ? "selected" : "") +
            ">" +
            heading(r) +
            "</option>",
        )
        .join("") +
      "</select></label>" +
      rows
        .map(
          (r, i) =>
            '<div class="row"><strong>' +
            heading(r) +
            "</strong>" +
            btn(
              "x:performance:show:" + i,
              T("Открыть", "Open"),
              "outline",
              "",
              busy,
            ) +
            (r.comparisonIssue
              ? "<small>" + esc(reasons[r.comparisonIssue] || r.comparisonIssue) + "</small>"
              : rows.length > 1
              ? btn(
                  "x:performance:compare:" + i,
                  T("Сравнить как «после»", "Compare as after"),
                  "outline",
                  "",
                  busy,
                )
              : "") +
            "</div><small>" +
            esc(r.build) +
            "</small>",
        )
        .join("")
    );
  }
  if (data.mode === "performance_comparison")
    return (
      "<h3>" +
      T("Медианы до и после", "Before and after medians") +
      " · " +
      targetName(data) +
      "</h3><p>" +
      T(
        "Разница не доказывает причину изменения.",
        "A difference does not establish a cause.",
      ) +
      " " +
      (data.sameBoot
        ? ""
        : T(
            "Между сериями была перезагрузка.",
            "Device restarted between runs.",
          )) +
      "</p>" +
      Object.entries(metric)
        .map(([k, label]) => {
          const row = data.delta[k];
          return (
            "<p><strong>" +
            label +
            "</strong> · " +
            (row
              ? fmt(row.before) +
                " → " +
                fmt(row.after) +
                " · Δ " +
                (row.change > 0 ? "+" : "") +
                fmt(row.change) +
                " (" +
                fmt(row.beforeCount) +
                "/" +
                fmt(row.afterCount) +
                ")" +
                (Number.isFinite(row.changePercent) ? " · " + fmt(row.changePercent) + "%" : "") +
                (row.partial ? " · " + T("Есть пропуски", "Missing samples") : "") +
                (Number.isFinite(row.beforeP95) && Number.isFinite(row.afterP95)
                  ? " · P95 " + fmt(row.beforeP95) + " → " + fmt(row.afterP95) : "")
              : "—") +
            "</p>"
          );
        })
        .join("") +
      history
    );
  const causes = new Map([
    ["denied", T("Нет доступа", "Access denied")],
    ["unavailable", T("Источник недоступен", "Source unavailable")],
    ["malformed", T("Неизвестный формат", "Unrecognized format")],
    ["counterReset", T("Счётчик уменьшился", "Counter decreased")],
    ["noTicks", T("Нет тактов CPU", "No CPU ticks")],
    ["interfacesChanged", T("Изменился набор интерфейсов", "Interfaces changed")],
    ["badInterval", T("Некорректный интервал", "Invalid interval")],
    ["overflow", T("Переполнение счётчика", "Counter overflow")],
  ]);
  const reasonFor = (code) =>
    causes.get(code) ?? T("Причина неизвестна", "Unknown reason");
  const readings = (key, label) => {
    const rows = data.samples.map((row, i) => {
      const n = row.metrics[key];
      const code = row.counterIssues?.[key];
      const value = Number.isFinite(n)
        ? fmt(n)
        : code
          ? reasonFor(code)
          : T("Нет данных", "Unavailable");
      return (
        '<tr><th scope="row">' + (i + 1) + "</th><td>" + stamp(row.at) +
        "</td><td>" + value + "</td></tr>"
      );
    });
    return (
      '<details class="perfReadings"><summary>' +
      T("Все замеры", "All readings") + " · " + label +
      '</summary><table aria-label="' + label + '"><thead><tr><th scope="col">№</th>' +
      '<th scope="col">' + T("Время", "Time") + '</th><th scope="col">' +
      T("Значение", "Value") + "</th></tr></thead><tbody>" +
      rows.join("") + "</tbody></table></details>"
    );
  };
  const graph = (key, label) => {
    const gaps = new Map();
    data.samples.forEach((row, i) => {
      const code = row.counterIssues?.[key];
      if (!code || Number.isFinite(row.metrics?.[key])) return;
      const reason = reasonFor(code);
      if (!gaps.has(reason)) gaps.set(reason, []);
      gaps.get(reason).push(i + 1);
    });
    const notes = Array.from(gaps, ([reason, indices]) =>
      "<p>" + reason + " · № " + indices.join(", ") + "</p>",
    ).join("");
    const stats = data.summary[key];
    if (!stats)
      return (
        '<div class="perfGraph">' +
        label +
        " · " +
        T("Нет данных", "Unavailable") +
        notes +
        "</div>"
      );
    let last = null;
    const times = [];
    let total = 0;
    for (const row of data.samples) {
      total += Number(row.elapsedMs);
      times.push(total);
    }
    const points = data.samples
      .map((row, i) => {
        const n = row.metrics[key];
        if (!Number.isFinite(n)) {
          last = null;
          return "";
        }
        const x = 5 + (290 * (times[i] - times[0])) / (total - times[0] || 1);
        const y =
          stats.max === stats.min
            ? 36
            : 66 - (60 * (n - stats.min)) / (stats.max - stats.min);
        const line = last
          ? '<line x1="' +
            last.x +
            '" y1="' +
            last.y +
            '" x2="' +
            x +
            '" y2="' +
            y +
            '"/>'
          : "";
        last = { x, y };
        return (
          line +
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="2.5"><title>' +
          stamp(row.at) +
          " · " +
          fmt(n) +
          "</title></circle>"
        );
      })
      .join("");
    return (
      '<div class="perfGraph"><strong>' +
      label +
      "</strong><p>" +
      T("Медиана", "Median") +
      " " +
      fmt(stats.median) +
      " · " +
      fmt(stats.count) +
      "/" +
      fmt(data.count) +
      '</p><svg role="img" aria-label="' +
      label +
      '" viewBox="0 0 300 72">' +
      points +
      "</svg><small>min " +
      fmt(stats.min) +
      " · max " +
      fmt(stats.max) +
      (Number.isFinite(stats.p95) ? " · P95 " + fmt(stats.p95) : "") +
      (stats.missing ? " · " + T("Пропусков", "Missing") + " " + fmt(stats.missing) : "") +
      "</small>" +
      notes +
      readings(key, label) +
      "</div>"
    );
  };
  return (
    "<h3>" +
    heading(data) +
    "</h3><p>" +
    esc(data.build) +
    "</p>" +
    '<div class="perfGrid">' +
    Object.entries(metric)
      .map(([k, v]) => graph(k, v))
      .join("") +
    "</div>" +
    "<h4>" +
    T("Процессы и службы по замерам", "Processes and services by sample") +
    "</h4>" +
    data.samples
      .map(
        (row) =>
          "<details><summary>" +
          stamp(row.at) +
          " · " +
          fmt(row.elapsedMs) +
          " ms</summary>" +
          (data.target
            ? "<h4>" +
              targetName(data) +
              "</h4>" +
              (row.app?.processes
                ?.map(
                  (p) =>
                    "<p>" +
                    esc(p.name) +
                    " · PID " +
                    fmt(p.pid) +
                    " · " +
                    fmt(p.rssKiB) +
                    " KiB</p>",
                )
                .join("") || "—") +
              "<p>" +
              T("Активные службы", "Active services") +
              " · " +
              esc(row.app?.services?.join(", ") || "—") +
              "</p>" +
              "<h4>" +
              T("Устройство · RSS", "Device · RSS") +
              "</h4>"
            : "") +
          (row.topRss || [])
            .map(
              (p) =>
                "<p>" +
                esc(p.name) +
                " · PID " +
                fmt(p.pid) +
                " · " +
                fmt(p.rssKiB) +
                " KiB</p>",
            )
            .join("") +
          "</details>",
      )
      .join("") +
    history
  );
}
function graphOverview(data, detail) {
  const counts = new Map();
  for (const { from, to } of data.edges) {
    for (const id of new Set([from, to]))
      counts.set(id, (counts.get(id) || 0) + 1);
  }
  const packages = data.nodes
    .filter((n) => n.state !== null)
    .sort(
      (a, b) =>
        (counts.get(b.id) || 0) - (counts.get(a.id) || 0) ||
        a.id.localeCompare(b.id),
    );
  const options = packages.map((n) => [
    n.id,
    n.id + " · " + (counts.get(n.id) || 0),
  ]);
  return (
    "<h3>" +
    T("Граф зависимостей", "Dependency graph") +
    "</h3><p>" +
    T("Пакеты профиля", "Profile packages") +
    " · " +
    packages.length +
    " / " +
    data.nodes.length +
    " · " +
    T("Связи", "Links") +
    " · " +
    data.edges.length +
    "</p>" +
    (data.androidIssue
      ? '<p class="warn">' + esc(data.androidIssue) + "</p>"
      : "") +
    "<p>" +
    T(
      "Число рядом с пакетом учитывает связи каталогов и библиотек, включая необязательные. Выберите пакет для направленного обхода. Он исключает необязательные библиотеки и учитывает оверлеи.",
      "Counts include catalog and library links, including optional libraries. Choose a package for directed traversal, which excludes optional libraries and includes overlays.",
    ) +
    "</p>" +
    (packages.length
      ? '<div class="row"><label>' +
        T("Начальный пакет", "Starting package") +
        " " +
        select("zgraphRoot", options, data.root || packages[0].id) +
        "</label>" +
        btn(
          "x:dependency_tree:graph",
          T("От чего зависит", "Dependencies"),
          "outline",
          "",
          busy,
        ) +
        btn(
          "x:dependency_paths:graph",
          T("Кто зависит", "Dependents"),
          "outline",
          "",
          busy,
        ) +
        "</div>"
      : "") +
    detail
  );
}
function dependencyExplorer(data) {
  const view = data.explorer;
  if (!view) return "";
  const { node, query, page, pages, total, items, path, cycle } = view;
  const jump = (id) =>
    btn("x:explore:node:" + encodeURIComponent(id), id, "outline", "", busy);
  const trail = (ids, separator) =>
    ids.length <= 80
      ? ids.map(jump).join(separator)
      : ids.slice(0, 40).map(jump).join(separator) +
        " … " +
        T("Пропущено", "Omitted") +
        " " +
        (ids.length - 80) +
        " … " +
        ids.slice(-40).map(jump).join(separator);
  const control = (key, label, disabled = false) =>
    btn("x:explore:" + key, label, "outline", "", busy || disabled);
  const backward = data.mode === "dependency_paths";
  const label = T("Найти пакет в графе", "Find package in graph");
  const card = (n) => {
    const incoming = n.edges.some((e) => e.to === node);
    const outgoing = n.edges.some((e) => e.from === node);
    const arrow =
      n.id === node ? "↻" : incoming && outgoing ? "↔" : incoming ? "←" : "→";
    const direction =
      n.id === node
        ? T("Петля", "Self-loop")
        : incoming && outgoing
          ? T("Взаимная связь", "Reciprocal")
          : incoming
            ? T("Потребитель", "Consumer")
            : T("Поставщик", "Provider");
    const declared = n.edges.some((e) => e.confidence === "declared");
    const evidence = n.edges
      .map(
        (e) =>
          "<p>" +
          esc(e.from + " → " + e.to) +
          "<br>" +
          esc([e.kind, e.source, e.detail].filter(Boolean).join(" · ")) +
          " · " +
          (e.confidence === "declared"
            ? T("Объявлено", "Declared")
            : T("Не проверено", "Unverified")) +
          "</p>",
      )
      .join("");
    return (
      '<div class="depBranch">' +
      (query
        ? ""
        : '<span aria-hidden="true" class="depArrow">' + arrow + "</span>") +
      '<div class="depNode">' +
      jump(n.id) +
      "<small>" +
      esc(stateName(n.state)) +
      " · " +
      T("Глубина", "Depth") +
      " " +
      n.distance +
      "</small>" +
      (evidence
        ? '<details><summary class="' +
          (declared ? "" : "warn") +
          '">' +
          direction +
          " · " +
          (declared
            ? T("Объявлено", "Declared")
            : T("Только каталог", "Catalog only")) +
          " (" +
          n.edges.length +
          ")</summary>" +
          evidence +
          "</details>"
        : "") +
      "</div></div>"
    );
  };
  return (
    '<section id="depExplorer" tabindex="-1" aria-labelledby="depTitle"><h4 id="depTitle">' +
    T("Интерактивный граф", "Interactive graph") +
    "</h4>" +
    '<div class="row">' +
    control(
      "reverse",
      backward
        ? T("К поставщикам", "Show providers")
        : T("К потребителям", "Show consumers"),
    ) +
    control(
      "source",
      data.declaredOnly
        ? T("Включить каталоги", "Include catalogs")
        : T("Только объявленные", "Declared only"),
    ) +
    "</div>" +
    "<p>" +
    (data.declaredOnly
      ? T("Источники Android", "Android sources")
      : T("Android и каталоги", "Android and catalogs")) +
    " · " +
    T(
      "Кратчайший путь от потребителя к поставщику",
      "Shortest path from consumer to provider",
    ) +
    "</p>" +
    '<div class="depPath">' +
    trail(path, " → ") +
    "</div>" +
    (cycle.length
      ? '<details class="warn"><summary>' +
        T("Входит в цикл", "In a cycle") +
        " · " +
        cycle.length +
        '</summary><div class="depPath">' +
        trail(cycle, "") +
        "</div></details>"
      : "") +
    '<form class="row" id="depSearch"><input type="search" id="zdepQuery" class="grow" aria-label="' +
    label +
    '" placeholder="' +
    label +
    '" value="' +
    esc(query) +
    '"><button type="submit" class="outline">' +
    T("Найти", "Search") +
    "</button></form>" +
    '<div class="row">' +
    (query ? control("clear", T("К соседям", "Back to neighbors")) : "") +
    '<strong role="status">' +
    (query
      ? T("Совпадения", "Matches")
      : T("Соседи в этом обходе", "Neighbors in traversal")) +
    " · " +
    total +
    "</strong>" +
    (pages > 1
      ? control("prev", T("Назад", "Previous"), page === 0) +
        (page + 1) +
        " / " +
        pages +
        control("next", T("Далее", "Next"), page + 1 === pages)
      : "") +
    "</div>" +
    '<div class="depMap ' +
    (query ? "searching" : "") +
    '"><div class="depHub"><strong>' +
    esc(node) +
    "</strong><small>" +
    esc(stateName(data.nodes.find((n) => n.id === node).state)) +
    "</small>" +
    btn(
      "x:open:" + encodeURIComponent(node),
      T("Карточка", "Details"),
      "accent",
    ) +
    control("root", T("Начать отсюда", "Start here"), node === data.root) +
    '</div><div class="depLeaves">' +
    items.map(card).join("") +
    "</div></div></section>"
  );
}
function handlerReport(alt) {
  if (alt.dexHandlers == null) return "";
  return (
    "<p>" +
    T("Обработчики исключений", "Exception handlers") +
    " · DEX " + esc(String(alt.dexHandlers)) +
    " · JVM " + esc(String(alt.jvmHandlers)) +
    (alt.preserveHandlers
      ? " · " + T(
          "Повторное преобразование с сохранением обработчиков",
          "Converted again to preserve exception handlers",
        )
      : "") +
    "</p>"
  );
}
function reportText(label, text) {
  return '<pre tabindex="0" role="region" aria-label="' + esc(label) + '">' + esc(text) + "</pre>";
}
function originalCatchPanel(row) {
  if (!row.catchOrderRestored) return "";
  return (
    "<details><summary>" +
    T(
      "Порядок catch восстановлен по байткоду. Показать исходный вывод CFR",
      "Catch order restored from bytecode. Show original CFR output",
    ) +
    "</summary>" + reportText(T("Исходный вывод CFR", "Original CFR output"), row.originalSource) + "</details>"
  );
}
function vineflowerRetryPanel(retry) {
  if (!retry) return "";
  const allocations = retry.uninitializedAllocations || [];
  const usable = ["parsed", "pseudocode"].includes(retry.status);
  const title = T("Повторный анализ Vineflower", "Vineflower retry");
  return (
    "<details" + (usable ? " open" : "") + "><summary>" +
    title + " · " + esc(retry.status) + "</summary>" +
    (retry.explicitCatchAll
      ? "<p>" + T(
          "Обработчики всех исключений показаны через catch (Throwable). Количество — ",
          "Catch-all handlers shown as catch (Throwable). Count — ",
        ) + esc(String(retry.explicitCatchAll)) + "</p>"
      : "") +
    (allocations.length
      ? "<p class='warn'>" + T(
          "Псевдокод. DroidTrimPseudo.allocateWithoutConstructor обозначает выделение объекта без вызова конструктора. Сверьте со Smali.",
          "Pseudocode. DroidTrimPseudo.allocateWithoutConstructor denotes allocation without calling a constructor. Check against Smali.",
        ) + "</p>" +
        allocations.map((site) =>
          "<p>NEW " + esc(site.type) + " · ASTORE " + esc(String(site.local)) + "</p>",
        ).join("")
      : "") +
    reportText(T("Повторный анализ Vineflower", "Vineflower retry"), retry.source || retry.failure || "") + "</details>"
  );
}
function archiveSelectionReason(code) {
  const messages = {
    "indexed-apks-required": ["Нужен архив APKS с индексом", "An indexed APKS archive is required"],
    "missing-features": ["Неполный список возможностей Android. Нельзя проверить условия модулей.", "Android feature list incomplete. Cannot evaluate module requirements."],
    "unknown-locale": ["Не удалось определить языки устройства", "Cannot determine device languages"],
    "unknown-density": ["Не удалось определить плотность экрана", "Cannot determine display density"],
    "unknown-texture-support": ["Не удалось определить поддерживаемые форматы текстур", "Cannot determine supported texture formats"],
    "texture-mismatch": ["Форматы текстур не подходят устройству", "No compatible texture format"],
    "abi-mismatch": ["Нет подходящей архитектуры процессора", "No compatible CPU architecture"],
    "unknown-abis": ["Не удалось определить архитектуры устройства", "Cannot determine device architectures"],
    "unknown-abi": ["Индекс содержит неизвестную архитектуру", "Unknown CPU architecture in the index"],
    "missing-abis": ["Нет сведений об архитектурах варианта", "Variant architecture information missing"],
    "invalid-multi-abi": ["Некорректная комбинация архитектур в индексе", "Invalid architecture combination in the index"],
    "unknown-sdk": ["Не удалось прочитать уровень API из индекса", "Cannot read API level from the index"],
    "ambiguous-sdk": ["Неоднозначные ограничения версии Android", "Ambiguous Android version requirements"],
    "manifest-sdk": ["Не подтверждена совместимость с минимальной версией Android из манифеста", "Cannot satisfy the minimum Android version in the manifest"],
    "missing-variants": ["В индексе нет списка вариантов", "Variant list missing from the index"],
    "no-unique-variant": ["Нельзя выбрать единственный вариант для устройства", "Cannot select a unique device variant"],
    "missing-base": ["Не найден подходящий базовый модуль", "No eligible base module"],
    "missing-module-master": ["У модуля нет подходящего основного APK", "No matching master APK for a module"],
    "missing-compatible-split": ["Для модуля не найдена совместимая часть", "No compatible split for a module"],
    "missing-required-split": ["В наборе нет обязательной части APK", "A required split is missing"],
    "invalid-split-rules": ["Не удалось сопоставить правила манифестов с частями APK", "Cannot match manifest rules to APK parts"],
    "incomplete-split-set": ["Выбранным APK не хватает обязательной части или типа", "Selected APKs lack a required split or type"],
    "unavailable-dependency": ["Недоступна зависимость модуля", "A module dependency is unavailable"],
    "country-or-device-group": ["Нужны сведения о стране или группе устройств", "Country or device group information required"],
    "unknown-delivery": ["Не удалось проверить условия получения модуля", "Cannot evaluate module delivery conditions"],
    "unsupported-targeting": ["Условия подбора из индекса не поддерживаются", "Unsupported targeting conditions in the index"],
  };
  return Object.hasOwn(messages, code)
    ? T(...messages[code]) + " · <code>" + esc(code) + "</code>"
    : esc(code);
}
function oemWarnings(data) {
  const hints = [];
  if (data.conflict) {
    hints.push(
      T(
        "Разные семейства в разделах прошивки. Подсказки по префиксам отключены.",
        "Mixed firmware families. Package prefix hints are disabled.",
      ) + " " + (data.families || []).join(", "),
    );
  }
  if (data.firmwareMismatch)
    hints.push(T(
      "Признаки оболочки расходятся с маркой устройства.",
      "Skin properties differ from the device brand.",
    ));
  if (data.firmwareUnreadable?.length)
    hints.push(
      T("Не удалось прочитать", "Could not read") +
        " · " + data.firmwareUnreadable.join(", "),
    );
  return (
    (data.firmwareFamilies?.length
      ? "<p>" + T("Признаки оболочки", "Skin indicators") + " · " +
        esc(data.firmwareFamilies.join(", ")) + "</p>"
      : "") +
    hints.map((hint) => '<p class="warn">' + esc(hint.trim()) + "</p>").join("")
  );
}

function splitRulesPanel(verification) {
  const rows = [];
  for (const rule of verification?.splitRules || []) {
    const lines = [];
    if (rule.isSplitRequired)
      lines.push(T("Требуются дополнительные APK", "Additional APKs required"));
    for (const [label, items] of [
      [T("Зависимости", "Dependencies"), rule.dependencies],
      [T("Обязательные типы", "Required types"), rule.requiredTypes],
      [T("Предоставляемые типы", "Provided types"), rule.providedTypes],
    ]) {
      if (items?.length) lines.push(label + " · " + items.join(", "));
    }
    if (lines.length)
      rows.push("<p><b>" + esc(rule.split || "base") + "</b><br>" +
        lines.map((line) => esc(line)).join("<br>") + "</p>");
  }
  return rows.length ? "<details><summary>" +
    T("Требования частей APK", "APK split requirements") +
    "</summary>" + rows.join("") + "</details>" : "";
}
function installedPackageSummary(data) {
  const unknown = T("Неизвестно", "Unknown");
  const effective = ["Enabled", "Disabled"].includes(data.installedState)
    ? stateName(data.installedState) : unknown;
  const setting = [
    T("По умолчанию", "Default"),
    T("Включено явно", "Explicitly enabled"),
    T("Отключено явно", "Explicitly disabled"),
    T("Отключено пользователем", "Disabled by user"),
    T("Отключено до использования", "Disabled until used"),
  ];
  const mode = Number.isInteger(data.enabledSetting) ? setting[data.enabledSetting] : null;
  const stopped = data.stopped === true ? T("Да", "Yes")
    : data.stopped === false ? T("Нет", "No") : unknown;
  return "<p>" + T("После установки", "After installation") + " · " +
    effective + " · " + (mode ?? unknown) + "</p><p>" +
    T("Отметка Android «остановлено»", "Android stopped flag") + " · " + stopped + "</p>";
}
function archivePeers(data) {
  const others = data.otherProfiles;
  if (!data.installContextAvailable || !Number.isSafeInteger(data.targetUser) ||
      data.targetUser < 0 || !others || typeof others !== "object" || Array.isArray(others))
    return null;
  const rows = [];
  for (const [id, state] of Object.entries(others)) {
    if (!/^(0|[1-9]\d*)$/.test(id) || Number(id) > 2147483647 ||
        Number(id) === data.targetUser || !["Enabled", "Disabled", "Uninstalled"].includes(state))
      return null;
    rows.push("#" + id + " " + stateName(state));
  }
  return rows.length
    ? T("Пакет в других профилях", "Package in other profiles") + " · " + rows.join(", ")
    : T("Других профилей нет", "No other profiles");
}
function analysisPanel(data, raw) {
  const detail = "<details><summary>JSON</summary>" + raw + "</details>";
  if (data?.mode === "activity") {
    const labels={waiting:T("Ожидание","Waiting"),running:T("Выполняется","Running"),
      task:T("Задача","Task"),completed:T("Готово","Completed"),failed:T("Ошибка","Failed"),
      cancelled:T("Отменено","Cancelled")};
    return "<h3>"+T("Журнал MCP текущего окна","MCP activity in this window")+"</h3>"+
      (data.items.length ? "<ol>"+data.items.map(r=>"<li>"+esc(r.time)+" · "+esc(r.name)+" · "+
        esc(labels[r.state] || r.state)+(Number.isFinite(r.durationMs)?" · "+r.durationMs+T(" мс"," ms"):"")+"</li>").join("")+"</ol>" :
        "<p>"+T("Нет запросов","No requests")+"</p>")+detail;
  }
  if (data?.installed && data.noticeFile)
    return (
      "<h3>" + esc(data.engine) + "</h3><p>" +
      T("Лицензии и уведомления", "Licenses and notices") +
      "</p><pre>" + esc(data.noticeFile) + "\nSHA-256 " +
      esc(data.noticeSha256) + "</pre>" + detail
    );
  if (data?.mode === "compare_packages") return comparisonPanel(data) + detail;
  if (data?.mode === "compare_devices") return deviceComparisonPanel(data) + detail;
  if (
    [
      "performance_history",
      "performance_series",
      "performance_comparison",
    ].includes(data?.mode)
  )
    return performancePanel(data) + detail;
  if (data?.mode === "privacy_report")
    return privacyPanel(data) + privacyControls(data) + detail;
  if (data?.mode === "privacy_group_error") {
    return '<section role="alert"><h3>' + T("Группа прервана","Group interrupted") +
      "</h3><p>" + esc(data.failed) + " · " + esc(data.reason) + "</p><p>" +
      (data.uncertain ? T("Результат последней команды неизвестен. Сначала проверьте состояние.", "Last command outcome unknown. Check state before retrying.") : "") +
      "</p><p>" + T("Выполнено", "Completed") + " · " + esc(data.completed.join(", ") || "—") +
      "</p><p>" + T("Возвращено", "Restored") + " · " + esc(data.restored.join(", ") || "—") +
      "</p><p>" + T("Не удалось вернуть", "Unresolved") + " · " +
      esc(data.unresolved.map(x=>x.package+" ("+x.reason+")").join(", ") || "—") + "</p></section>" + detail;
  }
  if (data?.mode === "privacy_group") {
    return '<h3 tabindex="-1" id="privacyGroupHeading">' +
      (data.verified ? T("Группа проверена","Group verified") : T("План группы","Group preview")) +
      " · #" + esc(data.profile) + "</h3><ol>" +
      data.plans.map(p=>"<li>"+esc(p.package)+" · "+esc(p.from)+" → "+esc(p.to)+"</li>").join("") +
      "</ol><p>SHA-256 · <code>"+esc(data.digest)+"</code></p>" +
      (!data.verified ? btn("x:privacy_profile:"+(data.rollback?"rollback":"apply")+":group",
        data.rollback?T("Вернуть доступ группе","Restore group access"):T("Ограничить группу","Restrict group"),"warn","",busy || stale)
        : !data.rollback ? btn("x:privacy_profile:preview_rollback:group",T("Возврат группы","Preview group rollback"),"outline","",busy || stale) : "") + detail;
  }
  if (data?.mode === "privacy_profile") {
    return (
      "<h3>" +
      (data.verified
        ? T("Изменение проверено", "Change verified")
        : T("План изменения", "Change preview")) +
      "</h3><p>" +
      esc(data.package) +
      " · #" +
      data.profile +
      " · " +
      T("Серийный номер профиля", "Profile serial") +
      " " + esc(data.identity?.profileGeneration ?? "—") +
      "</p><p>" +
      esc(data.setting) +
      " · " +
      esc(data.from) +
      " → " +
      esc(data.to) +
      "</p>" +
      (data.command ? "<p>" + T("Режим доступа", "Access policy") + " · " + esc(data.policy) +
        "</p><code>" + esc(data.command) + "</code><p>SHA-256 · <code>" + esc(data.digest) + "</code></p>" : "") +
      (!data.verified
        ? btn(
            "x:privacy_profile:" +
              (data.rollback ? "rollback" : "apply") +
              ":" +
              data.preset,
            data.rollback
              ? T("Вернуть доступ", "Restore access")
              : T("Ограничить доступ", "Restrict access"),
            "warn",
            "",
            busy || stale,
          )
        : !data.rollback
          ? btn(
              "x:privacy_profile:preview_rollback:" + data.preset,
              T("План возврата", "Preview rollback"),
              "outline",
              "",
              busy || stale,
            )
          : "") +
      btn(
        "x:privacy_report:refresh",
        T("Обновить отчёт", "Refresh report"),
        "outline",
        "",
        busy || stale,
      ) +
      detail
    );
  }
  if (data?.mode === "restore_sources") {
    const group = (title, kind, ids) =>
      "<h4>" +
      title +
      " · " +
      ids.length +
      "</h4><div class='reportList'>" +
      ids
        .map((id, i) =>
          btn(
            "x:restore_selected:" + kind + ":" + i,
            id,
            "outline",
            "",
            busy || stale,
          ),
        )
        .join("") +
      "</div>";
    return (
      "<p>" +
      T(
        "Выберите источник для просмотра плана по выделенным пакетам.",
        "Select a source to preview the current package selection.",
      ) +
      "</p>" +
      group(T("Снимки", "Snapshots"), "snapshot", data.snapshots) +
      group(T("Партии", "Batches"), "batch", data.batches) +
      detail
    );
  }
  if (data?.mode === "rollback" || data?.mode === "restore_selected") {
    const batch = data.mode === "rollback";
    const ready =
      data.action === "preview" && !data.blocked && data.applicable?.length;
    return (
      "<h3>" +
      (batch
        ? T("Откат партии", "Batch rollback") + " · " + esc(data.batch)
        : T("Выборочный откат", "Selective restore") + " · #" + esc(data.profile)) +
      "</h3>" +
      "<pre>" +
      esc([...(data.notes || []), ...(data.summary || [])].join("\n")) +
      "</pre>" +
      (data.blocked
        ? "<p class='warn'>" +
          T(
            "Есть заблокированные цели. Изменения не начаты.",
            "Blocked targets. No changes started.",
          ) +
          "</p>"
        : "") +
      (data.counts
        ? "<p>" +
          T("Подтверждено", "Verified") +
          " · " +
          data.counts.verified +
          " / " +
          (batch ? data.summary.length : data.goals.length) +
          "</p>"
        : "") +
      (ready && !batch
        ? btn(
            "x:restore_selected:apply",
            T("Восстановить по плану", "Restore as previewed"),
            "warn",
            "",
            busy || stale,
          )
        : "") +
      detail
    );
  }
  if (data?.mode === "inspect_archive") {
    const moduleInfo = (m) => {
      const { sdk, features, countries, deviceGroups } = m.conditions;
      const delivery = {
        "install-time": T("При установке", "Install time"),
        "on-demand": T("По запросу", "On demand"),
        "fast-follow": T("Сразу после установки", "Fast follow"),
        unknown: T("Не указано", "Unspecified"),
      }[m.delivery];
      const list = (items) => items.map((x) => x ?? "?").join(", ") || "—";
      const lines = [
        delivery,
        m.instant && T("Мгновенный запуск", "Instant"),
        m.dependencies.length && T("Зависимости", "Dependencies") + " · " + list(m.dependencies),
        m.conditional && T("Условия из индекса не проверялись на устройстве", "Index conditions were not evaluated on a device"),
        sdk && "SDK min · " + list(sdk.minimum),
        sdk?.alternatives.length && T("Альтернативы SDK", "SDK alternatives") + " · " + list(sdk.alternatives),
        ...features.map((f) => f.name + " ≥ " + f.version),
        countries && (countries.exclude ? T("Исключены страны", "Excluded countries") : T("Страны", "Countries")) + " · " + list(countries.codes),
        deviceGroups && T("Группы устройств", "Device groups") + " · " + list(deviceGroups.values),
      ];
      return "<p><b>" + esc(m.name) + "</b> · " + lines.filter(Boolean).map((s) => esc(s)).join("<br>") + "</p>";
    };
    return (
      '<div id="archiveCheck"><h3>' +
      esc(data.package) +
      " · " +
      esc(data.verification.versionCode) +
      "</h3><p>" +
      esc(data.format) +
      " · " +
      data.files.length +
      " APK · " +
      T("Подписи проверены", "Signatures verified") +
      "</p><p>" +
      T(
        "Совместимость с устройством и доверие к издателю не проверялись. Пропущено вложений",
        "Device compatibility and publisher trust were not checked. Skipped entries",
      ) +
      " · " +
      data.skipped +
      "</p>" +
      (data.selection
        ? "<p><b>" + T("Предварительный подбор", "Delivery preview") + " · " +
          esc(data.selection.serial || "") + "</b><br>" +
          (data.selection.scenario
            ? "<b>" + T("Моделирование", "Simulation") + "</b> · " +
              T("Страна", "Country") + " " + esc(data.selection.scenario.country || "—") +
              " · " + T("Группы", "Groups") + " " +
              esc(data.selection.scenario.deviceGroups?.join(", ") || (data.selection.scenario.deviceGroups ? "[]" : "—")) +
              "<br>"
            : "") +
          (data.selection.status === "preview"
            ? "API " + esc(data.selection.sdk) + " · " +
              esc(data.selection.languages.join(", ")) + "<br>" +
              (data.selection.deviceAbis?.length ? "ABI · " + esc(data.selection.deviceAbis.join(" → ")) + "<br>" : "") +
              (data.selection.textureFormats ? T("Текстуры", "Textures") + " · " +
                esc(data.selection.textureFormats.join(" → ").toUpperCase() || "—") + "<br>" : "") +
              (data.selection.densityDpi ? T("Текущая плотность", "Effective density") + " · " + esc(data.selection.densityDpi) + " dpi<br>" : "") +
              data.selection.paths.map((path) => esc(path)).join("<br>") +
              "<br>"
            : T("Подбор недоступен", "Selection unavailable") + " · " + archiveSelectionReason(data.selection.reason)) +
          (data.selection.physicalDisplay
            ? "<br><b>" + T("При физической плотности", "At physical density") + " · " +
              esc(data.selection.physicalDisplay.densityDpi) + " dpi</b><br>" +
              (data.selection.physicalDisplay.paths?.map((path) => esc(path)).join("<br>") ||
               archiveSelectionReason(data.selection.physicalDisplay.reason))
            : "") +
          "<br>" + T("По условиям неподписанного индекса. Установка не выполнялась.",
                      "Based on unsigned index conditions. No installation performed.") +
          "</p>" : "") +
      (data.format === "APKM" ? "<p>" +
        (data.apkm
          ? T("Пакет и код версии в info.json сверены с APK", "Package and version code in info.json match the APK") +
            " · APKM " + esc(data.apkm.version)
          : T("Файл info.json отсутствует", "No info.json found")) +
        "</p><p>" + T("Подпись контейнера APKM не проверялась.",
                       "The APKM container signature was not checked.") + "</p>" : "") +
      ([data.apkm, data.xapk].filter(Boolean).map(index =>
        "<p>" + (index.minSdk == null ? "" : "min SDK " + esc(index.minSdk) + " · ") +
        (index.targetSdk == null ? "" : "target SDK " + esc(index.targetSdk) + " · ") +
        (index.indexSha256 ? T("SHA-256 индекса", "Index SHA-256") +
          " · <code>" + esc(index.indexSha256) + "</code>" : "") + "</p>"
      ).join("")) +
      (data.xapk
        ? "<p>" +
          T("Манифест XAPK сверен с APK", "XAPK manifest cross-checked against APKs") +
          " · OBB " + esc(data.xapk.expansions.length) +
          "</p>" +
          (data.xapk.expansions.length
            ? "<p>" + T(
                "Хеши OBB рассчитаны локально. Подпись APK не подтверждает подлинность OBB.",
                "OBB hashes were calculated locally. APK signatures do not authenticate OBB files.",
              ) + "</p>"
            : "") +
          data.xapk.expansions.map((item) =>
            "<p><b>" + esc(item.name) + "</b> · " + esc(item.bytes) + " B<br>" +
            esc(item.target) + "<br>SHA-256 · <code>" + esc(item.sha256) + "</code></p>"
          ).join("")
        : "") +
      (data.variants?.length ? "" : splitRulesPanel(data.verification)) +
      (data.variants || []).map((v) =>
        "<p>" + T("Вариант", "Variant") + " " + esc(v.number) + " · " +
        (v.standalone ? T("Самостоятельный APK", "Standalone APK") : esc(v.count) + " APK") +
        " · " + esc(v.verification.abis?.join(", ") || "—") + "</p>" +
        splitRulesPanel(v.verification) +
        (v.modules?.length ? "<details><summary>" +
          T("Модули из неподписанного индекса", "Modules from unsigned index") +
          "</summary>" + v.modules.map(moduleInfo).join("") + "</details>" : "")
      ).join("") +
      data.files
        .map(
          (file) =>
            "<p><b>" +
            (file.variant == null ? "" : T("Вариант", "Variant") + " " + esc(file.variant) + " · ") +
            (file.module ? esc(file.module) + " / " : "") +
            esc(file.split || "base") +
            "</b> · " +
            esc(file.name) +
            "<br><code>" +
            esc(file.sha256) +
            "</code></p>",
        )
        .join("") +
      "</div>" +
      detail
    );
  }
  if (data?.mode === "archive_transfer") {
    return (
      "<h3>" +
      (data.action === "export"
        ? T("Создан зашифрованный архив", "Encrypted backup created")
        : data.replayed
          ? T("Копия уже импортирована и проверена", "Existing import verified")
          : T("Копия добавлена в хранилище", "Backup imported")) +
      "</h3><p>" +
      esc(data.package) +
      " · ID " +
      esc(data.archiveId) +
      " · " +
      data.files.length +
      " APK</p>" +
      splitRulesPanel(data.verification) +
      (data.path
        ? "<p><code>" +
          esc(data.path) +
          "</code></p><p>" +
          T("ID переноса", "Transfer ID") +
          " · <code>" +
          esc(data.transferId) +
          "</code></p>"
        : "<p>" +
          T("Состояние Android не менялось.", "Android state was unchanged.") +
          "</p>") +
      detail
    );
  }
  if (
    data?.archiveId &&
    data.approvalDigest &&
    Array.isArray(data.splitNames)
  ) {
    const installed = data.verifiedInstalledFiles !== undefined;
    const peers = archivePeers(data);
    const checks = [
      [T("Пакет", "Package"), data.packageMatches],
      [T("Сборка Android", "Android build"), data.sameBuild],
      [T("Профили устройства проверены", "Current profiles verified"), peers !== null],
      [T("Исходный профиль архива совпадает", "Archive profile matches"),
        data.profileIdentity === "matched" ? true : data.profileIdentity === "replaced" ? false : null],
      ["SDK", data.sdkSupported],
      ["ABI", data.abiSupported],
      ...(installed
        ? [
            [
              T("Пути APK сверены повторно", "APK paths rechecked"),
              data.pathsRechecked,
            ],
            [
              T("SHA-256 установленных частей", "Installed part SHA-256"),
              data.verifiedInstalledFiles === data.verifiedFiles &&
                data.verifiedFiles > 0,
            ],
          ]
        : []),
    ];
    const passed = checks.every(([, value]) => value === true);
    return (
      "<h3>" +
      (passed
        ? installed
          ? T("Установка проверена", "Installation verified")
          : T("Архив совместим", "Compatible archive")
        : T("Требуется проверка", "Review required")) +
      " · " +
      esc(data.package) +
      "</h3><p>ID " +
      esc(data.archiveId) +
      " · " +
      T("Код версии", "Version code") +
      " " +
      esc(data.versionCode) +
      (data.versionCodeMajor
        ? " · versionCodeMajor " + esc(data.versionCodeMajor)
        : "") +
      " · " +
      esc(data.verifiedFiles) +
      " APK</p>" +
      splitRulesPanel(data) +
      (installed ? installedPackageSummary(data) : "") +
      (peers === null
        ? '<p class="warn">' + T("Не удалось проверить все профили. Установка заблокирована.",
          "Cannot verify all profiles. Installation blocked.") + "</p>"
        : "<p>#" + esc(data.targetUser) + " · " + esc(peers) + "</p>") +
      (data.profileIdentity === "legacy"
        ? '<p class="warn">' + T("В архиве нет серийного номера профиля.", "Archive has no profile serial.") + "</p>"
        : "<p>" + T("Серийный номер профиля", "Profile serial") + " · " +
          esc(data.sourceGeneration ?? "—") + " → " + esc(data.targetGeneration ?? "—") + "</p>") +
      checks
        .map(
          ([key, value]) =>
            "<p" +
            (value === true ? "" : ' class="warn"') +
            ">" +
            key +
            " · " +
            (value === true
              ? T("Да", "Yes")
              : value === false
                ? T("Нет", "No")
                : T("Неизвестно", "Unknown")) +
            "</p>",
        )
        .join("") +
      "<details><summary>" +
      T("Части и сертификаты", "Parts and certificates") +
      "</summary><pre>" +
      esc(["base", ...data.splitNames, ...data.signers].join("\n")) +
      "</pre></details>" +
      detail
    );
  }
  if (data?.mode === "archive_versions") {
    const restore = user?.rows?.[data.package] === "Uninstalled";
    return (
      "<h3>" +
      T("Версии APK", "APK versions") +
      " · " +
      esc(data.package) +
      " · #" +
      esc(String(data.profile)) +
      "</h3>" +
      "<p>" +
      T(
        "Список проверяет структуру и размеры. Для проверки хешей и подписей выберите версию.",
        "This list checks structure and sizes. Select a version to verify hashes and signatures.",
      ) +
      "</p>" +
      (data.versions.length
        ? ""
        : "<p>" + T("Нет копий", "No backups") + "</p>") +
      data.versions
        .map((v) => {
          const date = new Date(Number(v.archiveId));
          const title =
            "<h4>ID " +
            esc(v.archiveId) +
            " · " +
            (isNaN(date.getTime()) ? "—" : esc(date.toLocaleString())) +
            "</h4>";
          if (v.status === "invalid")
            return title + "<p class='warn'>" + esc(v.error) + "</p>";
          return (
            title +
            "<p>" +
            T("Код версии", "Version code") +
            " · " +
            esc(v.versionCode || "—") +
            " · " +
            v.files +
            " APK · " +
            v.bytes +
            " B · " +
            T("Повторно использовано", "Reused") +
            " " +
            v.reusedBytes +
            " B</p>" +
            "<p>" +
            (v.legacy ? T("Старый формат", "Legacy") + " · " : "") +
            esc(v.fingerprint || "—") +
            "</p>" +
            (v.sameBuild
              ? ""
              : "<p class='warn'>" +
                T(
                  "Совпадение сборки не подтверждено",
                  "Build match not confirmed",
                ) +
                "</p>") +
            btn(
              "x:verify_apk:" + v.archiveId,
              T("Проверить", "Verify"),
              "outline",
              "",
              busy || stale,
            ) +
            btn(
              "x:archive_transfer:export:" + v.archiveId,
              T("Зашифровать", "Encrypt"),
              "outline",
              "",
              busy,
            ) +
            (restore && v.sameBuild
              ? btn(
                  "x:install_apk:" + v.archiveId,
                  T("Восстановить версию", "Restore version"),
                  "warn",
                  "",
                  busy || stale,
                )
              : "")
          );
        })
        .join("") +
      detail
    );
  }
  if (data?.mode === "reactivation_history")
    return reactivationPanel(data) + detail;
  if (["ota_report", "changes"].includes(data?.mode))
    return otaPanel(data) + detail;
  if (data?.mode === "apk_resources" || data?.mode === "apk_certificates") {
    const label = (i) =>
      "APK " + i + " · " + esc(data.parts[i].split || "base");
    let html =
      "<h3>" +
      esc(data.package) +
      "</h3>" +
      (data.complete
        ? ""
        : "<p>" + T("Неполные данные", "Partial results") + "</p>");
    if (data.mode === "apk_certificates") {
      const cert = (c) =>
        "<p>" +
        esc(c.subject) +
        "<br>" +
        esc(c.keyAlgorithm) +
        " · " +
        esc(c.certificateAlgorithm) +
        "<br>" +
        esc(c.notBefore) +
        " — " +
        esc(c.notAfter) +
        "<br>SHA-256 · <code>" +
        esc(c.sha256) +
        "</code></p>";
      html +=
        "<h4>" +
        (!data.allVerified
          ? T(
              "Не все подписи подтверждены",
              "Some signatures could not be verified",
            )
          : data.sameSigners
            ? T(
                "Подписи проверены, подписанты совпадают",
                "Signatures verified, signer sets match",
              )
            : T("Подписанты различаются", "Signer sets differ")) +
        "</h4><p>" +
        T(
          "Проверка подписи не подтверждает личность издателя. Отдельная подпись v4 не проверялась.",
          "Signature verification does not establish publisher identity. Detached v4 was not checked.",
        ) +
        "</p>";
      return (
        html +
        data.parts
          .map(
            (part, i) =>
              "<details " +
              (i === 0 || !part.verified ? "open" : "") +
              "><summary>" +
              label(i) +
              " · " +
              (part.verified
                ? T("Проверено", "Verified")
                : T("Нет подтверждения", "Unverified")) +
              "</summary>" +
              "<p>" +
              esc(
                part.failure ||
                  Object.keys(part.schemes || {})
                    .filter((k) => part.schemes[k])
                    .join(", "),
              ) +
              "</p>" +
              (part.signers || []).map(cert).join("") +
              (part.lineage?.length
                ? "<h4>" +
                  T("История ключей", "Signing lineage") +
                  "</h4>" +
                  part.lineage.map(cert).join("")
                : "") +
              (part.sourceStamp
                ? "<h4>" +
                  T("Метка источника", "Source stamp") +
                  "</h4>" +
                  cert(part.sourceStamp)
                : "") +
              "<p>" +
              esc(
                [...(part.errors || []), ...(part.warnings || [])].join(", "),
              ) +
              "</p></details>",
          )
          .join("") +
        detail
      );
    }
    const b = (key, title) =>
      btn("x:apk_resources:" + key, title, "outline", "", busy);
    const nav =
      (data.offset ? b("back", T("Предыдущая страница", "Previous page")) : "") +
      (data.next ? b("next", T("Следующая страница", "Next page")) : "");
    html +=
      '<input id="zresource" aria-label="' +
      T("Поиск ресурсов", "Search resources") +
      '" value="' +
      esc(data.query) +
      '">' +
      select(
        "zresourceType",
        [
          ["", T("Все типы", "All types")],
          ...Object.entries(data.kinds).map(([k, n]) => [k, k + " · " + n]),
        ],
        data.kind,
        T("Тип ресурса", "Resource type"),
      ) +
      b("search", T("Найти", "Search")) +
      " " +
      data.matches +
      " " +
      nav;
    return (
      html +
      "<details><summary>" +
      T("Части APK", "APK parts") +
      "</summary>" +
      data.parts
        .map(
          (v, i) =>
            "<p>" +
            label(i) +
            " · " +
            esc(v.failure || v.entries || 0) +
            "</p>",
        )
        .join("") +
      "</details>" +
      "<div class='reportList'>" +
      data.rows
        .map(
          (r) =>
            "<p>" +
            label(r.part) +
            " · " +
            esc(r.id) +
            " · " +
            esc(r.config || "default") +
            "<br><b>" +
            esc(r.type + "/" + r.name) +
            "</b><br>" +
            esc(r.value) +
            (r.truncated ? "…" : "") +
            "</p>",
        )
        .join("") +
      "</div>" +
      nav +
      detail
    );
  }
  if (typeof methodTools !== "undefined" && methodTools.includes(data?.mode)) {
    const b = (key, label) => btn("x:" + key, label, "outline", "", busy);
    const part = (i) =>
      "DEX " +
      i +
      " · " +
      esc(data.parts[i].name) +
      " · APK " +
      data.parts[i].part;
    let html =
      "<h3>" +
      esc(data.package) +
      "</h3>" +
      b("dex_classes:all", T("Все классы", "All classes")) +
      b("dex_methods:all", T("Все методы", "All methods"));
    if (data.cacheHit) html += " · " + T("Из кэша", "Cached");
    if (data.descriptor)
      html +=
        "<p>" +
        (data.mode === "dex_methods" ? "" : part(data.dex)) +
        "<br>" +
        esc(data.descriptor) +
        "</p>";
    if (data.mode === "dex_compare") {
      const alt = data.alternatives;
      const body = data.reconstruction;
      if (body?.source) html += "<h4>"+T("Восстановленное тело","Recovered body")+" · "+esc(body.engine)+"</h4><p>"+
        (body.format==="javaWithDex"?T("Вставка DEX сохраняет выделение без вызова конструктора. Это не компилируемый Java.",
          "Inline DEX preserves allocation without a constructor call. This is not compilable Java. "):"")+
        T(" Эквивалентность не доказана."," Equivalence unverified.")+"</p>"+reportText("DEX",body.source);
      if (data.effects?.complete) {
        const pc = n=>"@"+n.toString(16);
        const marks = alt?.[body?.engine]?.landmarks;
        if (marks) {
          const events = data.effects.events;
          const rows = [
            [T("Условия и switch","Conditions and switches"),"branches",events.filter(e=>e.next!=null && e.kind==="branch").length],
            [T("Обработчики","Handlers"),"catches",data.effects.handlers.length],
            [T("Вызовы","Calls"),"calls",events.filter(e=>e.kind==="call").length],
            [T("Записи полей и массивов","Field and array stores"),"explicitStores",events.filter(e=>e.kind==="write").length],
            ["throw","throws",events.filter(e=>e.op==="throw").length],
            ["monitor-enter","locks",events.filter(e=>e.op==="monitor-enter").length]
          ];
          html += "<p>"+T("DEX / дерево Java. Счётчики относятся к разным представлениям. Проверяйте расхождения по адресам.",
            "DEX / Java syntax tree. Counts refer to different representations. Inspect differences at DEX offsets.")+"</p><ul>"+
            rows.map(([label,key,n])=>"<li>"+label+" · "+n+" / "+esc(String(marks[key]||0))+"</li>").join("")+"</ul>";
        }
        if (data.effects.events.some(e=>e.expression)) {
          const bindings = (data.parameterBindings || []).map(p=>"v"+p.register+" = "+p.name+" · "+p.type);
          const listing = data.effects.events.map(e=>{
            const branch = e.cases ? Object.entries(e.cases).map(([k,v])=>k+" → "+pc(v)).join(", ") :
              e.kind==="branch" && e.target!=null ? "→ "+pc(e.target) : "";
            const sources=(e.inputs || []).map(({register,writePc,origin:o})=>{
              const path=writePc===o.pc ? "" : pc(writePc)+" ← ";
              const source=o.producerPc!=null ? " ← "+pc(o.producerPc) :
                o.bits!=null ? " 0x"+o.bits : "";
              return "v"+register+" ← "+path+pc(o.pc)+" "+o.op+source;
            });
            return [pc(e.pc),e.expression || e.op,branch,
              e.next!=null && e.kind==="branch" ? (e.cases?"default ":"else ")+pc(e.next) : "",
              e.resultPc!=null ? "["+pc(e.resultPc)+" "+e.resultOp+"]" : ""].filter(Boolean).join(" ")+
              (sources.length ? "\n    "+sources.join(" · ") : "");
          }).join("\n");
          html += "<details><summary>"+T("Псевдокод по регистрам DEX","DEX register pseudocode")+
            "</summary><p>"+T("Только события. v — физические регистры, включая слова широких аргументов. Для ссылок 0 означает null.",
            "Events only. v denotes physical registers including wide argument words. For references 0 means null.")+
            "</p><p>"+T("Стрелки влево ведут к записи и источнику внутри блока. Константы показаны как биты.",
              "Left arrows trace writes and sources within a block. Constants are shown as bits.")+
            (data.effects.inputTraceLimited ? T(" Достигнут лимит трассировки."," Trace limit reached.") : "")+
            "</p>"+reportText("DEX",[...bindings,listing].join("\n"))+"</details>";
        }
        const text = data.effects.handlers.map(h=>pc(h.start)+" … "+pc(h.end)+" (exclusive) "+h.type+" → "+pc(h.target))
          .concat(data.effects.events.map(e=>[pc(e.pc),e.op,e.reference,e.target!=null?"→ "+pc(e.target):"",
            e.next!=null?" / "+pc(e.next):"",e.cases?JSON.stringify(e.cases):""].filter(Boolean).join(" "))).join("\n");
        html += "<details><summary>"+T("Переходы, исключения и эффекты","Branches, handlers and effects")+
          " · "+data.effects.events.length+"</summary>"+reportText("DEX PC",text)+"</details>";
      } else if(data.effects) html+="<p>"+T("Превышен лимит анализа DEX","DEX analysis limit reached")+"</p>";
      if (data.review) {
        const k = data.review.preferred;
        const source = k === "jadx" ? data.java : k === "smali" ? data.smali : alt?.[k]?.source;
        const flow = data.controlFlow;
        const labels = {
          noBody:T("Нет тела метода","No method body"),
          partialAllocationScan:T("Частичный анализ выделения памяти","Partial allocation scan"),
          continuation:T("В сигнатуре есть Kotlin Continuation","Kotlin Continuation in signature"),
          checkJadx:T("Сверьте вывод JADX с DEX","Cross-check JADX against DEX"),
          conversionFailed:T("Не удалось сопоставить метод","Method conversion or mapping failed"),
          handlerMismatch:T("Различается последовательность обработчиков","Handler sequences differ")
        };
        html += "<p>" + T("Начните с ", "Start with ") + esc(k || T("просмотра исходного DEX","the original DEX")) +
          T(". Эквивалентность не проверена.",". Equivalence unverified.") + "</p>" +
          (flow ? "<p>" + [
            [T("Условия","Conditions"),flow.conditionals],[T("Переходы","Jumps"),flow.jumps],
            ["switch",flow.switches],[T("Вызовы","Calls"),flow.calls],["throw",flow.throws],
            ["monitor-enter",flow.monitors],["catch-all",flow.catchAll]
          ].map(([label,n])=>label+" "+esc(String(n))).join(" · ")+"</p>" : "") +
          data.review.flags.map(f=>"<p>"+esc(labels[f] || f)+"</p>").join("") +
          (source ? "<details><summary>"+esc(k)+"</summary>"+reportText(k,source)+"</details>" : "");
      }
      const second = alt
        ? alt.failure || alt.conversionFailure
          ? "<p class='warn'>" +
            esc(alt.failure || alt.conversionFailure) +
            "</p>"
          : "<p>" +
            T(
              "Отдельный метод после преобразования dex2jar. Проверка синтаксиса не подтверждает правильность кода.",
              "Isolated method after dex2jar conversion. Parsing does not establish correctness.",
            ) +
            "</p>" +
            handlerReport(alt) +
            (Object.keys(alt.aliases || {}).length
              ? "<details><summary>" +
                T("Имена для отображения", "Display aliases") +
                "</summary>" +
                Object.entries(alt.aliases)
                  .map(([k, v]) => "<p>" + esc(k) + " → " + esc(v) + "</p>")
                  .join("") +
                "</details>"
              : "") +
            ["cfr", "vineflower"]
              .map(
                (key) =>
                  "<h4>" +
                  (key === "cfr" ? "CFR" : "Vineflower") +
                  " " +
                  esc(alt.versions[key]) +
                  " · " +
                  esc(alt[key].status) +
                  '</h4><pre tabindex="0" role="region" aria-label="' +
                  (key === "cfr" ? "CFR" : "Vineflower") + '">' +
                  esc(alt[key].source || alt[key].failure) +
                  "</pre>" +
                  (key === "vineflower"
                    ? vineflowerRetryPanel(alt.vineflowerRetry)
                    : originalCatchPanel(alt[key])),
              )
              .join("")
        : "";
      return (
        html +
        b("dex_references:selected", T("Вызовы", "References")) +
        b(
          "dex_compare:engines",
          T("Сравнить с CFR и Vineflower", "Compare with CFR and Vineflower"),
        ) +
        ["auto", "restructure", "simple", "fallback"]
          .filter((v) => v !== data.variant)
          .map((v) => b("dex_compare:variant:" + v, v))
          .join("") +
        "<p>" +
        T("Инструкции", "Instructions") +
        " " +
        data.instructions +
        " · " +
        T("Единицы кода", "Code units") +
        " " +
        data.codeUnits +
        (data.body
          ? " · " + T("Регистры", "Registers") + " " + data.registers
          : " · " + T("Без тела", "No code")) +
        "</p>" +
        (body?.source ? "<details><summary>"+T("Исходный вывод JADX","Raw JADX output")+"</summary>" : "") +
        "<h4>JADX · " +
        esc(data.variant) +
        " · " +
        (data.jadxErrors != null
          ? T("Ошибки", "Errors") + " " + data.jadxErrors + " · "
          : "") +
        esc(data.quality) +
        '</h4><pre tabindex="0" role="region" aria-label="JADX">' +
        esc(data.java || T("Нет точного соответствия", "No exact match")) +
        (data.jadxRetry ? '</pre><h4>JADX FALLBACK · ' +
          esc(data.jadxRetry.quality) + ' · ' +
          T("Псевдокод для сверки со Smali", "Pseudocode for comparison with Smali") +
          (data.jadxRetry.javaTruncated ? T(" · сокращено", " · truncated") : "") +
          '</h4><pre tabindex="0" role="region" aria-label="JADX FALLBACK">' +
          esc(data.jadxRetry.java || data.jadxRetry.failure || "—") : "") +
        "</pre>" + (body?.source ? "</details>" : "") +
        second +
        (data.allocationThrows || []).map((s) =>
          "<p><b>" + T("Выделение без вызова конструктора", "Allocation without a constructor call") +
          "</b></p><pre>" + esc(
            "0x" + s.allocationPc.toString(16) + "  new-instance v" + s.allocationRegister + ", " + s.type +
            "\n0x" + s.throwPc.toString(16) + "  throw v" + s.throwRegister +
            (s.throwValue === "null" ? "  // throw null" : "  // " + T("значение неизвестно", "unknown value"))
          ) + "</pre>"
        ).join("") +
        (data.allocationScanLimited ? "<p>" + T("Проверка выделений ограничена.", "Allocation scan limited.") + "</p>" : "") +
        '<h4>Baksmali</h4><pre tabindex="0" role="region" aria-label="Baksmali">' +
        esc(data.smali) +
        "</pre>" +
        (data.javaTruncated || data.smaliTruncated
          ? T("Вывод сокращён", "Output truncated")
          : "") +
        detail
      );
    }
    if (data.mode === "dex_references")
      html += b("dex_compare:selected", T("Сравнить", "Compare"));
    html +=
      "<p>" +
      T("Классы", "Classes") +
      " " +
      data.classes +
      " · " +
      T("Методы", "Methods") +
      " " +
      data.methods +
      " · " +
      T("С телом", "With code") +
      " " +
      data.bodies +
      "</p>" +
      '<input id="zmethod" aria-label="' +
      T("Поиск по DEX", "Search DEX") +
      '" value="' +
      esc(data.query) +
      '">' +
      b(data.mode + ":search", T("Поиск", "Search")) +
      " " +
      data.matches;
    const nav =
      (data.offset ? b(data.mode + ":back", T("Предыдущая страница", "Previous page")) : "") +
      (data.next ? b(data.mode + ":next", T("Следующая страница", "Next page")) : "");
    return (
      html +
      nav +
      "<div class='reportList'>" +
      data.rows
        .map(
          (r, i) =>
            "<p>" +
            part(r.dex) +
            "<br>" +
            esc(r.owner || r.descriptor || r.caller) +
            (r.owner
              ? " · " +
                r.methods +
                b("dex_methods:class:" + i, T("Методы", "Methods"))
              : (r.target
                  ? "<br>+" +
                    r.pc +
                    " " +
                    esc(r.opcode) +
                    " → " +
                    esc(r.target) +
                    b(
                      "dex_methods:target:" + i,
                      T("Найти определения", "Find definitions"),
                    )
                  : "") +
                b(
                  "dex_compare:method:" + i,
                  r.target
                    ? T("Открыть вызывающий метод", "Open caller")
                    : T("Сравнить", "Compare"),
                ) +
                b("dex_references:method:" + i, T("Вызовы", "References"))) +
            "</p>",
        )
        .join("") +
      "</div>" +
      nav +
      detail
    );
  }
  if (data?.mode === "service_impact") {
    const labels = {inactive:T("Потребитель исключён","Consumer excluded"), unavailable:T("Поставщик не найден","Unavailable"),
      optionalLoss:T("Недоступна необязательная служба","Optional service lost"),lost:T("Нет оставшихся поставщиков","No provider left"),
      alternative:T("Есть альтернатива","Alternative available"), unchanged:T("Без изменений","Unchanged")};
    return "<h3>"+T("Прогноз служб","Service preview")+" · #"+esc(String(data.profile))+"</h3><p>"+
      T("Видимость для ADB. Права и привязка потребителя не проверены. Изменений нет.",
        "ADB visibility only. Client permissions and binding unverified. No changes made.")+"</p>"+
      data.rows.map(r=>"<h4>"+esc(r.consumer)+" · "+esc(r.action)+"</h4><p>"+labels[r.status]+" · "+
        esc(r.before.join(", ")||"—")+" → "+esc(r.after.join(", ")||"—")+
        (r.cycleBefore?" · "+(r.cycleAfter?T("Цикл","Cycle"):T("Цикл разорван","Cycle broken")):"")+"</p>").join("")+detail;
  }
  if (data?.mode === "profile_dependencies") {
    const list = (name, rows, render) =>
      "<details><summary>" +
      name +
      " · " +
      rows.length +
      "</summary><div class='reportList'>" +
      rows
        .slice(0, 250)
        .map((x) => "<p>" + esc(render(x)) + "</p>")
        .join("") +
      "</div>" +
      (rows.length > 250
        ? T(
            "Показаны первые 250. Остальные в JSON.",
            "First 250 shown. See JSON for all results.",
          )
        : "") +
      "</details>";
    const edge = (x) =>
      [x.from + " → " + x.to, x.kind, x.split, x.evidence]
        .filter(Boolean)
        .join(" · ");
    return (
      "<h3>" +
      T("Связи APK", "APK links") +
      " · #" +
      esc(data.profile) +
      "</h3>" +
      "<p>" +
      T("Манифесты прочитаны", "Manifests read") +
      " · " +
      data.inspected +
      " / " +
      data.nodes.length +
      " · DEX · " +
      data.nodes.reduce((n, x) => n + (x.dexFiles || 0), 0) +
      "</p>" +
      '<p class="warn">' +
      T(
        "Совпадение класса или действия не доказывает вызов другого приложения. У нескольких пакетов могут быть одинаковые библиотеки.",
        "Matching classes or actions do not prove cross-app calls. Multiple packages can bundle the same library.",
      ) +
      "</p>" +
      list(T("Пробелы и конфликты", "Gaps and conflicts"), data.issues, (x) =>
        [x.package, x.reason, x.authority, x.owner].filter(Boolean).join(" · "),
      ) +
      list(T("Классы DEX", "DEX classes"), data.dexLinks, (x) =>
        [
          x.from + " → " + x.to,
          x.count,
          x.ambiguous ? T("несколько владельцев", "multiple owners") : "",
          x.examples.join(", "),
        ]
          .filter(Boolean)
          .join(" · "),
      ) +
      list("AndroidManifest.xml", data.manifestLinks, edge) +
      list("PackageManager", data.pmLinks, edge) +
      list(T("Пакеты и роли", "Packages and roles"), data.nodes, (x) =>
        [
          x.package,
          x.state,
          x.roles,
          x.parts.length + " APK",
          x.components + " " + T("компонентов", "components"),
          x.filters + " " + T("фильтров", "filters"),
        ]
          .filter(Boolean)
          .join(" · "),
      ) +
      detail
    );
  }
  const kitPanel = (kit) =>
    kit
      ? "<h4>" +
        T("Аварийный комплект", "Recovery kit") +
        "</h4><p><code>" +
        esc(kit.folder || kit.kitId) +
        "</code></p><p>" +
        esc(kit.manifest.serial) +
        " · #" +
        esc(kit.manifest.profile) +
        " · " +
        T("Серийный номер профиля", "Profile serial") +
        " " + esc(kit.manifest.profileGeneration ?? "—") +
        " · SDK " + esc(kit.manifest.sdk ?? "—") +
        " · " +
        esc(kit.manifest.packages.join(", ")) +
        "</p>" +
        (kit.kitId ? btn("x:recovery_kit:recheck", T("Проверить комплект", "Verify kit"), "outline", "", busy) : "") +
        (kit.verification
          ? "<p role=\"status\">" + (kit.verification.matchesCurrent
            ? T("Пять файлов совпали со снимком и текущими шаблонами.", "Five files match the snapshot and current templates.")
            : T("Файлы отличаются или отсутствуют. Создайте новый комплект.", "Missing or different files. Create a new kit.") +
              " " + esc(kit.verification.mismatches.join(", "))) + "</p>"
          : "<p>" + T(
          "Просмотр из папки комплекта с ADB в PATH",
          "Preview from this folder with adb on PATH",
        ) +
        "</p><code>./restore.ps1</code> · <code>sh restore.sh</code>")
      : "";
  if (data?.mode === "recovery_kit") return kitPanel(data) + detail;
  if (["safe_apply", "emergency_restore"].includes(data?.mode)) {
    const recovery = data.recovery;
    const title = data.applied
      ? T("Изменения проверены", "Changes verified")
      : recovery?.verified && recovery.complete === false
        ? T(
            "Пакеты включены. Проверьте состояние системы",
            "Packages enabled. Check system health",
          )
        : recovery?.verified
          ? T("Состояния восстановлены", "States restored")
          : T("Операция не завершена", "Operation incomplete");
    return (
      "<h3>" +
      title +
      " · #" +
      esc(data.profile) +
      "</h3><p>" +
      T("Снимок", "Snapshot") +
      " · <code>" +
      esc(data.snapshot) +
      "</code></p>" +
      kitPanel(data.kit) +
      (data.mode==="safe_apply" && data.kit?.manifest && data.applied ?
        btn("wizardRestore",T("Вернуть приложения по снимку","Restore apps from snapshot"),"outline","",busy||stale) : "") +
      (data.error ? '<p class="warn">' + esc(data.error) + "</p>" : "") +
      (data.steps || [])
        .map(
          (x) =>
            "<p>" +
            esc(x.package + " → " + x.to + " · " + x.health.verdict) +
            "</p>",
        )
        .join("") +
      (recovery?.finalScanError
        ? '<p class="warn">' +
          T(
            "Не удалось повторно прочитать профиль",
            "Could not recheck profile",
          ) +
          " · " +
          esc(recovery.finalScanError) +
          "</p>"
        : "") +
      (recovery?.items || [])
        .map(
          (x) =>
            "<p>" +
            esc(
              x.package +
                " · " +
                (x.verified
                  ? "Enabled"
                  : [x.finalState, x.error].filter(Boolean).join(" · ")),
            ) +
            (x.savedEnabled == null
              ? ""
              : " · " +
                T("Режим включения", "Enabled setting") +
                " " + esc(x.savedEnabled) + " → " + esc(x.finalEnabled ?? "?") +
                (x.enabledSettingVerified === false
                  ? '<strong class="warn"> · ' +
                    T("Исходный режим не подтверждён", "Original setting unverified") +
                    "</strong>"
                  : "")) +
            "</p>",
        )
        .join("") +
      (recovery
        ? "<p>" +
          T("Состояние системы", "System health") +
          " · " +
          esc(recovery.health.Ok?.verdict || recovery.health.Err) +
          "</p>"
        : "") +
      detail
    );
  }
  if (data?.mode === "system_health") {
    const labels = {
      adb: "ADB",
      boot: T("Загрузка", "Boot"),
      profiles: T("Профили", "Profiles"),
      packageManager: "Package Manager",
      activityManager: "Activity Manager",
      inputManager: T("Служба ввода", "Input service"),
      telephony: T("Телефония", "Telephony"),
      systemUi: "SystemUI",
      launcher: T("Домашний экран", "Launcher"),
      settings: T("Настройки", "Settings"),
      permissionController: T(
        "Управление разрешениями",
        "Permission controller",
      ),
      keyboard: T("Клавиатура", "Keyboard"),
      crashLoop: T("Повторные сбои и зависания", "Repeated crashes and ANRs"),
    };
    const status = {
      ok: T("В норме", "OK"),
      failed: T("Обнаружена проблема", "Problem detected"),
      unknown: T("Требуется проверка", "Needs review"),
      notApplicable: T("Не применимо", "Not applicable"),
    };
    const mark = (k) =>
      '<strong class="' +
      (["failed", "unknown"].includes(k) ? "warn" : "") +
      '">' +
      esc(status[k] || k) +
      "</strong>";
    const observations = (data.inventory || []).map((item) => {
      const lists = [
        T("все известные", "all known"),
        T("установленные", "installed"),
        T("активные", "enabled"),
        T("отключённые", "disabled"),
      ];
      const next = {
        consistent: T("При повторном чтении списки согласованы.", "The second read was consistent."),
        conflicting: T("При повторном чтении остались расхождения.", "The second read still found conflicts."),
        contextChanged: T("Устройство, сборка или профиль изменились.", "Device, build or profile changed."),
        unavailable: T("Повторное чтение не дало надёжного результата.", "The second read was inconclusive."),
      };
      return (
        '<section class="warn"><strong>' +
        T("Расхождения в списках пакетов", "Conflicting package lists") +
        " · #" + esc(item.profile ?? "?") + "</strong><p>" +
        lists.map((label, i) => label + " " + esc(item.counts[i])).join(" · ") +
        "</p><ul>" +
        Object.entries(item.conflicts).map(([mask, count]) =>
          "<li>" + T("Пакетов", "Packages") + " · " + esc(count) +
          " — " + T("только в списках", "only in") + " " +
          lists.filter((_, i) => mask[i] === "1").join(", ") + "</li>"
        ).join("") +
        "</ul><p>" + (next[item.recheck] || "") + " " +
        T("Первая оценка сохранена. Синхронизируйте устройство перед изменениями.",
          "The initial verdict is retained. Sync the device before making changes.") +
        "</p></section>"
      );
    });
    return (
      "<h3>" +
      T("Системные службы", "System services") +
      " · #" +
      esc(data.profile) +
      " · " +
      mark(data.verdict) +
      "</h3>" +
      "<p>" +
      T(
        "Проверяется доступность компонентов. Сбои и зависания оцениваются по последним 500 записям событий за 120 секунд. Пустая выборка не гарантирует стабильность.",
        "Checks component availability. Crash and ANR indicators sample the last 500 event entries within 120 seconds. An empty sample does not guarantee stability.",
      ) +
      "</p>" +
      observations.join("") +
      data.checks
        .map(
          (x) =>
            '<div class="row">' +
            esc(labels[x.key] || x.key) +
            " · " +
            mark(x.state) +
            "<small>" +
            esc(x.detail) +
            (x.recheck ? " · " + T("Повторная проверка", "Recheck") + " " + mark(x.recheck) +
              " · " + T("Исходный вывод сохранён", "Initial verdict retained") : "") +
            "</small></div>",
        )
        .join("") +
      detail
    );
  }
  if (
    ["predict_impact", "simulate_removal", "validate_plan"].includes(data?.mode)
  ) {
    const features = {
      boot: T("Загрузка", "Boot"),
      notifications: T("Уведомления", "Notifications"),
      authentication: T("Вход в аккаунт", "Sign-in"),
      updates: T("Обновления", "Updates"),
      camera: T("Камера", "Camera"),
      recovery: T("Восстановление", "Recovery"),
    };
    const labels = {
      blocked: T("План заблокирован", "Plan blocked"),
      incomplete: T("Данные неполны", "Incomplete evidence"),
      review: T("Нужна проверка", "Review required"),
      protected: T("Защищённый пакет", "Protected package"),
      noChange: T("Без изменений", "No change"),
      alreadyRemoved: T("Уже удалено", "Already removed"),
      activeDependents: T("Есть активные потребители", "Active dependents"),
      manifestUnavailable: T("Манифест недоступен", "Manifest unavailable"),
      catalogConflict: T("Риск по каталогу", "Catalog warning"),
      cycle: T("Цикл", "Cycle"),
      sharedUid: T("Общий UID", "Shared UID"),
      featureSignals: T("Есть признаки влияния", "Potential impact"),
    };
    return (
      "<h3>" +
      labels[data.verdict] +
      " · #" +
      esc(data.profile) +
      "</h3>" +
      '<p class="warn">' +
      T(
        "Только прогноз. Изменения не применялись. Неизвестный риск не означает безопасность. Проверены манифесты только выбранных пакетов.",
        "Forecast only. No changes applied. Unknown risk does not imply safety. Only selected manifests inspected.",
      ) +
      "</p>" +
      (data.issues.length
        ? "<p>" +
          T("Пробелы в данных", "Missing evidence") +
          " · " +
          esc(data.issues.join(", ")) +
          "</p>"
        : "") +
      (data.cascade ? impactCascadePanel(data.cascade) : "") +
      data.targets
        .map(
          (t) =>
            "<h4>" +
            esc(t.package) +
            " · " +
            esc(t.from) +
            " → " +
            esc(t.to) +
            "</h4>" +
            "<p>" +
            esc(
              [...t.blocks, ...t.reasons]
                .map((x) => (Object.hasOwn(labels, x) ? labels[x] : x))
                .concat([t.role, t.manifestIssue])
                .filter(Boolean)
                .join(" · "),
            ) +
            "</p>" +
            Object.entries(features)
              .map(([k, label]) => {
                const possible = t.features[k] === "possible";
                return (
                  "<details><summary>" +
                  label +
                  " · " +
                  (possible
                    ? T("возможно влияние", "possible impact")
                    : T("неизвестно", "unknown")) +
                  "</summary>" +
                  t.evidence
                    .filter((x) => x.feature === k)
                    .map(
                      (x) =>
                        "<p>" +
                        esc(
                          [x.source, x.split, x.kind, x.component, x.value]
                            .filter(Boolean)
                            .join(" · "),
                        ) +
                        "</p>",
                    )
                    .join("") +
                  "</details>"
                );
              })
              .join("") +
            "<details><summary>" +
            T("Зависимые пакеты", "Dependents") +
            " · " +
            t.dependents.length +
            "</summary>" +
            t.dependents
              .map(
                (x) =>
                  "<p>" +
                  esc(
                    x.id +
                      " · " +
                      x.state +
                      " → " +
                      x.after +
                      " · " +
                      x.distance,
                  ) +
                  "</p>",
              )
              .join("") +
            "</details>",
        )
        .join("") +
      detail
    );
  }
  if (["apk_manifest", "apk_components"].includes(data?.mode)) {
    const attrs = (obj) =>
      Object.entries(obj)
        .map(([k, v]) => esc(k) + " = " + esc(v))
        .join("<br>");
    const element = (e) =>
      "<details><summary>" +
      esc(e.tag) +
      " · " +
      esc(e.attrs["android:name"] || e.attrs["android:authorities"] || "") +
      "</summary><div>" +
      attrs(e.attrs) +
      (e.children || []).map(element).join("") +
      "</div></details>";
    const component = (x) =>
      "<details><summary>" +
      esc(x.kind) +
      " · " +
      esc(x.name) +
      "</summary>" +
      attrs(x.attrs) +
      x.filters.map(element).join("") +
      "</details>";
    return (
      "<h3>" +
      esc(data.package) +
      " · " +
      data.parts.length +
      " APK</h3>" +
      "<p>" +
      T(
        "Объявления в манифестах. Фактическое состояние компонентов и выданные разрешения могут отличаться.",
        "Manifest declarations. Active component states and granted permissions may differ.",
      ) +
      "</p>" +
      data.parts
        .map(
          (part) =>
            "<h4>" +
            esc(part.split || "base") +
            " · " +
            esc(part.file.name) +
            "</h4>" +
            (part.manifest
              ? attrs(part.manifest.attrs) +
                '<div class="reportList">' +
                (part.manifest.children || []).map(element).join("") +
                "</div>"
              : "<p>" +
                T("Компоненты", "Components") +
                " · " +
                part.components.length +
                "</p>" +
                '<div class="reportList">' +
                part.components.map(component).join("") +
                "</div>" +
                "<p>" +
                T("Другие объявления", "Other declarations") +
                " · " +
                part.declarations.length +
                "</p>" +
                '<div class="reportList">' +
                part.declarations.map(element).join("") +
                "</div>"),
        )
        .join("") +
      detail
    );
  }
  if (data?.mode === "graph") return graphOverview(data, detail);
  if (["dependency_tree", "dependency_paths"].includes(data?.mode)) {
    const reverse = data.mode === "dependency_paths";
    const item = (id) => btn("x:open:" + encodeURIComponent(id), id, "accent");
    const path = (node) => {
      const pair = [node.parent, node.id];
      if (reverse) pair.reverse();
      return (
        '<div class="row"><small>' +
        node.distance +
        "</small>" +
        pair.map(item).join(" → ") +
        "</div>"
      );
    };
    return (
      "<h3>" +
      esc(data.root) +
      " · " +
      (reverse
        ? T("Кто зависит", "Dependents")
        : T("От чего зависит", "Dependencies")) +
      " · " +
      (data.nodes.length - 1) +
      "</h3>" +
      '<p class="warn">' +
      T(
        "Стрелка ведёт к поставщику. Данные каталогов не проверены. Отсутствие связей не гарантирует безопасность удаления.",
        "Arrows point to providers. Catalog claims are unverified. Missing links do not establish removal safety.",
      ) +
      "</p>" +
      (data.libraryIssue
        ? '<p class="warn">' + esc(data.libraryIssue) + "</p>"
        : "") +
      T("Проверено пакетов", "Packages inspected") +
      " · " +
      data.scanned +
      " / " +
      data.profilePackages +
      dependencyExplorer(data) +
      (data.externalLibraries.length
        ? "<h4>" +
          T(
            "Библиотеки вне списка профиля",
            "Libraries outside profile inventory",
          ) +
          "</h4>" +
          data.externalLibraries
            .slice(0, 100)
            .map(
              (x) =>
                "<p>" +
                esc(x.from + " → " + x.to + " · " + x.evidence) +
                "</p>",
            )
            .join("")
        : "") +
      '<div class="reportList">' +
      data.nodes.slice(1, 251).map(path).join("") +
      "</div>" +
      (data.nodes.length > 251
        ? T(
            "Первые 250 связей. Все пути в JSON.",
            "First 250 links. All paths in JSON.",
          )
        : "") +
      "<h4>" +
      T("Циклические группы", "Cyclic groups") +
      " · " +
      data.cycles.length +
      "</h4>" +
      data.cycles
        .slice(0, 30)
        .map((ids) => "<p>" + esc(ids.join(", ")) + "</p>")
        .join("") +
      "<h4>" +
      T("Источники и дополнительные связи", "Evidence and associations") +
      "</h4>" +
      '<div class="reportList">' +
      [...data.related, ...data.dependencies]
        .slice(0, 250)
        .map(
          (x) =>
            "<p>" +
            esc(
              x.from +
                " → " +
                x.to +
                " · " +
                x.source +
                " · " +
                x.kind +
                " · " +
                x.detail,
            ) +
            "</p>",
        )
        .join("") +
      "</div>" +
      detail
    );
  }
  if (["dex_search", "dex_export", "dex_quality_report"].includes(data?.mode)) {
    const b = (key, title) => btn("x:" + key, title, "outline", "", busy);
    let html =
      "<h3>" +
      esc(data.package) +
      "</h3>" +
      b("dex_sources:list", T("Исходники", "Sources"));
    if (data.mode === "dex_export") {
      return (
        html +
        "<h4>" +
        T("ZIP сохранён", "ZIP saved") +
        "</h4><p>" +
        esc(data.path) +
        "</p><p>" +
        esc(data.selection) +
        " · " +
        data.entries +
        " " +
        T("файлов", "files") +
        " · " +
        data.bytes +
        " B</p><p>SHA-256 · <code>" +
        esc(data.sha256) +
        "</code></p>" +
        detail
      );
    }
    if (data.mode === "dex_search") {
      html +=
        '<input id="zjava" aria-label="Java" value="' +
        esc(data.query) +
        '">' +
        b("dex_search:best", T("В лучших вариантах", "Search best")) +
        b("dex_search:original", T("В оригиналах", "Search originals")) +
        "<p>" +
        T("Первое совпадение в каждом файле", "First match per file") +
        " · " +
        esc(data.variant) +
        "</p>" +
        (data.hits.length
          ? ""
          : T("Больше совпадений нет", "No more matches")) +
        "<div class='reportList'>" +
        data.hits
          .map(
            (h, i) =>
              "<p>" +
              b(
                "dex_sources:hit:" + i,
                h.path + " · L" + h.line + " · " + h.variant,
              ) +
              "<br><code>" +
              esc(h.snippet) +
              "</code></p>",
          )
          .join("") +
        "</div>";
    } else {
      html +=
        "<p>" +
        esc(data.engine) +
        " · " +
        esc(data.primary) +
        " · " +
        data.javaFiles +
        " " +
        T("файлов", "files") +
        "</p>" +
        "<p>" +
        T("Файлы с отметками ошибок", "Files with markers") +
        " " +
        data.initialIssues +
        " → " +
        data.total +
        "</p>" +
        "<p>" +
        T(
          "Количество отметок не доказывает правильность кода. Наборы файлов в проходах различаются.",
          "Marker counts cannot establish correctness. Passes may cover different files.",
        ) +
        "</p>" +
        data.alternatives
          .map(
            (v) =>
              "<p>" +
              esc(v.variant) +
              " · " +
              v.files +
              " " +
              T("файлов", "files") +
              " · " +
              (v.instructionsOnly
                ? T("Инструкции DEX", "DEX instructions")
                : v.markers +
                  " " +
                  T("отметок", "markers") +
                  " · " +
                  v.stubs +
                  " " +
                  T("заглушек", "stubs")) +
              "</p>",
          )
          .join("") +
        "<div class='reportList'>" +
        data.unresolved
          .map((u, i) =>
            "<div>" + b(
              "dex_sources:unresolved:" + i,
              u.path + " · " + u.best + " · " + u.markers,
            ) +
            (u.methodHints || []).map((hint, j) =>
              "<p>" + esc(hint.line + " · " + hint.signature) +
              (hint.signatureTruncated ? "…" : "") +
              b("dex_methods:stub:" + i + ":" + j,
                T("Найти кандидатов DEX", "Find DEX candidates") + " · " + hint.query) + "</p>",
            ).join("") +
            (u.hintScanLimited ? "<p>" + T("Часть заглушек не сопоставлена", "Some stubs lack search hints") + "</p>" : "") +
            "</div>",
          )
          .join("") +
        "</div>";
    }
    if (data.next != null) html += b(data.mode + ":next", T("Далее", "Next"));
    return html + detail;
  }
  if (data?.engine && data.javaFiles) {
    const action = (key, title) =>
      btn("x:dex_sources:" + key, title, "outline", "", busy);
    let html =
      "<h3>" +
      esc(data.package) +
      " · " +
      esc(data.engine) +
      "</h3><p>" +
      esc(data.mode) +
      " · DEX " +
      data.dexInputs.length +
      " · Java " +
      data.javaFiles +
      "</p><small>" +
      esc(data.folder) +
      "</small>";
    if (data.quality) {
      const q = data.quality;
      html +=
        "<p>" +
        T("Отметки ошибок", "Error markers") +
        " " +
        q.markersBefore +
        " → " +
        q.markersBest +
        " · " +
        T("Заглушки", "Stubs") +
        " " +
        q.stubsBefore +
        " → " +
        q.stubsBest +
        " · " +
        T("Файлов с улучшениями", "Improved files") +
        " " +
        q.improvedFiles +
        "</p>";
      if (data.comparison)
        html +=
          "<p>" +
          esc(data.variant) +
          " · " +
          T("Меньше ошибок", "Fewer markers") +
          " · " +
          esc(data.comparison.best) +
          "</p>" +
          action("variant:original", T("Оригинал", "Original")) +
          data.comparison.alternatives
            .map((f) =>
              action(
                "variant:" + f.mode,
                f.mode === "fallback"
                  ? T("Инструкции DEX", "DEX instructions")
                  : f.mode + " · " + f.markers,
              ),
            )
            .join("");
    }
    if (data.quality?.remainingFiles)
      html += action(
        "remaining",
        T("Остались ошибки", "Unresolved") +
          " · " +
          data.quality.remainingFiles,
      );
    if (data.diagnosticLines?.length)
      html +=
        "<details><summary>" +
        T("Перейти к ошибке", "Go to diagnostic") +
        " · " +
        data.diagnosticLines.length +
        " / " +
        data.diagnosticCount +
        "</summary>" +
        data.diagnosticLines
          .map((d) =>
            action(
              "jump:" + Number(d.offset),
              "L" + d.line + " · " + d.message,
            ),
          )
          .join("") +
        "</details>";
    if (data.variant === "fallback")
      html +=
        '<p class="warn">' +
        T(
          "Инструкции DEX. В оценку качества Java не входят.",
          "DEX instructions. Excluded from Java quality metrics.",
        ) +
        "</p>";
    if (data.partial)
      html +=
        '<p class="warn">' +
        T("Часть кода не восстановлена", "Incomplete decompilation") +
        "</p>" +
        reportText(T("Диагностика JADX", "JADX diagnostics"), data.diagnostics) +
        (data.issueExamples || [])
          .map((f) => action("read:" + Number(f.index), f.path))
          .join("");
    html +=
      '<div class="row"><input id="zjava" aria-label="Java" placeholder="Java" value="' +
      esc(data.query) +
      '">' +
      action("search", T("Найти по пути", "Find by path")) +
      btn(
        "x:dex_search:best",
        T("Поиск по коду", "Search code"),
        "outline",
        "",
        busy,
      ) +
      btn(
        "x:dex_search:original",
        T("Поиск в оригиналах", "Search originals"),
        "outline",
        "",
        busy,
      ) +
      btn(
        "x:dex_quality_report:show",
        T("Отчёт о качестве", "Quality report"),
        "outline",
        "",
        busy,
      ) +
      (data.issueFiles
        ? action(
            "issues",
            T("С ошибками", "With errors") + " · " + data.issueFiles,
          )
        : "") +
      btn("x:decompile_dex:quality", T("Качество", "Quality"), "outline") +
      btn("x:decompile_dex:simple", "Simple", "outline") +
      btn("x:decompile_dex:fallback", "Fallback", "outline") +
      "</div>";
    const zip = (key, title) =>
      btn("x:dex_export:" + key, "ZIP · " + title, "outline", "", busy);
    html +=
      "<details><summary>" +
      T("Экспорт", "Export") +
      "</summary>" +
      zip("best", T("Лучшие варианты", "Best variants")) +
      zip("original", T("Оригиналы", "Originals")) +
      zip("all", T("Все варианты", "All variants")) +
      (data.source !== undefined
        ? zip("file", T("Текущий файл", "Current file")) +
          zip("fileAll", T("Все варианты файла", "All versions of file"))
        : "") +
      "</details>";
    if (data.source !== undefined)
      html +=
        "<h4>" +
        esc(data.path) +
        " · " +
        data.offset +
        " / " +
        data.bytes +
        "</h4>" +
        reportText(T("Исходный код Java", "Java source"), data.source);
    if (data.sources)
      html +=
        '<div class="reportList">' +
        data.sources
          .map(
            (f) =>
              '<div class="row">' +
              action("read:" + Number(f.index), f.path) +
              "</div>",
          )
          .join("") +
        "</div>";
    if (data.next != null) html += action("next", T("Далее", "Next"));
    return html + detail;
  }
  if (data?.mode === "dex_engines_status") {
    return "<h3>"+T("Локальные файлы движков","Local engine files")+"</h3><p>"+
      T("Проверены контрольные суммы. Для запуска требуется JDK 17+.","Checksums checked. Running engines requires JDK 17+.")+"</p>"+
      data.files.map(f=>"<p>"+esc(f.name)+" · "+(f.valid?T("Совпадает","Matched"):T("Отсутствует или повреждён","Missing or invalid"))+"</p>").join("");
  }
  if (data?.mode === "build_compare") {
    const state=row=>!row.left||!row.right?T("Нет пары","Missing counterpart"):row.equal?T("Совпадает","Matched"):T("Различается","Different");
    const detail=(name,row)=>"<details><summary>"+esc(name)+" · "+state(row)+"</summary><p>"+esc(row.left||"—")+"<br>"+esc(row.right||"—")+"</p></details>";
    return "<h3>"+esc(data.target)+"</h3><p>"+esc(data.commit)+" · "+esc(data.runs.join(" / "))+"</p>"+
      detail(T("Исполняемый файл","Executable"),data.executable)+data.files.map(row=>detail(row.name,row)).join("");
  }
  if (data?.mode === "oem_catalog") {
    return (
      "<h3>OEM · " +
      data.count +
      "</h3><p>" +
      T(
        "Правила распознавания. Совпадение префикса не подтверждает системную роль или совместимость прошивки.",
        "Recognition rules. Prefix matches cannot establish system roles or firmware compatibility.",
      ) +
      "</p>" +
      (data.simulation ? oemSimulationPanel(data.simulation) : "") +
      "<p>" + T("Свойства идентификации", "Identity properties") + " · " +
      esc((data.identityKeys || []).join(", ")) + "</p><div class='reportList'>" +
      data.families
        .map(
          (f) =>
            "<details><summary>" +
            esc(f.family) +
            " · " +
            esc(f.brands.join(", ")) +
            "</summary><p>" +
            esc(f.properties.join(", ")) +
            "</p><code>" +
            esc(f.prefixes.join(", ")) +
            "</code></details>",
        )
        .join("") +
      "</div>" +
      detail
    );
  }
  const basis =
    {
      single: T("Один признак", "Single signal"),
      consistent: T("Согласованные признаки", "Consistent signals"),
      conflict: T("Противоречивые признаки", "Conflicting signals"),
      firmwareProperty: T("Свойство прошивки", "Firmware property"),
      unknown: T("Не определено", "Unknown"),
    }[data?.basis] || "";
  if (data?.scope === "OEM audit") {
    return (
      "<h3>OEM · " +
      esc(data.family) +
      "</h3>" +
      firmwarePanel(data.firmware) +
      oemWarnings(data) +
      "<p>" +
      esc(basis) +
      "</p>" +
      (data.missing?.length
        ? "<p>" +
          T("Нет сведений", "Missing") +
          " · " +
          esc(data.missing.join(", ")) +
          "</p>"
        : "") +
      (data.unreadable?.length
        ? '<p class="warn">' +
          T("Ошибка чтения", "Read error") +
          " · " +
          esc(data.unreadable.join(", ")) +
          "</p>"
        : "") +
      data.signals
        .map(
          (s) =>
            "<p>" +
            esc(s.key) +
            " · " +
            esc(s.value) +
            " · " +
            esc(s.family || "—") +
            "</p>",
        )
        .join("") +
      data.profiles
        .map(
          (p) =>
            "<h4>" +
            T("Профиль", "Profile") +
            " " +
            esc(p.user) +
            " · " +
            (p.complete
              ? p.protected.length
              : T("Неполные данные", "Incomplete")) +
            "</h4>" +
            (p.work
              ? "<small>" + T("Рабочий профиль", "Work profile") + "</small>"
              : "") +
            (p.roleProbeSkipped
              ? '<p class="warn">' +
                T("Проверка ролей пропущена", "Role check skipped") +
                "</p>"
              : "") +
            (p.unavailableRoles?.length
              ? '<p class="warn">' +
                T("Роли недоступны", "Unavailable roles") +
                " · " +
                esc(p.unavailableRoles.join(", ")) +
                "</p>"
              : "") +
            '<div class="reportList">' +
            p.protected
              .map(
                (x) =>
                  "<p>" +
                  esc(x.package) +
                  " · " +
                  esc(x.reason) +
                  " · " +
                  esc(stateName(x.state)) +
                  (x.differentState
                    ? " · " + T("Разные состояния", "Different states")
                    : "") +
                  "</p>",
              )
              .join("") +
            "</div>",
        )
        .join("") +
      detail
    );
  }
  if (data?.family && data.components) {
    return (
      "<h3>OEM · " +
      esc(data.family) +
      "</h3>" +
      firmwarePanel(data.firmware) +
      oemWarnings(data) +
      "<p>" +
      esc(basis) +
      " · " +
      esc((data.families || []).join(", ")) +
      "</p><pre>" +
      esc(JSON.stringify(data.evidence, null, 2)) +
      "</pre><p>" +
      T(
        "Совпадение префикса не доказывает системную роль.",
        "A matching prefix does not prove a system role.",
      ) +
      "</p>" +
      '<div class="reportList">' +
      data.packages
        .map(
          (x) =>
            '<div class="row">' +
            btn(
              "x:open:" + encodeURIComponent(x.package),
              x.package,
              "accent",
            ) +
            " " +
            esc(x.role || stateName(x.state)) +
            "</div>",
        )
        .join("") +
      "</div>" +
      detail
    );
  }
  if (Array.isArray(data?.analysis) && data.analysis.length) {
    const files = data.analysis.flatMap((part, index) =>
      part.dex.map((f) => ({ ...f, part: index })),
    );
    const total = (k) => files.reduce((n, f) => n + f[k], 0).toLocaleString();
    const hints = [...new Set(data.analysis.flatMap((part) => part.sdkHints))];
    return (
      "<h3>" +
      esc(data.package) +
      '</h3><div class="row">' +
      [
        [data.analysis.length, "APK"],
        [files.length, "DEX"],
        [total("classes"), T("классы", "classes")],
        [total("methodIds"), T("ID методов", "method IDs")],
        [total("fieldIds"), T("ID полей", "field IDs")],
      ]
        .map(
          ([v, k]) =>
            '<strong class="metric">' + v + "<small>" + k + "</small></strong>",
        )
        .join("") +
      "</div>" +
      "<p>" +
      T("Признаки SDK", "SDK hints") +
      " · " +
      esc(hints.join(", ") || "—") +
      "</p><small>" +
      T(
        "Статические ссылки не подтверждают вызовы или передачу данных.",
        "Static references do not establish execution or data transfer.",
      ) +
      "</small>" +
      files
        .map(
          (f) =>
            "<details><summary>APK " +
            f.part +
            " · " +
            esc(f.name) +
            " · " +
            f.classes +
            "</summary>" +
            [
              [
                "definedNamespaces",
                T("Классы по пространствам имён", "Class namespaces"),
              ],
              [
                "externalMemberOwners",
                T(
                  "Владельцы внешних методов и полей",
                  "External member owners",
                ),
              ],
              [
                "inheritanceAndInterfaces",
                T("Наследование и интерфейсы", "Inheritance and interfaces"),
              ],
            ]
              .map(
                ([key, title]) =>
                  "<h4>" +
                  title +
                  "</h4>" +
                  f[key]
                    .slice(0, 10)
                    .map(([k, n]) => "<div>" + esc(k) + " · " + n + "</div>")
                    .join(""),
              )
              .join("") +
            "</details>",
        )
        .join("") +
      detail
    );
  }
  if (
    Array.isArray(data?.edges) ||
    (Array.isArray(data?.items) && data.scanned !== undefined)
  ) {
    const links = data.items || [
      ...data.edges,
      ...data.related.filter(
        (x) => !["library", "optionalLibrary"].includes(x.kind),
      ),
    ];
    const item = (p) =>
      user && Object.hasOwn(user.rows, p)
        ? btn("x:open:" + encodeURIComponent(p), p, "accent")
        : esc(p);
    const labels = {
      overlay: T("Оверлей", "Overlay"),
      library: T("Библиотека", "Library"),
      optionalLibrary: T("Необязательная библиотека", "Optional library"),
      visibility: T("Видимость", "Visibility"),
      requestedPermission: T("Запрос разрешения", "Permission request"),
    };
    return (
      "<p>" +
      T("Связей", "Links") +
      " · " +
      links.length +
      " · " +
      T("Проверено пакетов", "Packages inspected") +
      " · " +
      esc(data.scanned ?? "—") +
      "</p><small>" +
      T(
        "Видимость пакета и запрос разрешения не означают обязательную зависимость.",
        "Visibility and permission requests do not imply hard dependencies.",
      ) +
      "</small>" +
      (data.conflicts?.libraries?.length || data.conflicts?.permissions?.length
        ? "<details><summary>" + T("Спорные объявления профиля", "Conflicting declarations in profile") +
          "</summary><p>" + T("Владельцы не определены. Эти связи исключены из графа.",
            "Ownership is ambiguous. These links were excluded from the graph.") + "</p>" +
          data.conflicts.libraries.map(x => "<p>" + T("Библиотека", "Library") + " · " +
            esc(x.name) + " · " + esc(x.version ?? "—") + "</p>").join("") +
          data.conflicts.permissions.map(x => "<p>" + T("Разрешение", "Permission") +
            " · " + esc(x) + "</p>").join("") + "</details>"
        : "") +
      ((data.libraryIssue ?? data.androidIssue)
        ? '<p class="warn">' +
          esc(data.libraryIssue ?? data.androidIssue) +
          "</p>"
        : "") +
      '<div class="reportList">' +
      links
        .slice(0, 250)
        .map(
          (x) =>
            '<div class="row">' +
            item(x.from) +
            " → " +
            item(x.to) +
            "<small>" +
            esc(x.sources?.join(", ") || labels[x.kind] + " · " + x.evidence) +
            "</small></div>",
        )
        .join("") +
      "</div>" +
      (links.length > 250
        ? T(
            "Первые 250 связей. Полный список в JSON.",
            "First 250 links. See JSON for all links.",
          )
        : "") +
      detail
    );
  }
  return null;
}

function impactCascadePanel({sources, counts, consumers}) {
  if (!sources.length) return "";
  const names = {
    direct: T("Прямые", "Direct"),
    indirect: T("Косвенные", "Indirect"),
    catalogOnly: T("Только по каталогу", "Catalog evidence required"),
  };
  return '<details id="impactCascade"><summary>' +
    T("Активные приложения под риском", "Active apps at risk") + " · " + consumers.length +
    "</summary><p>" + Object.entries(names).map(([k, label]) => label + " " + counts[k]).join(" · ") +
    "</p><small>" + T(
      "Для каждого пакета показан один путь. Предпочтение отдано связям библиотек и оверлеев. Прогноз не доказывает сбой.",
      "One path per package, preferring library and overlay declarations. A path does not prove a failure.",
    ) + "</small>" + consumers.map(x =>
      "<p>" + esc(x.id) + " → " + esc(x.parent) + " · " + names[x.kind] +
      (x.distance > 1 ? " · " + T("До пакета ", "To ") + esc(x.root) + " · " + x.distance : "") +
      (x.catalogPath ? "<br>" + T("С учётом каталога", "Including catalog links") +
        " · " + esc(x.catalogPath.parent) + " · " + esc(x.catalogPath.root) + " · " + x.catalogPath.distance : "") + "</p>",
    ).join("") + "</details>";
}

function oemSimulationPanel(s) {
  return '<section id="oemSimulation"><h4>' + T("Симуляция", "Simulation") +
    " · " + esc(s.family === "Unknown" ? T("Не определено", "Unknown") : s.family) + "</h4>" +
    "<p>" + T("Только введённые свойства. Совместимость с прошивкой не проверялась.",
      "Based on supplied properties only. Firmware compatibility was not tested.") + "</p>" +
    (s.conflict || s.firmwareMismatch
      ? '<p class="warn">' + T("Свойства противоречат друг другу", "Conflicting properties") + "</p>"
      : "") +
    "<p>" + T("Бренды", "Brands") + " · " + esc(s.families.join(", ") || "—") + "</p>" +
    "<p>" + T("Оболочки", "Firmware families") + " · " + esc(s.firmwareFamilies.join(", ") || "—") +
    "</p><ul>" + s.supplied.map(k => "<li>" + esc(k) + " · " +
      esc(Object.hasOwn(s.evidence, k) ? s.evidence[k] : T("Нет совпадения", "No match")) +
      "</li>").join("") + "</ul></section>";
}
