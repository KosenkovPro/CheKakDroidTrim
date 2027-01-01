"use strict";

function firmwareValue(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  return ["", "?", "unknown", "null"].includes(value.toLowerCase())
    ? null
    : value;
}

function profileGeneration(scan, id) {
  const ids = scan?.meta?.profileGenerations;
  if (
    !ids ||
    typeof ids !== "object" ||
    Array.isArray(ids) ||
    !Object.hasOwn(ids, id)
  )
    return null;
  const n = ids[id];
  return Number.isInteger(n) &&
    n >= 0 &&
    n <= 0x7fffffff &&
    Object.values(ids).filter((value) => value === n).length === 1
    ? n
    : null;
}

function sameProfile(a, b, id) {
  const generation = profileGeneration(a, id);
  return generation !== null && generation === profileGeneration(b, id);
}

function buildInfo(scan) {
  const prop = (k) => firmwareValue(scan.props?.[k]);
  const firmware = scan.meta?.firmware;
  const valid =
    Array.isArray(firmware?.candidates) &&
    Array.isArray(firmware.unreadable) &&
    firmware.properties &&
    typeof firmware.properties === "object" &&
    !Array.isArray(firmware.properties) &&
    [
      ...firmware.candidates,
      ...firmware.unreadable,
      ...Object.values(firmware.properties),
    ].every((x) => typeof x === "string");
  return {
    fingerprint: prop("ro.build.fingerprint"),
    incremental: prop("ro.build.version.incremental"),
    model: prop("ro.product.model"),
    locale: prop("ro.product.locale"),
    sdk: Number.isInteger(scan.sdk) ? scan.sdk : null,
    firmware: valid
      ? {
          ...firmware,
          properties: Object.fromEntries(
            Object.entries(firmware.properties)
              .map(([k, v]) => [k, firmwareValue(v)])
              .filter(([, v]) => v !== null),
          ),
        }
      : null,
  };
}

async function otaBaseline(ids, fingerprint, profile, next, read, cancelled) {
  if (!firmwareValue(fingerprint) || profileGeneration(next, profile) === null)
    return null;
  for (const id of ids) {
    if (cancelled()) throw "cancelled";
    let old;
    try {
      old = await read(id);
    } catch (error) {
      if (error === "cancelled") throw error;
      continue;
    }
    const u = old.users.find((x) => x.id === profile);
    if (
      u &&
      !u.issues?.length &&
      sameProfile(old, next, profile) &&
      buildInfo(old).fingerprint === fingerprint
    )
      return { id, old };
  }
  return null;
}

function buildEvidence(build, records) {
  return records.filter(
    (x) =>
      build.fingerprint &&
      x.build === build.fingerprint &&
      (!x.locale || x.locale === build.locale) &&
      (!x.model || x.model === build.model),
  );
}

function versionCode(value) {
  if (Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,19})$/.test(value))
    return null;
  const code = BigInt(value);
  return code <= 0xffffffffffffffffn ? code : null;
}

function classifyVersions(versions, before, after) {
  if (!versions) return null;
  const groups = { higher: [], lower: [], added: [], missing: [], unknown: [] };
  for (const row of versions) {
    const had = Object.hasOwn(before, row.package);
    const has = Object.hasOwn(after, row.package);
    const a = versionCode(row.before);
    const b = versionCode(row.after);
    if (!had && has && row.before === null && b !== null) groups.added.push(row);
    else if (had && !has && row.after === null && a !== null) groups.missing.push(row);
    else if (!had || !has || a === null || b === null) groups.unknown.push(row);
    else if (a !== b) groups[a < b ? "higher" : "lower"].push(row);
  }
  return groups;
}

function bootEvidence(a,b) {
  function changed(key,pattern) {
    const x=a.meta?.[key], y=b.meta?.[key];
    return typeof x==="string" && typeof y==="string" && pattern.test(x) && pattern.test(y) ? x!==y : null;
  }
  return {bootChanged:changed("bootDigest",/^[0-9a-f]{64}$/),
    slotChanged:changed("bootSlot",/^_[ab]$/)};
}

function recoveryEvidence(report, next, last, states) {
  const profile = report.profile;
  const unknown = reason=>({status:"unverified",reason,restored:null,outstanding:null});
  if (report.profileIdentity!=="matched" || !sameProfile(next,last,profile)) return unknown("profile");
  if (report.notices.includes("order") || (last.utc_ms!=null && next.utc_ms>last.utc_ms)) return unknown("order");
  const current = buildInfo(last);
  if (report.notices.includes("identity") || !current.fingerprint || current.fingerprint!==report.target.fingerprint)
    return unknown("identity");
  const restored=[],outstanding=[];
  for(const entry of report.changes) {
    const pkg=entry.package;
    const state=Object.hasOwn(states,pkg) ? states[pkg] : null;
    const verified=["Enabled","Disabled","Uninstalled"].includes(entry.before) && entry.before===state;
    (verified?restored:outstanding).push({...entry,current:state});
  }
  return {status:outstanding.length?"partial":restored.length?"restored":"unchanged",restored,outstanding,
    ...bootEvidence(next,last)};
}

function otaComparison(old, next, profile, before, after, records, transition="unknown") {
  if(!["unknown","sdkImage","ota"].includes(transition)) throw "Unknown firmware transition";
  const source = buildInfo(old),
    target = buildInfo(next);
  const fields = (build) => ({
    fingerprint: build.fingerprint,
    incremental: build.incremental,
    model: build.model,
    sdk: build.sdk,
    ...build.firmware?.properties,
  });
  const comparable = (a, b) => (a != null && b != null ? a !== b : null);
  const modelChanged = comparable(source.model, target.model);
  const deviceChanged = comparable(
    source.firmware?.properties?.["ro.product.device"],
    target.firmware?.properties?.["ro.product.device"],
  );
  const firmwareChanged = comparable(source.fingerprint, target.fingerprint);
  const sourceGeneration = profileGeneration(old, profile);
  const targetGeneration = profileGeneration(next, profile);
  const profileIdentity =
    sourceGeneration === null || targetGeneration === null
      ? "unknown"
      : sourceGeneration === targetGeneration
        ? "matched"
        : "replaced";
  const changes = profileIdentity === "matched" ? diff(before, after) : null;
  const versionsA = old.meta?.versions?.[profile],
    versionsB = next.meta?.versions?.[profile];
  const versions = changes && [versionsA, versionsB].every(
    (v) => v && typeof v === "object" && !Array.isArray(v),
  ) ? diff(versionsA, versionsB).filter((row) => {
    const code = versionCode(row.before);
    return code === null || code !== versionCode(row.after);
  }) : null;
  const versionChanges = classifyVersions(versions, before, after);
  const notices = [];
  if (!changes) notices.push(profileIdentity);
  if (modelChanged || deviceChanged) notices.push("identity");
  if (firmwareChanged === null) notices.push("fingerprint");
  if (
    !source.firmware ||
    !target.firmware ||
    source.firmware.unreadable?.length ||
    target.firmware.unreadable?.length
  )
    notices.push("partial");
  if (
    source.firmware?.basis === "multiple" ||
    target.firmware?.basis === "multiple"
  )
    notices.push("multiple");
  const reversed = old.utc_ms > next.utc_ms;
  if (reversed) notices.push("order");
  if (
    !versions ||
    versionChanges.unknown.length ||
    Object.keys(before).some((p) => versionCode(versionsA[p]) === null) ||
    Object.keys(after).some((p) => versionCode(versionsB[p]) === null)
  )
    notices.push("versions");
  const evidence = buildEvidence(target, records);
  const affected = new Set([
    ...(changes ?? []),
    ...(versionChanges?.higher ?? []),
    ...(versionChanges?.lower ?? []),
  ].map((x) => x.package));
  return {
    mode: "ota_report",
    transition:{declared:transition,verified:false,...bootEvidence(old,next)},
    profile,
    profileIdentity,
    sourceGeneration,
    targetGeneration,
    source,
    target,
    firmwareChanged,
    notices,
    properties: diff(fields(source), fields(target)).map(
      ({ package: key, ...item }) => ({ key, ...item }),
    ),
    changes,
    versions,
    versionChanges,
    ratings:
      changes && old.meta?.ratings && next.meta?.ratings
        ? diff(old.meta.ratings, next.meta.ratings)
        : null,
    reactivated: reversed
      ? null
      : (changes?.filter(
          (x) =>
            ["Disabled", "Uninstalled"].includes(x.before) &&
            x.after === "Enabled",
        ) ?? null),
    added: changes?.filter((x) => x.before === null) ?? null,
    missing: changes?.filter((x) => x.after === null) ?? null,
    compatibility: {
      matched: evidence.length,
      evidence,
      affected: changes ? affected.size : null,
      untestedChanges: changes
        ? [...affected].filter((p) => !evidence.some((e) => e.package === p))
        : null,
    },
  };
}

function firmwarePanel(f) {
  if (!f) return "";
  return (
    "<p>" +
    T("Признаки системы", "System markers") +
    " · " +
    esc(f.candidates.join(", ") || T("не определены", "unknown")) +
    "</p>" +
    (f.basis === "multiple"
      ? "<p class='warn'>" +
        T("Обнаружены признаки нескольких систем", "Multiple system markers") +
        "</p>"
      : "") +
    (f.unreadable.length
      ? "<p>" +
        T("Ошибка чтения", "Read error") +
        " · " +
        esc(f.unreadable.join(", ")) +
        "</p>"
      : "") +
    Object.entries(f.properties)
      .map(
        ([k, v]) => "<div><code>" + esc(k) + "</code> · " + esc(v) + "</div>",
      )
      .join("")
  );
}

function otaPanel(data) {
  const warnings = {
    unknown: T(
      "Не удалось подтвердить профиль. Сравнение пакетов недоступно.",
      "Profile identity unavailable. Cannot compare packages.",
    ),
    replaced: T(
      "Номер профиля выдан заново. Сравнение пакетов недоступно.",
      "Profile ID reused. Cannot compare packages.",
    ),
    identity: T(
      "Модель или код устройства изменились. Проверьте принадлежность снимков.",
      "Model or device code changed. Check snapshot identity.",
    ),
    fingerprint: T(
      "Недостаточно данных для сравнения сборок",
      "Insufficient build fingerprints",
    ),
    partial: T("Часть свойств недоступна", "Some properties are unavailable"),
    multiple: T("Система определена неоднозначно", "Ambiguous system markers"),
    versions: T(
      "Данные версий пакетов неполны",
      "Package versions are incomplete",
    ),
    order: T(
      "Второй снимок старше первого",
      "Second snapshot predates the first",
    ),
  };
  const notices = data.notices
    .map((n) => "<p class='warn'>" + esc(warnings[n] || n) + "</p>")
    .join("");
  const group = (title, rows, states = false, expanded = false) =>
    rows?.length
      ? (expanded ? "<details open><summary>" : "<details><summary>") +
        title +
        " · " +
        rows.length +
        "</summary>" +
        rows
          .map((r) => {
            const display = (value) =>
              value == null
                ? "—"
                : esc(String(states ? stateName(value) : value));
            const name =
              expanded && user && Object.hasOwn(user.rows, r.package)
                ? btn(
                    "x:open:" + encodeURIComponent(r.package),
                    r.package,
                    "accent",
                  )
                : "<code>" + esc(r.key ?? r.package) + "</code>";
            return (
              "<p>" +
              name +
              " · " +
              display(r.before) +
              " → " +
              display(r.after) +
              "</p>"
            );
          })
          .join("") +
        "</details>"
      : "";
  const v = data.versionChanges;
  const versions = v
    ? group(T("Код версии выше", "Higher version code"), v.higher) +
      group(T("Код версии ниже", "Lower version code"), v.lower) +
      group(T("Версии новых пакетов", "Newly listed package versions"), v.added) +
      group(T("Версии исчезнувших пакетов", "Versions no longer listed"), v.missing) +
      group(T("Версии нельзя сравнить", "Versions cannot be compared"), v.unknown)
    : group(T("Версии", "Versions"), data.versions);
  if (data.mode === "changes") {
    return (
      "<h3>" +
      T("Изменения пакетов", "Package changes") +
      " · #" +
      esc(data.profile) +
      "</h3><p>" +
      esc(data.id) +
      " → " +
      esc(data.other || T("Последняя синхронизация", "Last sync")) +
      "</p>" +
      notices +
      (data.changes?.length === 0
        ? "<p>" +
          T("Состояния пакетов не изменились", "Package states are unchanged") +
          "</p>"
        : group(T("Состояния", "States"), data.changes, true, true)) +
      versions +
      group(T("Оценки", "Ratings"), data.ratings)
    );
  }
  const build = (title, b) =>
    "<details><summary>" +
    title +
    " · API " +
    esc(String(b.sdk ?? "—")) +
    "</summary><p>" +
    esc(b.fingerprint ?? "—") +
    "</p>" +
    firmwarePanel(b.firmware) +
    "</details>";
  return (
    "<h3>" +
    T("Сравнение прошивок", "Firmware comparison") +
    " · " +
    data.profile +
    "</h3>" +
    (data.transition ? "<p>"+T("Указанный способ","Declared method")+" · "+
      ({sdkImage:T("Замена образа SDK","SDK image replacement"),ota:"OTA",unknown:T("Не указан","Unknown")})[data.transition.declared]+
      " · "+T("не подтверждён снимками","not verified by snapshots")+"</p>"+
      [["bootChanged",T("Загрузка","Boot")],["slotChanged",T("Слот","Slot")]].map(([key,title])=>
        "<p>"+title+" · "+(data.transition[key]==null?T("Нет данных","Unknown"):data.transition[key]?T("Смена","Changed"):T("Без изменений","Unchanged"))+"</p>").join(""):"")+
    (data.recovery ? "<h4>"+T("Проверка возврата состояний","State recovery check")+"</h4><p>"+
      ({unverified:T("Не подтверждено","Unverified"),partial:T("Есть расхождения","Outstanding differences"),
        restored:T("Состояния восстановлены","States restored"),unchanged:T("Изменений не было","No changes")})[data.recovery.status]+
      " · "+esc(data.recovery.reason||data.recovery.id)+"</p>"+
      [data.recovery.restored,data.recovery.outstanding].map(rows=>(rows||[]).map(r=>"<p>"+esc(r.package)+" · "+
        [r.before,r.after,r.current].map(s=>esc(s??"—")).join(" → ")+"</p>").join("")).join(""):"")+
    (data.firmwareChanged === null
      ? ""
      : "<p>" +
        (data.firmwareChanged
          ? T("Отпечаток сборки изменился", "Build fingerprint changed")
          : T("Отпечаток сборки совпадает", "Same build fingerprint")) +
        "</p>") +
    "<p>" +
    T(
      "Сравнение не устанавливает причину изменений. Данные испытаний относятся только к указанным действиям.",
      "Differences do not establish cause. Evidence covers only the listed actions.",
    ) +
    "</p>" +
    notices +
    build(T("До", "Before"), data.source) +
    build(T("После", "After"), data.target) +
    group(T("Свойства", "Properties"), data.properties) +
    group(T("Снова активны", "Reactivated"), data.reactivated, true) +
    group(T("Появились", "Appeared"), data.added, true) +
    group(T("Исчезли из списка", "No longer listed"), data.missing, true) +
    group(T("Состояния", "States"), data.changes, true) +
    versions +
    group(T("Оценки", "Ratings"), data.ratings) +
    "<p>" +
    T("Пакетов с изменением состояния или версии", "Packages with state or version changes") +
    " · " +
    (data.compatibility.affected ?? data.changes?.length ?? "—") +
    " · " +
    T("Без отчёта для целевой сборки", "Without a target build report") +
    " · " +
    (data.compatibility.untestedChanges?.length ?? "—") +
    "</p>" +
    "<h4>" +
    T("Испытания целевой сборки", "Target build tests") +
    " · " +
    data.compatibility.matched +
    "</h4>" +
    data.compatibility.evidence
      .map(
        (e) =>
          "<p>" +
          esc(
            [e.package, e.action, e.outcome, e.environment, e.evidence].join(
              " · ",
            ),
          ) +
          "</p>",
      )
      .join("")
  );
}

function reactivationPanel(data) {
  const stamp = (at) =>
    esc(new Date(at).toLocaleString(pref.locale || (pref.en ? "en-US" : "ru-RU")));
  const watch = data.watch;
  const profileList = (ids) => ids.map((id) => "#" + (id ?? "?")).join(", ");
  return (
    "<h3>" +
    T("Повторная активация и OTA", "Reactivations and OTA") +
    " · " +
    T("Непрочитано", "Unread") +
    " " +
    esc(data.unread) +
    "</h3>" +
    "<p>" +
    T(
      "Сравниваются полные синхронизации. Пакеты могли включить вручную или при восстановлении. Причина изменения неизвестна.",
      "Compares complete syncs. Packages may have been enabled manually or restored. The cause is unknown.",
    ) +
    "</p>" +
    (data.stale
      ? "<p class='warn'>" + T("Данные устарели", "Stale data") + "</p>"
      : "") +
    (watch?.issue
      ? "<p class='warn'>" +
        T("Сравнение пропущено", "Comparison skipped") +
        " · " +
        esc(watch.issue) +
        "</p>"
      : "") +
    (watch?.skipped?.length
      ? "<p class='warn'>" +
        T("Неполные профили", "Incomplete profiles") +
        " · " +
        esc(profileList(watch.skipped)) +
        "</p>"
      : "") +
    (watch?.initialized?.length
      ? "<p>" +
        T("Начато наблюдение", "Monitoring started") +
        " · " +
        esc(profileList(watch.initialized)) +
        "</p>"
      : "") +
    (data.dropped
      ? "<p>" +
        T(
          "Старые записи за пределами истории",
          "Older records outside retention",
        ) +
        " · " +
        esc(data.dropped) +
        "</p>"
      : "") +
    (!data.events.length
      ? "<p>" +
        T("События пока не зарегистрированы", "No events recorded yet") +
        "</p>"
      : "") +
    data.events
      .map((e, i) => {
        const change =
          e.from && e.to
            ? e.from !== e.to
              ? T("Сборка изменилась", "Build changed")
              : T("Та же сборка", "Same build")
            : T("Сборка неизвестна", "Unknown build");
        return (
          "<details" +
          (!e.acknowledged ? " open" : "") +
          "><summary>" +
          stamp(e.at) +
          " · #" +
          esc(e.profile) +
          " · " +
          change +
          " · " +
          T("Снова активны", "Reactivated") +
          " " +
          e.changes.length +
          "</summary>" +
          "<p>" +
          stamp(e.fromAt) +
          " → " +
          stamp(e.at) +
          "</p><p><code>" +
          esc(e.from || "—") +
          " → " +
          esc(e.to || "—") +
          "</code></p>" +
          e.changes
            .map(
              (c) =>
                "<p>" +
                esc(c.package) +
                " · " +
                esc(stateName(c.before)) +
                " → " +
                esc(stateName("Enabled")) +
                "</p>",
            )
            .join("") +
          (e.acknowledged
            ? "<small>" + T("Прочитано", "Read") + "</small>"
            : btn(
                "x:reactivation_history:ack:" + i,
                T("Отметить прочитанным", "Mark as read"),
                "outline",
                "",
                busy,
              )) +
          "</details>"
        );
      })
      .join("")
  );
}
