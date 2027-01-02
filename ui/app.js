"use strict";
const $ = (q) => document.querySelector(q),
  invoke = window.__TAURI__.core.invoke;
const file = (op, value = "") => invoke("files", { op, value });
const preferences = openPreferences(() => localStorage);
const { pref, save } = preferences;
// Display preferences never grant a device policy or change the profile scope.
const layouts = ["simple", "advanced", "expert"];
const layout = () => layouts.includes(pref.interfaceMode) ? pref.interfaceMode : "simple";
const simple = () => layout() === "simple";
function setLanguage(language) {
  pref.autoLanguage = language === "auto";
  let locale = language;
  if (pref.autoLanguage) {
    try { locale = systemLanguage(globalThis.navigator?.language); }
    catch { locale = "en"; }
  }
  pref.locale = locale;
  // Older builds and bilingual package sources still use this flag.
  pref.en = locale !== "ru";
}
setLanguage(pref.autoLanguage ? "auto" : pref.locale ??
  (typeof pref.en === "boolean" ? pref.en ? "en" : "ru" : "auto"));
function appearance(id, value) {
  if (id === "interfaceMode") {
    if (!layouts.includes(value)) throw "Invalid interface mode";
    pref.interfaceMode = value;
  } else {
    if (value !== "auto" && !Object.hasOwn(languages,value)) throw "Invalid language";
    setLanguage(value);
    refresh();
  }
  save();
}
function viewSelectors() {
  const view = T("Вид", "View");
  return '<label class="modeChoice">'+view+
    select("interfaceMode", [["simple",T("Простой","Simple")],["advanced",T("Расширенный","Advanced")],
      ["expert",T("Экспертный","Expert")]],layout(),view)+'</label>'+
    select("language",[["auto",T("Авто","Auto")+" · "+pref.locale.toUpperCase()],...Object.entries(languages)],
      pref.autoLanguage ? "auto" : pref.locale,T("Язык","Language"));
}
function quickFilter(page) {
  if (!d || !user) throw "Sync first";
  reset();
  if (page === "recommendations") risk = "@review";
  if (page === "disabled") state = "Disabled";
  if (page === "removed") state = "Uninstalled";
  tab = 0;
  focus = "";
}
const quickPages = ["all_apps","recommendations","disabled","removed"];
function quickCounts() {
  const visible = rows.filter(matchesFavorites);
  const counts = [visible.length,0,0,0];
  for (const r of visible) {
    if (r.s === "Disabled") counts[2]++;
    if (r.s === "Uninstalled") counts[3]++;
    if (r.s === "Enabled" && assess(r).review) counts[1]++;
  }
  return counts;
}
function simpleDashboard() {
  const chosen = category || (risk && state) ? -1 : risk === "@review" ? 1 : risk ? -1 :
    state === "Disabled" ? 2 : state === "Uninstalled" ? 3 : state ? -1 : 0;
  const labels = [T("Все","All"),T("Найти лишнее","Find apps to review"),T("Отключённые","Disabled"),T("Удалённые","Removed")];
  const counts = quickCounts();
  const accessText = {
    read:T("Только просмотр. В мастере можно разрешить одно действие.","Read only. You can approve one action in the wizard."),
    safe:T("Можно отключать и возвращать приложения. Мастер отдельно спросит об удалении.","You can disable and restore apps. The wizard asks separately before removal."),
    advanced:T("Удаление действует для выбранных профилей. Возможна потеря данных.","Removal affects selected profiles. App data may be lost."),
    expert:T("Экспертный доступ включён. Проверьте профиль и последствия.","Expert access is active. Check the profile and impact.")
  };
  const unavailable=stale||user.cached||user.id===null||!!user.issues.length;
  return '<section class="guide"><div><strong>'+T("Очистка телефона","Phone cleanup")+' · '+esc(model())+'</strong><p>'+
    accessText[access()]+(opts().view?.favorites ? T(' Только избранные.',' Favorites only.') : '')+(opts().all ? ' <b class="warn">'+T("Выбраны все профили","All profiles selected")+'</b>' : '')+
    '</p>'+(unavailable?'<small class="warn">'+adviceLabel("incomplete")+'</small>':"")+'</div>'+
    '<div class="row">'+btn("cleanupGuide",T("Подобрать приложения","Personalize cleanup"),"primary","",busy||unavailable)+
    btn("privacyHome",regTitle(),"outline","",busy)+
    (completedWatch&&completedWatch.scan===d&&completedWatch.profile===user?btn("watchResult",regText("Результат наблюдения","Observation result","观察结果"),"outline","",busy):"")+
    btn("recoveryHome",T("Восстановление","Recovery")+(typeof recoveryBadge==="function"?recoveryBadge():""),"outline","",busy)+
    (access()!=="read"?btn("x:policy:read",T("Только чтение","Read only"),"outline","",busy):"")+'</div></section>'+
    '<div class="quick">'+labels.map((label,i)=>'<button data-do="quick:'+quickPages[i]+'" aria-pressed="'+(i===chosen)+'">'+
      label+' <b>'+counts[i]+'</b></button>').join("")+'</div>'+
    (chosen===1 && (stale || user.cached || user.issues.length || profileGeneration(d,user.id)===null || d.roleIssues?.[user.id]?.length !== 0)
      ? '<small class="reviewNote warn">'+esc(adviceLabel("incomplete"))+'</small>' : chosen===1?'<small class="reviewNote">'+T("По каталогу и известным зависимостям. Проверьте назначение перед отключением.",
    "Based on catalog and known dependencies. Check each app before disabling.")+'</small>':"");
}
function rating(r) {
  if (packageRole(r.p)) return T("Защищено","Protected");
  if (r.unsafe) return T("Высокий риск","High risk");
  return adviceLabel(assess(r).decision);
}
function simpleCard(r) {
  const info=assess(r);
  return btn("close",T("Закрыть","Close"),"push")+
    '<div class="appCard"><small>'+esc(stateName(r.s))+' · '+esc(rating(r))+'</small><h2>'+esc(r.name||r.p)+'</h2>'+
    (r.name?'<code>'+esc(r.p)+'</code>':"")+advicePanel(info)+registryLink(r.p)+
    (r.s==="Uninstalled"?'<p>'+T("Попробуйте «Вернуть». Если система не сохранила пакет, проверьте архив APK.","Try Restore. If the package is missing, check your APK archive.")+'</p>':
     r.s==="Disabled"?'<p>'+T("Приложение уже отключено. Чтобы снова включить его, выберите «Вернуть».","Already disabled. Choose Restore to enable it again.")+'</p>':"")+
    '<div class="row">'+buttons([r],"single")+'</div>'+
    (access()==="read"&&["Disabled","Uninstalled"].includes(r.s)?
      btn("x:policy:safe",T("Разрешить отключение и возврат на устройстве","Allow disable and restore on this device"),"outline","",busy||stale||user.cached):"")+
    btn("x:metadata",T("Загрузить значок и имя","Load icon and name"),"outline","",busy||stale)+
    btn("x:predict_impact",T("Последствия удаления","Removal impact"),"outline","",busy||stale)+
    (r.s==="Uninstalled"?btn("x:archive_versions",T("Архив APK","APK archive"),"outline","",busy||stale):"")+
    btn("showAdvanced",T("Подробнее о пакете","Package details"),"accent")+'</div>';
}

function preferencesNotice() {
  if (preferences.state === "memory")
    return T("Настройки действуют только до закрытия приложения. Не удалось сохранить изменения. Проверьте локальное хранилище.",
      "Settings apply only to this session. Changes could not be saved. Check local storage.");
  if (preferences.state === "recovered")
    return T("Повреждённые настройки восстановлены. Исходная запись сохранена локально в settings.recovery. Проверьте параметры перед применением.",
      "Damaged settings were repaired. The original is saved locally in settings.recovery. Review your settings before applying changes.");
  return "";
}
const T = (ru, en) => !pref.en ? ru : translations[pref.locale]?.[en] ?? en,
  esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (x) => "&#" + x.charCodeAt(0) + ";");
const icon = (k) =>
  '<svg viewBox="0 0 24 24"><path d="' + paths[k] + '"/></svg>';
paths.phone =
  "M7 2H17Q19 2 19 4V20Q19 22 17 22H7Q5 22 5 20V4Q5 2 7 2M10 19H14M8 11L11 14L16 8";
const btn = (id, label, style = "", ico = "", disabled = false) =>
  `<button data-do="${id}" class="${style}" ${disabled ? "disabled" : ""}>${ico ? icon(ico) : ""}${esc(label)}</button>`;
const select = (id, items, val, label = "") =>
  `<select${label ? ' aria-label="' + esc(label) + '"' : ""} id="${id}">${items.map(([v, k]) => `<option value="${esc(v)}" ${String(val) === String(v) ? "selected" : ""}>${esc(k)}</option>`).join("")}</select>`;
const box = (id, label, on) =>
  `<label><input type="checkbox" id="${id}" ${on ? "checked" : ""}>${esc(label)}</label>`;
let serial = "",
  devices = [],
  adb = "",
  d = null,
  user = null,
  busy = false,
  stale = false,
  op = 0,
  phase = "",
  transferProgress = null,
  tab = 0,
  cats = [],
  selected = new Set(),
  focus = "",
  rows = [],
  filtered = [],
  query = "",
  category = "",
  risk = "",
  state = "",
  timer,
  latest = "",
  releasePlan = null,
  releaseRequest = 0,
  installing = false,
  stop = false,
  offset = 0,
  cursor = 0,
  events = [],
  historyRows = [],
  waiting = false;
const opts = () => (pref["device:" + serial] ??= { disable: true });
const stateName = (s) =>
  ({
    Enabled: T("Активно", "Enabled"),
    Disabled: T("Отключено", "Disabled"),
    Uninstalled: T("Удалено", "Uninstalled"),
    Unknown: T("Неизвестно", "Unknown"),
  })[s] || s;
function toast(s) {
  if (!s || s === "cancelled") return;
  let el = $("#toast");
  el.textContent = translations[pref.locale]?.[String(s)] ?? String(s);
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), 7500);
}
function confirmPlan(text, ok = T("Подтвердить", "Confirm"), stage = "confirm", back = false) {
  const m = $("dialog"),
    owner = mcpActive,
    device = serial,
    scan = d,
    profile = user?.id,
    generation = profileGeneration(d, profile),
    operation = op;
  // close() clears open before the browser delivers the close event.
  if (busy && stop)
    return owner === null
      ? Promise.resolve(false)
      : Promise.reject("cancelled");
  if (m.open || m.onclose)
    return owner === null ? Promise.resolve(false) : Promise.reject("busy");
  if (owner !== null)
    text =
      "MCP · " +
      T("Запрос от внешнего клиента", "External client request") +
      "\n" +
      text;
  const details = m.querySelector("section");
  details.innerHTML = '<pre id="confirmText">' + esc(text) + "</pre>";
  details.tabIndex = 0;
  details.setAttribute("aria-label", T("План действия", "Action plan"));
  $("#actions").innerHTML =
    btn("no", T("Отмена", "Cancel"), "outline") + (back ? btn("wizardBack",T("Назад","Back"),"outline") : "") + btn("yes", ok, "primary");
  if (stage.startsWith("wizard") || stage === "guardedRemove") {
    const title = document.createElement("h3");
    title.className = "wizardTitle";
    title.textContent = T("Безопасное удаление","Safe removal") + " · " +
      ({wizardTarget:"1",wizardRisk:"2",wizardBackup:"3",guardedRemove:"4"})[stage] +
      (stage === "guardedRemove" ? " / 4" : "");
    details.prepend(title);
  }
  m.returnValue = "";
  m.setAttribute("aria-label", T("Подтверждение действия", "Confirm action"));
  m.setAttribute("aria-describedby", "confirmText");
  m.querySelector("button").autofocus = true;
  m.showModal();
  details.scrollTop = 0;
  m.confirmOwner = owner;
  m.confirmStage = stage;
  m.querySelector("button").focus();
  return new Promise((resolve, reject) => {
    m.onclose = () => {
      m.onclose = null;
      delete m.confirmOwner;
      delete m.confirmStage;
      if (scan === d && device === serial && profile === user?.id &&
          generation !== profileGeneration(d, profile)) {
        stale = true;
        if (!busy) render();
        reject("Android profile was replaced");
        return;
      }
      const accepted =
        (m.returnValue === "yes" || (back && m.returnValue === "wizardBack")) &&
        owner === mcpActive &&
        device === serial &&
        scan === d &&
        profile === user?.id &&
        operation === op &&
        !(busy && stop);
      if (owner !== null && !accepted) reject("cancelled");
      else resolve(accepted && m.returnValue === "wizardBack" ? "back" : accepted);
    };
  });
}
function run(kind, extra = {}) {
  if (stop) throw "cancelled";
  return invoke("run", { id: ++op, serial, job: { kind, ...extra } });
}
const targetDrift = (error) =>
  /Android profile was replaced|Missing profile identity|Firmware changed|Active user changed or unavailable|Device mismatch|Cannot recheck backup target/i.test(String(error));
async function task(fn) {
  if (busy || installing) return;
  busy = true;
  stop = false;
  phase = T("Чтение…", "Reading…");
  render();
  try {
    return await fn();
  } catch (e) {
    if (d && (targetDrift(e) || /offline|timeout|stale|unauthorized|transport/i.test(String(e))))
      stale = true;
    phase = String(e) === "INSTALL_FAILED_INSUFFICIENT_STORAGE"
      ? T(
          "Android не хватает места для установки. Освободите место на устройстве и повторите проверку архива.",
          "Android lacks space for installation. Free up device storage and verify the archive again.",
        )
      : String(e);
    if (typeof e === "string" && e.startsWith('{"mode":"privacy_group_error"')) {
      report = e;
      tab = 5;
      phase = T("Группа прервана. Проверьте отчёт.", "Group interrupted. Review the report.");
    }
    if(pref.en&&Object.hasOwn(translations[pref.locale]??{},phase))phase=translations[pref.locale][phase];
    toast(phase);
    if (mcpActive !== null) throw e;
  } finally {
    busy = false;
    transferProgress = null;
    waiting = false;
    render();
  }
}
const model = () => d?.props["ro.product.model"] || "?";
const status = () => devices.find((x) => x[0] === serial)?.[1];
const available = () =>
  d?.users.filter((u) => u.id !== null && !u.issues.length) || [];
const scope = () => (opts().all ? available() : [user].filter(Boolean));
const info = (p) =>
  cats.flatMap((c) =>
    c.conflicts?.includes(p)
      ? [{ removal: "Conflict", source: c.format }]
      : Object.hasOwn(c.data, p)
        ? [{ ...c.data[p], source: c.format }]
        : [],
  );
function row([p, s]) {
  let a = info(p),
    metadata=cachedMedia(p),
    r = new Set(a.map((x) => x.removal || "Unlisted"));
  return {
    p,
    s,
    a,
    name:
      (pref.en ? null : metadata?.ru) ||
      metadata?.label ||
      localizedKnowledge(localInfo(p)[pref.en ? 1 : 0]) ||
      (typeof a[0]?.name === "string" ? a[0].name : ""),
    cat: a[0]?.list || "Unlisted",
    risk: r.size > 1 ? "Conflict" : a[0]?.removal || "Unlisted",
    unsafe:
      r.size > 1 ||
      a.some(
        (x) =>
          ["Conflict", "Expert"].includes(x.removal) ||
          x.removal?.toLowerCase() === "unsafe",
      ),
  };
}
function refresh() {
  updateConsumers(cats);
  searchBytes=0;
  searchIndex=new WeakMap();
  rows = Object.entries(user?.rows || {})
    .map(row)
    .sort((a, b) => {
      for (let k of [
        opts().view?.sort || "p",
        opts().view?.secondary || "p",
        "p",
      ]) {
        let v = String(a[k]).localeCompare(String(b[k]));
        if (v) return v;
      }
      return 0;
    });
}
function reset() {
  query = category = risk = state = "";
  offset = cursor = 0;
}
function changeDevice(v) {
  report = "";
  serial = v;
  d = user = null;
  selected.clear();
  focus = "";
  reset();
  refresh();
  stale = false;
}
async function sync(wait = false) {
  invalidateKnowledgeComparison();
  let count = 0;
  waiting = wait;
  do {
    const a = await run("List");
    devices = a.devices;
    adb = [a.version, a.path].filter(Boolean).join("\n");
    if (!serial)
      changeDevice(
        devices.find((x) => x[1] === "device")?.[0] || devices[0]?.[0] || "",
      );
    if (!wait || status() === "device") break;
    phase = ++count + " / 120 · " + T("Ожидание", "Waiting");
    footer();
    await new Promise((r) => setTimeout(r, 500));
  } while (count < 120 && !stop);
  if (status() !== "device") {
    stale = !!d;
    return;
  }
  stale = !!d;
  const next = await run("Scan");
  if (stop) return;
  let prev = user;
  const retained = prev && sameProfile(d, next, prev.id);
  for (const u of next.users) {
    const saved = d?.users.find((x) => x.id === u.id);
    if (
      u.issues.length &&
      saved &&
      sameProfile(d, next, u.id) &&
      (!saved.issues.length || saved.cached) &&
      Object.keys(saved.rows).length
    ) {
      u.rows = saved.rows;
      u.cached = true;
    }
  }
  d = next;
  mediaMisses.clear();
  opts().expert = access() === "expert";
  if (access() === "safe") opts().disable = true;
  user =
    d.users.find(
      (u) =>
        u.id === (prev?.id ?? opts().profile) && (prev || !u.issues.length),
    ) ||
    available().find((u) => u.id === d.current) ||
    available()[0] ||
    d.users[0];
  if (prev && (!retained || prev.id !== user.id)) {
    selected.clear();
    focus = "";
  }
  stale = false;
  const fingerprint = buildInfo(d).fingerprint;
  const from = firmwareValue(opts().build);
  if (fingerprint && from && from !== fingerprint) {
    const baseline =
      !user.issues.length &&
      !user.cached &&
      (await otaBaseline(
        await file("snapshots", serial),
        from,
        user.id,
        d,
        saved,
        () => stop,
      ));
    if (baseline) {
      const { id, old } = baseline;
      d.ota = {
        ...otaComparison(
          old,
          d,
          user.id,
          snapshotRows(old),
          user.rows,
          community,
        ),
        id,
        from,
        to: fingerprint,
      };
      toast(
        T(
          "Сборка изменилась. Изменений пакетов: ",
          "Build changed. Package changes: ",
        ) + d.ota.changes.length,
      );
    } else {
      d.ota = {
        from,
        to: fingerprint,
        profile: user.id,
        changes: null,
        baselineMissing: true,
      };
      toast(
        T(
          "Сборка изменилась. Нет полного снимка предыдущей сборки.",
          "Build changed. No complete snapshot of the previous build.",
        ),
      );
    }
  }
  if (fingerprint) {
    opts().build = fingerprint;
    save();
  }
  refresh();
  selected = new Set(rows.filter((r) => selected.has(r.p)).map((r) => r.p));
  if(typeof updateRecoveryBadge==="function")await updateRecoveryBadge();
  if (user.issues.length)
    toast(
      T(
        "Чтение неполное. Подробности в журнале.",
        "Partial inventory. See log.",
      ),
    );
  if (opts().auto && !stale)
    try {
      importTxt(await file("auto", serial));
    } catch (e) {
      toast(e);
    }
}
function importTxt(data) {
  let a = new Set(
      data
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
    missing = [];
  selected.clear();
  for (const x of a)
    if (
      Object.hasOwn(user.rows, x) &&
      !row([x, user.rows[x]]).unsafe &&
      !assess(row([x, user.rows[x]])).role
    )
      selected.add(x);
    else missing.push(x);
  toast(
    T("Выбрано ", "Selected ") +
      selected.size +
      T(" · пропущены (включая Unsafe) ", " · skipped (including Unsafe) ") +
      missing.length +
      "\n" +
      missing.slice(0, 10).join("\n"),
  );
  return missing;
}
const exportedSelection = () => [...selected].join("\r\n");
function diagnosticReport() {
  return shareableDiagnostics("3.0.0", adb, d, events, serial);
}
function render() {
  document.body.dataset.layout = layout();
  let v = opts().view || {};
  for (let key of ["compact", "hideRisk", "hideCategory"])
    document.body.classList.toggle(key, !!v[key]);
  for (let [key, def] of Object.entries({
    nameWidth: 0,
    groupWidth: 99,
    riskWidth: 106,
    checkWidth: 26,
  }))
    document.body.style.setProperty(
      "--" + key,
      key === "nameWidth" && !v[key]
        ? "1fr"
        : Math.min(1200, Math.max(24, v[key] || def)) + "px",
    );
  document.body.style.setProperty(
    "--status",
    Math.max(84, Math.min(240, v.width || 128)) + "px",
  );
  document.body.classList.toggle("light", !!pref.light);
  document.documentElement.lang = pref.en ? (pref.locale === "ru" ? "en" : pref.locale) : "ru";
  $(".skipMain").textContent = T("К содержимому", "Skip to content");
  $("main").setAttribute("aria-busy", String(busy));
  const nav = $("nav");
  nav.setAttribute("aria-label", T("Разделы", "Sections"));
  nav.innerHTML =
    `<div class="brand">${icon("phone")}CheKakDroidTrim</div>` +
    [
      T("Приложения", "Apps"),
      T("Снимки", "Snapshots"),
      T("Журнал", "Log"),
      T("Настройки", "Settings"),
      T("О программе", "About"),
      T("Центр", "Center") +
        (d?.reactivation?.unread ? " · " + d.reactivation.unread : ""),
    ]
      .map((x, i) =>
        btn(
          "tab" + i,
          i === 3 && preferences.state ? "⚠ " + x : x,
          i === tab ? "on" : "",
          ["grid", "book", "list", "tool", "code", "phone"][i],
        ),
      )
      .join("") +
    btn("registry",regTitle(),"outline","",busy) +
    btn("demo",T("Демонстрация","Demo"),"outline","",busy) +
    viewSelectors() +
    (simple() ? "" : btn("store", "CheKakStore ↗", "accent push")) +
    btn("version", "v3.0.0", simple() ? "muted push" : "muted") +
    (latest && !pref.manual && releasePlan?.channel === "stable"
      ? btn("install", T("Обновить ", "Update ") + latest, "primary")
      : "");
  const current = nav.querySelector(".on");
  current.setAttribute("aria-current", "page");
  const live = $("#announcements");
  const message = busy ? phase : current.textContent.trim();
  if (live.textContent !== message) live.textContent = message;
  $("main").setAttribute("aria-label", current.textContent.trim());
  $("header").innerHTML =
    select(
      "device",
      devices
        .concat(serial && !status() ? [[serial, "offline"]] : [])
        .map(([v, s]) => [v, v + " · " + s])
        .concat(!serial ? [["", T("Нет устройства", "No device")]] : []),
      serial,
    ) +
    (d
      ? `<strong>${esc(model())}</strong>${btn("tab5", modeNames()[modes.indexOf(access())], "accent")}<small>Android ${esc(d.props["ro.build.version.release"])} · API ${d.sdk || "?"}</small>` +
        select(
          "profile",
          d.users.map((u) => [
            u.id,
            `#${u.id ?? "?"} ${u.name} ${u.work ? T("Рабочий", "Work") : ""} ${u.issues.length ? "⚠" : ""}`,
          ]),
          user.id,
        ) +
        box(
          "all",
          T("Все доступные", "All available") + " (" + available().length + ")",
          opts().all,
        )
      : "") +
    btn("sync", T("Синхронизация", "Sync"), "primary push", "sync", busy);
  $("#device").setAttribute("aria-label", T("Устройство", "Device"));
  $("#profile")?.setAttribute("aria-label", T("Профиль", "Profile"));
  $("header")
    .querySelectorAll("select,input")
    .forEach((e) => (e.disabled = busy));
  let m = $("main");
  if (tab) m.innerHTML = '<div class="page">' + page() + "</div>";
  else if (!d) {
    let msg = !adb
      ? T(
          "ADB не найден. Выберите adb в настройках.",
          "ADB missing. Choose adb in Settings.",
        )
      : status() === "unauthorized"
        ? T(
            "Разблокируйте телефон и подтвердите запрос отладки по USB.",
            "Unlock the phone and authorize USB debugging.",
          )
        : status() === "offline"
          ? T(
              "Устройство offline. Переподключите кабель.",
              "Device offline. Reconnect the cable.",
            )
          : T(
              "Включите отладку по USB. Проверьте кабель передачи данных, драйвер и путь к ADB в настройках.",
              "Enable USB debugging. Check the data cable, driver and ADB path in Settings.",
            );
    m.innerHTML = `<div class="empty">${icon("phone")}<h1>${busy ? T("Поиск устройства…", "Looking for devices…") : esc(status() || T("Подключите устройство", "Connect a device"))}</h1><p>${msg}</p>${simple() && !busy ? "<p>"+T("1. Включите отладку по USB в параметрах разработчика.<br>2. Подключите телефон кабелем для передачи данных.<br>3. Разблокируйте экран и разрешите отладку для этого компьютера.","1. Enable USB debugging in Developer options.<br>2. Connect your phone using a data cable.<br>3. Unlock the screen and authorize this computer.")+"</p>" : ""}<div class="row">${btn("wait", T("Ждать подключения", "Wait for connection"), "primary grow", "", busy) + btn("tab3", T("Настройки", "Settings"), "outline grow")}</div></div>`;
    if(simple()&&!busy){
      const help=document.createElement("details");
      help.className="connectionHelp";
      help.innerHTML='<summary>'+T("Телефон не подключается?","Having trouble connecting?")+'</summary><ol>'+
        [T("В сведениях о телефоне нажмите семь раз на номер сборки. На некоторых устройствах выберите версию оболочки.",
           "In About phone, tap Build number seven times. Some devices use the system software version instead."),
         T("В параметрах разработчика включите отладку по USB. Пробуйте кабель передачи данных и прямой порт компьютера.",
           "Enable USB debugging in Developer options. Try a data cable and a direct USB port on the computer."),
         T("Разрешайте отладку только на доверенном компьютере. Закройте другие программы управления телефоном и повторите синхронизацию.",
           "Only authorize a trusted computer. Close other device management tools and sync again."),
         T("Если ADB не найден, укажите путь к нему в настройках. В Windows проверьте драйвер устройства.",
           "If ADB is missing, choose its location in Settings. On Windows check the device driver.")].map(s=>'<li>'+s+'</li>').join("")+'</ol>';
      m.querySelector(".empty").append(help);
    }
  } else table();
  footer();
}
function can(r, to) {
  return (
    !stale &&
    (to === "Enabled" || !assess(r).role) &&
    access() !== "read" &&
    !user.cached &&
    d?.sdk >= 19 &&
    !(to === "Disabled" && d.sdk < 23) &&
    (!r.unsafe ||
      (access() === "expert" && opts().expert) ||
      to === "Enabled") &&
    scope().some(
      (u) =>
        u.id !== null &&
        !u.issues.length &&
        u.rows[r.p] &&
        u.rows[r.p] !== "Unknown" &&
        u.rows[r.p] !== to,
    )
  );
}
function buttons(a, prefix, hidden = 0) {
  const guide = btn(prefix+"Wizard",T("Мастер удаления","Removal wizard"),simple()?"primary":"outline","",
    busy || stale || hidden || !a.length || user?.cached || user?.issues.length || a.some(r=>r.s!=="Enabled"));
  if (simple()) return guide + [
    ["Disabled", T("Отключить", "Disable")],
    ["Uninstalled", T("Удалить", "Remove")],
    ["Enabled", T("Вернуть", "Restore")],
  ].map(([to,label]) => {
    const allowed = !(to === "Uninstalled" && access() === "safe") &&
      !hidden && a.length && a.every(r => can(r,to) &&
        !(r.s === "Uninstalled" && to === "Disabled"));
    return btn(prefix + to,label,"outline","",busy || !allowed);
  }).join("");
  return guide + [
    [
      opts().disable ? "Disabled" : "Uninstalled",
      opts().disable ? T("Отключить", "Disable") : T("Удалить", "Remove"),
    ],
    ["Enabled", T("Вернуть", "Restore")],
  ]
    .map(([to, k]) => {
      let n = a.filter((r) => can(r, to)).length;
      return btn(prefix + to, k + " · " + n, "outline", "", busy || !n);
    })
    .join("");
}
function footer() {
  let a = rows.filter((r) => selected.has(r.p)),
    hidden = a.length - filtered.filter((r) => selected.has(r.p)).length;
  const check = $("#check");
  if (check) {
    const any = a.length > hidden;
    const pending = filtered.some((r) => !selected.has(r.p) && bulkEligible(r));
    check.checked = any && !pending;
    check.indeterminate = any && pending;
    check.disabled = !any && !pending;
    if (check.checked)
      check.setAttribute("aria-label", T("Снять выделение по фильтру", "Clear filtered selection"));
    else
      check.setAttribute("aria-label", T("Выбрать доступные строки по фильтру", "Select eligible filtered rows"));
  }
  $("footer").innerHTML = busy
    ? `<span id="phase" role="status">${esc(phase)}</span>` +
      btn("cancel", T("Остановить", "Stop"), "outline push")
    : (stale || user?.cached
        ? `<b class="warn">${T("Данные устарели", "Stale data")} · ${esc(status() || "offline")}</b>`
        : "") +
      (tab || !d
        ? esc(adb.split("\n")[0] || phase)
        : `<span>${T("Выбрано", "Selected")} ${a.length} · ${T("скрыто", "hidden")} ${hidden}</span>` +
          btn(
            "clear",
            T("Снять выбор", "Clear selection"),
            "muted",
            "",
            !a.length,
          ) +
          btn("txt", T("Импорт TXT", "Import TXT"), "push") +
          btn("export", T("Экспорт", "Export"), "", "", !a.length) +
          buttons(a, "batch", hidden));
  $("footer").insertAdjacentHTML(
    "beforeend",
    btn("sessionTasks", T("Задачи", "Tasks"), "accent"),
  );
  updateSessionPanel();
}
function restrictions() {
  const issues = d.users
    .filter((u) => u.issues.length || u.id === null)
    .map((u) => {
      const reason =
        u.id === null
          ? T("область неизвестна, только чтение", "unknown scope, read only")
          : u.issues.some((e) => e.endsWith("denied"))
            ? T("Android запретил доступ ADB", "Android denied ADB access")
            : T("неполное чтение", "partial read");
      return "#" + (u.id ?? "?") + " · " + reason;
    });
  return issues.length
    ? '<div class="row warn">⚠ ' +
        esc(issues.join(" · ")) +
        btn("tab2", T("Диагностика", "Diagnostics"), "accent") +
        "</div>"
    : "";
}
function table() {
  const values = (k) =>
    [...new Set(rows.map((r) => r[k]))]
      .sort()
      .map((v) => [v, k === "s" ? stateName(v) : translations[pref.locale]?.[v] ?? v]);
  $("main").innerHTML =
    `<div class="work"><div class="list">${simple()?simpleDashboard():""}<div class="tools"><input type="search" class="grow" id="query" aria-label="${T("Поиск по ID или имени", "Find ID or name")}" placeholder="${T("Поиск по ID или имени", "Find ID or name")}" value="${esc(query)}">
${select("state", [["", T("Состояние", "State")], ...values("s")], state)}
${select("category", [["", T("Категория", "Category")], ...values("cat")], category)}
${select("risk", [["", T("Оценка", "Rating")], ...["review","keep","check","unknown","inactive"].map(key=>["@"+key,adviceLabel(key)]), ...values("risk"), ...(!rows.some((r) => r.risk === "Recommended") ? [["Recommended", "Recommended"]] : [])], risk)}
${btn("uad", T("Как в UAD", "UAD filter"), "outline") + btn("reset", T("Сброс", "Reset"), "accent")}</div>
<div class="row"><strong id="count" role="status"></strong><small>${T("С описанием", "Described")} ${rows.filter((r) => r.a.some((x) => x.description)).length} · ${T("Без каталога", "Unlisted")} ${rows.filter((r) => !r.a.length).length}</small><small class="push" title="${T("Все / установлены / активны / отключены", "Known / installed / enabled / disabled")}">${user.counts.join(" / ")}</small>${btn("retry", T("Перечитать профиль", "Retry profile"), "accent", "", busy || user.id === null)}</div>
${restrictions()}${user.work ? T("⚠ Рабочий профиль", "⚠ Work profile") : ""}${user.issues.length ? '<p class="warn">' + esc(user.issues.join(" · ")) + "</p>" : ""}
<div class="grid head"><input type="checkbox" id="check" aria-label="${T("Выбрать доступные строки по фильтру", "Select eligible filtered rows")}"><span>${T("Системное приложение", "System app")}</span><span>${T("Состояние", "State")}</span><span>${T("Категория", "Category")}</span><span>${T("Оценка", "Rating")}</span></div>
<div id="scroll" tabindex="0" role="listbox" aria-label="${T("Приложения", "Applications")}" aria-multiselectable="true" aria-describedby="listKeys"><div id="space"></div></div>
<small id="listKeys">${T("↑ ↓ Перейти · Пробел Выбрать · Enter Карточка · Esc Закрыть · Ctrl+F Поиск", "↑ ↓ Move · Space Select · Enter Details · Esc Close · Ctrl+F Search")}</small></div><aside hidden></aside></div>`;
  for (const [id, label] of [
    ["state", T("Состояние", "State")],
    ["category", T("Категория", "Category")],
    ["risk", T("Оценка", "Rating")],
  ]) {
    $("#" + id)?.setAttribute("aria-label", label);
  }
  const savedOffset = offset,
    savedCursor = cursor;
  $("#scroll").onscroll = paint;
  filter();
  $("#scroll").scrollTop = savedOffset;
  cursor = savedCursor;
  paint();
  details();
}
function matchesFavorites(r) { return !opts().view?.favorites || opts().view.star?.includes(r.p); }
// Never include these strings in the inventory sent to clients.
let searchBytes=0,searchIndex=new WeakMap();
function searchText(r){
  const cached=searchIndex.get(r);
  if(cached?.name===r.name&&cached)return cached.text;
  const text=(r.p+" "+r.name+" "+JSON.stringify(r.a)+" "+localInfo(r.p).join(" ")).toLowerCase();
  const bytes=text.length*2;
  if(bytes+searchBytes<=12*1024*1024){
    searchBytes+=bytes-(cached?.bytes||0);
    searchIndex.set(r,{name:r.name,text,bytes});
  }
  return text;
}
function filter() {
  const needle=query.toLowerCase();
  const favorites=opts().view?.favorites?new Set(opts().view.star||[]):null;
  filtered = rows.filter(
    (r) =>
      (!state || r.s === state) &&
      (!category || r.cat === category) &&
      (!risk || (risk.startsWith("@") ? assess(r).decision === risk.slice(1) : r.risk === risk)) &&
      (!favorites||favorites.has(r.p)) &&
      (!needle||searchText(r).includes(needle)),
  );
  $("#count").textContent = filtered.length + T(" из ", " of ") + rows.length;
  $("#space").style.height =
    filtered.length * (opts().view?.compact ? 36 : 50) + "px";
  paint();
  footer();
}
function moveCursor(index, keyboard = true) {
  const list = $("#scroll");
  if (!list || !filtered.length) return;
  cursor = Math.max(0, Math.min(filtered.length - 1, index));
  const h = opts().view?.compact ? 36 : 50;
  if (cursor * h < list.scrollTop) list.scrollTop = cursor * h;
  else if ((cursor + 1) * h > list.scrollTop + list.clientHeight)
    list.scrollTop = (cursor + 1) * h - list.clientHeight;
  paint();
  if (!keyboard) return;
  list.focus({ preventScroll: true });
  $("#pkg" + cursor)?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function closeDetails() {
  const opened = filtered.findIndex((row) => row.p === focus);
  focus = "";
  details();
  if (filtered.length) moveCursor(opened < 0 ? cursor : opened);
  else $("#query").focus();
}
// Read one visible base APK at a time after scrolling settles. A sync,
// profile change or foreground operation invalidates pending results.
let mediaReady=false, previewPending=false, previewTimer, noAapt=false;
const mediaMisses=new Set();
function scheduleMedia(first,end){
  clearTimeout(previewTimer);
  const idle=()=>mediaReady&&!noAapt&&!mcpEnabled&&!busy&&!stale&&!tab&&simple()&&
    d&&user&&!user.cached&&!user.issues.length&&Number.isInteger(user.id)&&
    !$("dialog").open&&!document.hidden&&profileGeneration(d,user.id)!==null;
  if(previewPending||!idle())return;
  const scan=d, profile=user;
  previewTimer=setTimeout(async()=>{
    if(!idle()||scan!==d||profile!==user)return;
    const r=filtered.slice(first,end).find(x=>["Enabled","Disabled"].includes(x.s)&&
      !cachedMedia(x.p)&&!mediaMisses.has(mediaKey(x.p)));
    if(!r)return;
    const key=mediaKey(r.p);
    previewPending=true;
    try{
      const v=await invoke("preview_media",{serial,user:user.id,generation:profileGeneration(d,user.id),package:r.p});
      if(scan!==d||profile!==user||!idle()||key!==mediaKey(r.p))return;
      if(!v||v.error)throw Error("No metadata");
      cacheMedia(r.p,v);
      r.name=row([r.p,r.s]).name;
    }catch(e){
      if(String(e)==="No AAPT")noAapt=true;
      else if(!busy&&!/cancelled|busy/.test(String(e))){
        if(mediaMisses.size>=512)mediaMisses.delete(mediaMisses.values().next().value);
        mediaMisses.add(key);
      }
    }finally{
      previewPending=false;
      if(idle())paint();
    }
  },420);
}
function paint() {
  let el = $("#scroll");
  if (!el || !el.clientHeight) return;
  offset = el.scrollTop;
  let height = opts().view?.compact ? 36 : 50;
  let first = Math.max(0, Math.floor(offset / height) - 3),
    end = first + Math.ceil(el.clientHeight / height) + 7;
  if (filtered.length) {
    const top = Math.ceil(offset / height);
    const bottom = Math.floor((offset + el.clientHeight) / height) - 1;
    cursor = Math.min(
      filtered.length - 1,
      Math.max(top, Math.min(cursor, bottom)),
    );
  } else cursor = 0;
  $("#space").innerHTML = filtered.length
    ? filtered
        .slice(first, end)
        .map(
          (r, i) =>
            `<div role="option" aria-selected="${selected.has(r.p)}" aria-posinset="${first + i + 1}" aria-setsize="${filtered.length}" aria-label="${esc([r.name, r.p, stateName(r.s), r.cat, r.risk].filter(Boolean).join(" · "))}" id="pkg${first + i}" data-i="${first + i}" class="grid item ${cursor === first + i ? "cursor" : ""} ${focus === r.p ? "on" : ""}" style="top:${(first + i) * height}px"><input tabindex="-1" aria-hidden="true" type="checkbox" ${selected.has(r.p) ? "checked" : ""}><b title="${esc(r.p)}">${cachedMedia(r.p)?.icon ? '<img class="apk" src="' + esc(cachedMedia(r.p).icon) + '">' : ""}${opts().view?.star?.includes(r.p) ? "★ " : ""}${r.name ? esc(r.name) + "<br><small>" + esc(r.p) + "</small>" : esc(r.p)}</b><span class="${r.s}">${{ Enabled: "●", Disabled: "Ⅱ", Unknown: "?", Uninstalled: "−" }[r.s]} ${stateName(r.s)}</span><span>${esc(translations[pref.locale]?.[r.cat] ?? r.cat)}</span><span class="${r.unsafe ? "warn" : "muted"}">${esc(simple() ? rating(r) : translations[pref.locale]?.[r.risk] ?? r.risk)}</span></div>`,
        )
        .join("")
    : `<div class="empty">${T("Нет строк. Сбросьте фильтры или проверьте журнал.", "No rows. Reset filters or check the log.")}</div>`;
  if (filtered.length) el.setAttribute("aria-activedescendant", "pkg" + cursor);
  else el.removeAttribute("aria-activedescendant");
  scheduleMedia(Math.floor(offset/height),Math.ceil((offset+el.clientHeight)/height));
}
function details() {
  let r = rows.find((x) => x.p === focus),
    el = $("aside");
  el.hidden = !r;
  el.setAttribute("aria-label", focus);
  if (!r) return;
  if (simple()) { el.innerHTML = simpleCard(r); return; }
  el.innerHTML =
    btn("close", T("Закрыть", "Close"), "push") +
    btn(
      "x:archive_versions",
      T("Версии APK", "APK versions"),
      "outline",
      "",
      busy || stale,
    ) +
    btn(
      "x:verify_apk",
      T("Проверить копию APK", "Verify APK backup"),
      "outline",
    ) +
    btn(
      "inspect",
      T("Сверить с Android", "Check Android flags"),
      "accent",
      "",
      busy || user.id === null || stale,
    ) +
    `<h3>${esc(r.p)}</h3><p>${esc(translations[pref.locale]?.[r.risk] ?? r.risk)} · ${stateName(r.s)}</p>` +
    "<p>" +
    esc(assess(r).flags.join(" · ")) +
    "</p>" +
    advicePanel(assess(r)) + registryLink(r.p) +
    knowledgeNote(r.p) +
    '<div class="row">' +
    (layout() === "advanced" ? btn("showExpert",T("Инструменты APK и DEX", "APK and DEX tools"),"accent") :
    btn("x:decompile_dex", T("DEX → Java", "DEX → Java"), "accent") +
    btn(
      "x:decompile_dex:quality",
      T("DEX · Качество", "DEX · Quality"),
      "outline",
    ) +
    btn("x:dex_classes", T("Классы DEX", "DEX classes"), "outline") +
    btn("x:dex_sources", T("Исходники", "Sources"), "outline")) +
    btn("x:apk_certificates", T("Подписи APK", "APK signatures"), "outline") +
    btn("x:apk_resources", T("Ресурсы APK", "APK resources"), "outline") +
    btn("x:apk_manifest", T("Манифест", "Manifest"), "outline") +
    btn("x:apk_components", T("Компоненты", "Components"), "outline") +
    btn(
      "x:privacy_report",
      T("Конфиденциальность", "Privacy report"),
      "outline",
    ) +
    btn("x:dex_scan", T("DEX и место", "DEX and space"), "outline") +
    btn("x:package_links:one", T("Связи Android", "Android links"), "outline") +
    btn(
      "x:predict_impact",
      T("Последствия удаления", "Removal impact"),
      "outline",
    ) +
    btn("x:dependency_tree", T("От чего зависит", "Dependencies"), "outline") +
    btn("x:dependency_paths", T("Кто зависит", "Dependents"), "outline") +
    btn("x:graph:one", T("Граф", "Graph"), "outline") +
    (r.s === "Uninstalled"
      ? btn("x:install_apk", T("Из архива", "From archive"), "warn")
      : "") +
    btn("x:view:star", "★", "outline") +
    ["metadata", "permissions", "dependencies", "explain_package"]
      .map((k, i) =>
        btn(
          "x:" + k,
          [
            T("Значок и имя", "Icon and name"),
            T("Разрешения", "Permissions"),
            T("Связи", "Links"),
            T("Описание", "Explain"),
          ][i],
          "outline",
        ),
      )
      .join("") +
    "</div>" +
    (r.a
      .map(
        (x) =>
          `<b>${x.source} · ${esc(x.removal)}</b><p>${esc(typeof x.description === "object" ? x.description?.[pref.locale] || x.description?.[pref.en ? "en" : "ru"] || x.description?.en : x.description)}</p><p>${esc(
            ["dependencies", "neededBy", "labels"]
              .filter((k) => x[k]?.length)
              .map((k) => k + " · " + x[k].join(", "))
              .join("\n"),
          )}</p>`,
      )
      .join("") || T("Нет описания", "No description")) +
    `<p class="warn">${r.unsafe && !opts().expert ? T("Нужен экспертный режим", "Expert mode required") : T("Оценка не гарантирует безопасность. Может потребоваться замена.", "Ratings cannot guarantee safety. A replacement may be required.")}</p><div class="row">${buttons([r], "single")}</div><textarea id="note" placeholder="${T("Личная заметка", "Local note")}">${esc(localStorage["note:" + r.p])}</textarea>`;
}
function transferLabel(e) {
  const name = e.transfer === "import" ? T("Импорт", "Import") : T("Экспорт", "Export");
  const stage = {
    prepare: T("Подготовка", "Preparing"),
    choose: T("Выбор файла", "Choosing file"),
    lock: T("Проверка блокировки", "Checking lock"),
    stage: T("Чтение копии", "Reading backup"),
    open: T("Открытие файла", "Opening file"),
    unlock: T("Проверка пароля", "Unlocking archive"),
    unpack: T("Расшифровка и распаковка", "Decrypting and unpacking"),
    verify: T("Проверка частей APK", "Verifying APK parts"),
    metadata: T("Чтение метаданных", "Reading metadata"),
    store: T("Сохранение в архив", "Saving to archive"),
    encrypt: T("Шифрование и запись", "Encrypting and saving"),
  }[e.stage] || e.stage;
  const status = {
    ok: T("Готово", "Done"),
    failed: T("Ошибка", "Failed"),
    cancelled: T("Отменено", "Cancelled"),
  }[e.status];
  return [name, stage, status, e.ms + T(" мс", " ms")].filter(Boolean).join(" · ");
}
function logLine(v) {
  const e = v.entry;
  if (e.transfer)
    return "<pre>" + esc(new Date(v.time).toLocaleString() + " · " + transferLabel(e)) + "</pre>";
  const head = new Date(v.time).toLocaleString() + " · " + v.serial + " · ";
  if (!e.stage) return "<pre>" + esc(head + JSON.stringify(e)) + "</pre>";
  const reason =
    {
      denied: T("Android отказал в доступе", "Access denied by Android"),
      timeout: T("Время ожидания истекло", "Timed out"),
      unsupported: T("Команда не поддерживается", "Unsupported command"),
      offline: T("Потеряно соединение", "Device disconnected"),
    }[e.status] || e.status;
  const stats = [
    e.ms + " ms",
    T("строк ", "lines ") + e.lines,
    T("код ", "exit ") + e.code,
    reason,
  ].join(" · ");
  return (
    '<div class="entry"><small>' +
    esc(head + stats) +
    '</small><pre class="' +
    (e.status === "ok" ? "" : "warn") +
    '">' +
    esc(e.stage + (e.warning ? "\n" + e.warning : "")) +
    "</pre></div>"
  );
}
function page() {
  const card = (title, body) =>
    `<div class="card"><h3>${title}</h3>${body}</div>`;
  if (tab === 5) return center(card);
  const links =
    btn("logs", T("Папка журналов", "Log folder"), "outline") +
    btn(
      "report",
      T("Отчёт без идентификаторов", "Anonymous report"),
      "outline",
    );
  if (tab === 1)
    return card(
      T("Снимки состояния", "State snapshots"),
      `<p>${T("Сохраняются состояния системных пакетов всех профилей. Для данных приложений нужна отдельная резервная копия. Перед восстановлением проверяются ID и серийный номер каждого изменяемого профиля.", "Saves system package states for all profiles. Back up app data separately. Restore checks the ID and serial number of each affected profile.")}</p><div class="row">${btn("backup", T("Создать снимок", "Save snapshot"), "primary", "", busy || !d || stale) + btn("snapshot", T("Сравнить и восстановить", "Compare and restore"), "outline", "", busy || !d || stale) + btn("backups", T("Папка снимков", "Snapshot folder"))}</div>`,
    );
  if (tab === 2)
    return (
      `<div class="row">${links + btn("tab2", T("Обновить", "Refresh"))}</div>` +
      card(
        T("Диагностика", "Diagnostics"),
        `<pre>${esc(adb + "\n" + JSON.stringify(d?.props, null, 2) + "\n" + (d?.issues || []).join("\n") + "\n" + profiles())}</pre>`,
      ) +
      historyRows
        .filter((v) => !v.serial || !serial || v.serial === serial)
        .map(logLine)
        .join("")
    );
  if (tab === 3)
    return (
      card(
        T("Интерфейс", "Interface"),
        (preferences.state ? '<p role="alert" class="warn">' + esc(preferencesNotice()) + '</p>' : "") +
        box("light", T("Светлая тема", "Light theme"), pref.light) +
          box(
            "manual",
            T("Отключить самообновление", "Disable self-update"),
            pref.manual,
          ),
      ) +
      card(
        T("Версии приложения", "Application releases"),
        '<div class="row">' +
          ["stable", "preview", "rollback"]
            .map((c) =>
              btn(
                "release:" + c,
                releaseLabel(c),
                "outline",
                "",
                busy || installing || pref.manual,
              ),
            )
            .join("") +
          "</div>" +
          (releasePlan && !pref.manual
            ? "<p>" +
              esc(
                releaseLabel(releasePlan.channel) +
                  " · " +
                  releasePlan.tag +
                  " · " +
                  releasePlan.name,
              ) +
              "</p><pre>SHA-256 " +
              esc(releasePlan.sha256) +
              (releasePlan.commit ? "\n" + T("Коммит ", "Commit ") + esc(releasePlan.commit) : "") +
              "</pre>" +
              btn(
                "install",
                T("Запустить установщик", "Launch installer"),
                "primary",
                "",
                busy || installing,
              )
            : ""),
      ) +
      card(
        "Android Debug Bridge",
        `<pre>${esc(adb)}</pre><div class="row">${btn("adb", T("Выбрать ADB", "Choose ADB"), "outline", "", busy) + btn("path", "PATH", "outline", "", busy) + btn("reboot", T("Перезагрузить устройство", "Reboot device"), "warn", "", busy || !d || stale)}</div>`,
      ) +
      (d
        ? card(
            esc(model() + " · " + serial),
            `<pre>${esc(profiles())}</pre>` +
              box(
                "disable",
                T("Отключать вместо удаления", "Disable instead of removing"),
                opts().disable,
              ) +
              box(
                "archive",
                T(
                  "Сохранить APK перед удалением",
                  "Archive APKs before removal",
                ),
                opts().archive,
              ) +
              box(
                "force",
                T(
                  "Останавливать после отключения",
                  "Force stop after disabling",
                ),
                opts().force,
              ) +
              box(
                "wipe",
                T(
                  "Предлагать очистку данных после отключения",
                  "Offer data wipe after disable",
                ),
                opts().wipe,
              ) +
              (d.sdk && d.sdk < 23
                ? box(
                    "legacyClear",
                    T(
                      "Старые версии Android · предложить очистку при скрытии или блокировке, на API 19–20 также при разблокировке",
                      "Legacy Android · offer wipe on hide or block and on unblock for API 19–20",
                    ),
                    opts().legacyClear,
                  )
                : "") +
              btn(
                "tab5",
                T("Режим доступа", "Access mode") +
                  " · " +
                  modeNames()[modes.indexOf(access())],
                "accent",
              ) +
              box(
                "auto",
                T(
                  "Выделять из последнего TXT при синхронизации",
                  "Select from last TXT at sync",
                ),
                opts().auto,
              ),
          )
        : "") +
      card(
        T("Каталоги", "Catalogs"),
        `<div class="row">${btn("catalog", T("Импорт JSON", "Import JSON"), "outline") + btn("UAD", "↓ UAD") + btn("NG", "↓ UAD NG")}</div>` +
          cats
            .map(
              (c) =>
                `<pre>${esc([c.format, Object.keys(c.data).length, new Date(c.time).toLocaleString(), c.source, c.hash, T("Объединено ", "Merged ") + (c.merged || 0), T("Отклонено ", "Rejected ") + c.rejected.length, ...c.rejected].join("\n"))}</pre>`,
            )
            .join(""),
      )
    );
  return card(
    "CheKakDroidTrim · 3.0.0",
    `<p>${T("Разработчик — Косенков Иван", "Developer — Kosenkov Ivan")}\nKosenkov Ivan · store.chekak.droidtrim</p><div class="row">${btn("store", "https://chekak.store/", "accent") + btn("github", "github.com/KosenkovPro/CheKakDroidTrim", "accent") + btn("telegram", "t.me/chekakstore", "accent") + btn("mail", "support@chekak.store", "accent")}</div><div class="row">${links}</div>`,
  );
}
function profiles() {
  return (
    d?.users
      .map(
        (u) =>
          "#" +
          (u.id ?? "?") +
          " " +
          u.name +
          " " +
          (u.work ? T("Рабочий", "Work") : "") +
          " · " +
          u.counts.join("/") +
          " " +
          u.issues.join(", "),
      )
      .join("\n") || ""
  );
}
function goal(u, p, to, restore = false) {
  return {
    user: u.id,
    package: p,
    from: u.rows[p],
    to,
    stop: !restore && to === "Disabled" && !!opts().force,
    clear:
      !restore &&
      ((to === "Disabled" && !!opts().wipe) ||
        (!!opts().legacyClear &&
          d.sdk < 23 &&
          (to === "Uninstalled" ||
            (d.sdk < 21 && u.rows[p] === "Uninstalled" && to === "Enabled")))),
  };
}
function planContext(profiles) {
  const { current, sdk } = d;
  const fingerprint = buildInfo(d).fingerprint;
  const generations = {};
  for (const id of new Set([current, ...profiles])) {
    const generation = profileGeneration(d, id);
    if (!Number.isInteger(id) || generation === null || !fingerprint || !Number.isInteger(sdk))
      throw T(
        "Не удалось подтвердить профиль или сборку Android. Повторите синхронизацию.",
        "Cannot verify the profile or Android build. Sync again.",
      );
    generations[id] = generation;
  }
  return { serial, current, sdk, fingerprint, generations };
}
async function perform(
  goals,
  notes = [],
  preview = false,
  { selection, identities, checkPreview, request } = {},
) {
  const profiles = new Map(d.users.map((u) => [u.id, u]));
  const scopeIds = request ? (request.all ? available() : [user]).map((u) => u.id) : [];
  const context = planContext([...scopeIds, ...goals.map((g) => g.user)]);
  let plans = await run("Preview", { goals, context }),
    ok = [];
  if (stop) throw "cancelled";
  const risks = [];
  let summary = goals.map((g, i) => {
    let r = row([g.package, g.from]),
      p = plans[i];
    const assessment = assessProfile(r, profiles.get(g.user));
    risks.push([assessment.role, assessment.rating, assessment.linked, assessment.sources,
      assessment.flags, d.meta?.versions?.[g.user]?.[g.package]]);
    const identity = identities?.get(g.user);
    let reason =
      (identities && identity !== "matched"
        ? identity === "replaced"
          ? T("Профиль заменён", "Profile replaced")
          : T("Не удалось сверить серийный номер профиля", "Profile serial could not be verified")
        : null) ||
      p.Err ||
      (r.unsafe && !opts().expert && g.to !== "Enabled" ? "Unsafe" : null);
    if (!reason && p.Ok.length) ok.push(g);
    return (
      "#" +
      g.user +
      " · " +
      g.package +
      " · " +
      r.risk +
      " " +
      assessment.flags.join(" · ") +
      " · " +
      stateName(g.from) +
      " → " +
      stateName(g.to) +
      "\n" +
      (reason || p.Ok.join("\n"))
    );
  });
  const execution = {context, plans, ok, risks, policy: access(),
    archive: !!opts().archive, expert: !!opts().expert};
  let digest = selection?.digest;
  if (checkPreview) await checkPreview(execution);
  else if (!selection) {
    const { expectedDigest, ...intent } = request || {};
    digest = await file("rollbackDigest", JSON.stringify([
      "apply-v1", user.id, scopeIds, intent, goals, execution,
    ]));
    if (expectedDigest !== undefined && expectedDigest !== digest)
      throw T("План изменился. Повторите просмотр.", "Plan changed. Preview again.");
    notes.push("SHA-256 · " + digest);
  }
  if (stop) throw "cancelled";
  if (opts().archive && ok.some((x) => x.to === "Uninstalled"))
    notes.push(
      T(
        "Перед удалением сохранить APK на ПК",
        "Archive APKs locally before removal",
      ),
    );
  const groups = {};
  for (let g of ok) {
    let key =
      "#" +
      g.user +
      " · " +
      stateName(g.to) +
      " · " +
      row([g.package, g.from]).risk;
    groups[key] = (groups[key] || 0) + 1;
  }
  notes.unshift(...Object.entries(groups).map(([k, n]) => k + " × " + n));
  let title =
    model() +
    " · " +
    serial +
    "\n" +
    T("К выполнению ", "To apply ") +
    ok.length +
    T(" · скрыто фильтрами ", " · filtered out ") +
    ok.filter((g) => !filtered.some((r) => r.p === g.package)).length;
  let warning = T(
    "Возможны потеря данных и сбой загрузки Android. Системный APK может остаться. Возврат не восстанавливает данные.",
    "Data loss and boot failure are possible. System APK may remain. Restoring apps does not restore data.",
  );
  if (selection && ok.length !== goals.length) {
    if (!preview)
      throw T(
        "Часть целей заблокирована. Проверьте план.",
        "One or more targets blocked. Review the plan.",
      );
    return { title, warning, notes, summary, applicable: [], blocked: true };
  }
  if (preview) return { title, warning, notes, summary, applicable: ok, digest };
  if (!ok.length) {
    if (mcpActive !== null) return { applied: 0, notes, summary, digest };
    await confirmPlan(
      [title, ...notes, ...summary].join("\n"),
      T("Закрыть", "Close"),
    );
    return { applied: 0, notes, summary };
  }
  const removed = ok.filter((x) => x.to === "Uninstalled");
  const cleared = ok.filter((x) => x.clear);
  const review = removed.length || cleared.length;
  if (!(await confirmPlan(
    [title, warning, ...notes, ...summary].join("\n"),
    review ? T("Далее", "Next") : T("Применить", "Apply"),
    review ? "review" : "apply",
  ))) return;
  if (removed.length && !(await confirmPlan([
    model() + " · " + serial,
    T("Удалить приложения из указанных профилей? Данные могут быть потеряны. Архив APK не сохраняет данные приложений.",
      "Remove apps from these profiles? App data may be lost. APK archives do not include app data."),
    ...removed.map((g) => "#" + g.user + " " + g.package),
  ].join("\n"), T("Удалить", "Remove"), "remove")))
    return;
  if (
    cleared.length &&
    !(await confirmPlan(
      [
        model() + " · " + serial,
        T("Безвозвратно стереть данные приложений?", "Permanently erase app data?"),
        ...cleared.map((g) => "#" + g.user + " " + g.package),
      ].join("\n"),
      T("Стереть данные", "Erase data"),
      "clear",
    ))
  )
    return;
  if (opts().archive) {
    for (let g of ok.filter((x) => x.to === "Uninstalled"))
      await run("Probe", {
        context,
        user: g.user,
        package: g.package,
        op: "backup_apk",
      });
  }
  stale = true;
  let result = await run("Apply", {
    context,
    goals: ok,
    expert: !!opts().expert,
    selection,
  });
  const observed = result.at(-1)?.observedDataFreeDeltaBytes;
  if (Number.isFinite(observed))
    notes.push(
      T(
        "Изменение свободного места на /data, включая фоновые процессы: ",
        "Free space change on /data including background activity: ",
      ) +
        (observed / 1048576).toFixed(2) +
        " MiB",
    );
  const verified = result.filter((x) => x.result.Ok).length;
  const refused = result.filter((x) =>
    ["denied", "failure", "Unsafe", "unsupported"].includes(x.result.Err),
  ).length;
  const unknown = result.length - verified - refused,
    skipped = goals.length - result.length;
  const counts = { verified, refused, unknown, skipped };
  const message = [
    T("Подтверждено ", "Verified ") + verified,
    T("Отказов ", "Refused ") + refused,
    T("Не проверено ", "Unverified ") + unknown,
    T("Пропущено ", "Skipped ") + skipped,
  ].join(" · ");
  if (!stop)
    try {
      await sync();
    } catch (e) {
      notes.push(String(e));
      stale = true;
    }
  toast(
    [
      message,
      ...result
        .filter((x) => x.result.Err)
        .map(
          (x) =>
            "#" + x.goal.user + " " + x.goal.package + " · " + x.result.Err,
        ),
      ...notes.slice(-1),
    ].join("\n"),
  );
  return { result, notes, summary, counts, cancelled: stop, stale, digest };
}
async function restore(preview = false, id, expectedDigest) {
  const source = await file("restoreSource", JSON.stringify([serial, id]));
  const v = JSON.parse(source.raw);
  if (v.device_id !== serial) throw T("Другое устройство", "Different device");
  await sync();
  if (stale) throw T("Нужна синхронизация", "Sync required");
  const identities = new Map();
  let goals = [],
    notes = [];
  if (id) notes.push(T("Снимок", "Snapshot") + " · " + id);
  if (
    !buildInfo(v).fingerprint ||
    buildInfo(v).fingerprint !== buildInfo(d).fingerprint
  )
    notes.push(
      T("Сборка отличается или неизвестна", "Build differs or unknown"),
    );
  for (let src of v.users) {
    let u = available().find((x) => x.id === src.id);
    if (!u || u.cached || (Object.hasOwn(src, "issues") &&
        (!Array.isArray(src.issues) || src.issues.length))) {
      notes.push("#" + src.id + " ?");
      continue;
    }
    const saved = source.generations[src.id];
    const current = profileGeneration(d, src.id);
    const identity = !Number.isInteger(saved) || current === null ? "unknown"
      : saved === current ? "matched" : "replaced";
    identities.set(src.id, identity);
    if (identity !== "matched")
      notes.push("#" + src.id + " · " + (identity === "replaced"
        ? T("Профиль заменён", "Profile replaced")
        : T("Не удалось сверить серийный номер профиля", "Profile serial could not be verified")));
    for (let p of src.packages) {
      if (!Object.hasOwn(u.rows, p.name)) {
        notes.push("#" + src.id + " ? " + p.name);
        continue;
      }
      if (u.rows[p.name] !== p.state)
        goals.push(goal(u, p.name, p.state, true));
    }
  }
  const full = { id, external: id === undefined ? source.raw : undefined, digest: source.digest };
  let digest;
  const checkPreview = async (execution) => {
    digest = await file("rollbackDigest", JSON.stringify([
      "snapshot-v1", id ?? null, source.digest, [...identities], goals, execution,
    ]));
    if (expectedDigest !== undefined && expectedDigest !== digest)
      throw T("План восстановления изменился. Повторите сравнение.", "Restore plan changed. Compare again.");
  };
  const result = await perform(goals, notes, preview, {
    selection: { full }, identities, checkPreview,
  });
  if (!result) throw "cancelled";
  return { ...result, digest, profileIdentities: Object.fromEntries(identities) };
}
function releaseLabel(c) {
  return {
    stable: T("Стабильная", "Stable"),
    preview: T("Предварительная", "Preview"),
    rollback: T("Предыдущая стабильная", "Previous stable"),
  }[c];
}
async function update(manual = false, channel = "stable") {
  if (
    !manual &&
    (installing ||
      (releasePlan && releasePlan.channel !== "stable") ||
      $("dialog").open ||
      mcpActive !== null)
  )
    return;
  if (pref.manual) {
    if (manual) throw T("Самообновление отключено", "Self-update disabled");
    return;
  }
  if (installing) throw "busy";
  const id = ++releaseRequest;
  releasePlan = null;
  latest = "";
  try {
    const candidate = await invoke("update", {
      kind: "app",
      locale: pref.en ? "en-US" : "ru-RU",
      install: "",
      channel,
    });
    if (id !== releaseRequest || pref.manual) throw "Release check superseded";
    releasePlan = candidate ?? null;
    latest = releasePlan?.tag ?? "";
    if (manual && !latest)
      toast(T("Подходящей версии нет", "No matching release"));
    return releasePlan;
  } catch (e) {
    if (manual) throw e;
  } finally {
    if (!busy) render();
  }
}
async function installRelease(channel, expectedDigest) {
  if (busy || installing) throw "busy";
  if (pref.manual) throw T("Самообновление отключено", "Self-update disabled");
  if (expectedDigest !== undefined) {
    if (!/^[a-f0-9]{64}$/.test(expectedDigest)) throw "Invalid release digest";
    const plan = await update(true, channel);
    if (plan?.digest !== expectedDigest) throw "Release changed. Check again.";
  }
  const plan = releasePlan,
    version = latest;
  if (!version || !plan || plan.channel !== channel || !plan.digest)
    throw "Check for updates first";
  if (mcpActive !== null && channel !== "stable" && !expectedDigest)
    throw "Expected digest required";
  const warning =
    channel === "rollback"
      ? T(
          "Откат может привести к несовместимости настроек. Сохраните резервную копию. Данные не восстанавливаются.",
          "Downgrading may break settings compatibility. Back up first. Data will not be restored.",
        )
      : channel === "preview"
        ? T(
            "Предварительная сборка может работать нестабильно.",
            "Preview builds may be unstable.",
          )
        : "";
  if (
    !(await confirmPlan(
      [
        T("Установить ", "Install ") + version + "?",
        releaseLabel(channel),
        plan.name,
        "SHA-256 " + plan.sha256,
        plan.commit && T("Коммит ", "Commit ") + plan.commit,
        warning,
        T(
          "После проверки GitHub Attestations откроется установщик. Приложение закроется.",
          "After GitHub attestation verification the installer will open and this app will close.",
        ),
      ]
        .filter(Boolean)
        .join("\n"),
    ))
  )
    return;
  if (
    plan !== releasePlan ||
    version !== latest ||
    pref.manual ||
    busy ||
    installing
  )
    throw T(
      "Версия изменилась. Проверьте обновления ещё раз.",
      "Version changed. Check for updates again.",
    );
  installing = true;
  toast(T("Проверка установщика…", "Verifying installer…"));
  try {
    return await invoke("update", {
      kind: "app",
      locale: pref.en ? "en-US" : "ru-RU",
      channel,
      install: plan.digest,
      clientId: mcpActive,
    });
  } finally {
    installing = false;
  }
}
async function action(k) {
  if(k==="demo")return openDemo();
  if (["showAdvanced","showExpert"].includes(k)) {
    appearance("interfaceMode",k === "showExpert" ? "expert" : "advanced");
    render();
    $("aside button")?.focus();
    return;
  }
  if (quickPages.some(page => k === "quick:"+page)) {
    quickFilter(k.slice(6));
    render();
    $("#query")?.focus();
    return;
  }
  if (k === "cleanupGuide") return showCleanupGuide();
  if (k === "watchResult")return showCompletedWatch();
  if (k === "privacyHome") return showRegistry("");
  if (k === "recoveryHome") return recoveryHome();
  if (k === "registry" || k === "registryCard") return showRegistry(k === "registryCard" ? focus : "");
  if (k === "sessionTasks") return showSessionTasks();
  if (k === "sessionClose") return $("#sessionDialog").close();
  if (k.startsWith("sessionCancel:")) {
    const id = k.split(":")[1];
    if (
      busy &&
      activeSessionTask?.state.taskId === id &&
      activeSessionTask.state.status === "working"
    )
      return action("cancel");
    return updateSessionPanel();
  }
  if (k.startsWith("sessionResult:")) return showSessionTasks(k.split(":")[1]);
  if (k.startsWith("x:")) return busy ? undefined : centerAction(k);
  if (["yes", "no", "wizardBack"].includes(k)) return $("dialog").close(k);
  if (k === "cancel") {
    stop = true;
    if (activeSessionTask)
      sessionTasks.finish(activeSessionTask, "cancelled", "cancelled");
    return invoke("cancel");
  }
  if (k.startsWith("tab") && busy) return;
  if (k.startsWith("tab")) {
    const trigger = document.activeElement;
    tab = +k.slice(3);
    if (tab === 2) historyRows = await file("history");
    const restore =
      trigger === document.activeElement &&
      trigger.matches("nav button") &&
      trigger.dataset.do === k;
    render();
    if (restore) $('nav [aria-current="page"]').focus();
    return;
  }
  if (k === "version") return update(true);
  if (k.startsWith("release:")) return update(true, k.slice(8));
  if (k === "install") return installRelease(releasePlan?.channel);
  if (k === "sync" || k === "wait") return task(() => sync(k === "wait"));
  if (k === "inspect")
    return task(async () => {
      const packageId = focus;
      const flags = await run("Inspect", { user: user.id, package: packageId });
      toast(
        packageId +
          " · #" +
          user.id +
          "\n" +
          Object.entries(flags)
            .map(([k, v]) => k + " = " + v)
            .join("\n"),
      );
      return flags;
    });
  if (k === "retry")
    return task(async () => {
      invalidateKnowledgeComparison();
      // Profile-only reads do not refresh role, version or identity evidence.
      if (d.roleIssues) delete d.roleIssues[user.id];
      const result = await run("Profile", { user: user.id });
      if (!result.issues.length) {
        Object.assign(
          d.users.find((u) => u.id === user.id),
          {
            rows: result.rows,
            counts: result.counts,
            issues: [],
            cached: false,
          },
        );
        user = d.users.find((u) => u.id === user.id);
        selected = new Set(
          [...selected].filter((p) => Object.hasOwn(user.rows, p)),
        );
        refresh();
      } else {
        Object.assign(
          d.users.find((u) => u.id === user.id),
          { issues: result.issues },
        );
        user.issues = result.issues;
        user.cached = !!Object.keys(user.rows).length;
        toast(result.issues.join("\n"));
      }
    });
  if (k === "backup") return task(async () => toast(await run("Backup")));
  if (k === "reboot")
    return task(async () => {
      if (!d || stale) throw "Sync first";
      const context = planContext([]);
      if (
        await confirmPlan(
          T("Перезагрузить ", "Reboot ") + model() + " · " + serial + "?\n" +
            T("Перед перезагрузкой приложение подождёт 12 секунд для записи настроек Android и повторно проверит устройство. В это время можно отменить запрос.",
              "The app will wait 12 seconds for Android to save settings and recheck the device before rebooting. You can cancel during the wait."),
        )
      ) {
        await run("Reboot", { context });
        await sync();
      }
    });
  if (k === "snapshot") return task(restore);
  if (["singleWizard","batchWizard"].includes(k) ||
      (simple() && ["singleUninstalled","batchUninstalled","singleDisabled","batchDisabled"].includes(k))) {
    const ids = k.startsWith("single") ? [focus] : [...selected];
    if (k.startsWith("batch") && ids.some(id => !filtered.some(r=>r.p===id))) throw "Hidden selection";
    if (k.endsWith("Wizard") || ids.every(id=>user.rows[id]==="Enabled"))
      return startWizard(ids,null,k.endsWith("Disabled")?"Disabled":"Uninstalled");
  }
  if (k === "wizardRestore") {
    const {kit} = JSON.parse(report);
    const target = kit.manifest;
    if (target.serial !== serial || target.profile !== user?.id ||
        target.profileGeneration !== profileGeneration(d,user.id)) throw "Profile mismatch";
    return startWizard(target.packages,target);
  }
  if (k.startsWith("single") || k.startsWith("batch")) {
    const single = k.startsWith("single"),
      to = k.slice(single ? 6 : 5);
    return task(() =>
      perform(
        rows
          .filter((r) => (single ? r.p === focus : selected.has(r.p)))
          .flatMap((r) =>
            scope()
              .filter((u) => u.rows[r.p] && u.rows[r.p] !== to)
              .map((u) => goal(u, r.p, to)),
          ),
      ),
    );
  }
  if (k === "report")
    return file("report", JSON.stringify(diagnosticReport(), null, 2));
  if (k === "txt") importTxt(await file("txt", serial));
  else if (k === "export") return file("export", exportedSelection());
  else if (k === "clear") selected.clear();
  else if (k === "close") return closeDetails();
  else if (k === "reset" || k === "uad") {
    reset();
    if (k === "uad") {
      risk = "Recommended";
      state = "Enabled";
    }
  } else if (["adb", "path"].includes(k)) {
    adb = await file(k === "adb" ? "adb" : "reset");
    changeDevice("");
    return task(sync);
  } else if (["catalog", "NG", "UAD"].includes(k)) {
    cats =
      k === "catalog"
        ? await file(k)
        : await invoke("update", { kind: k, install: "" });
    refresh();
    toast(T("Каталог обновлён", "Catalog updated"));
  } else return file(k);
  render();
}
document.addEventListener("submit", (e) => {
  if (e.target.id !== "depSearch") return;
  e.preventDefault();
  if (!busy) exploreAction("find").catch(toast);
});
// A partially visible table header can take focus behind the pinned first column.
document.addEventListener("focusin", (e) => {
  const button = e.target;
  if (!button.matches(".cmpScroll thead button:focus-visible")) return;
  const region = button.closest(".cmpScroll");
  const corner = region.querySelector("thead th");
  const bounds = region.getBoundingClientRect();
  const left = getComputedStyle(corner).left === "auto"
    ? bounds.left + region.clientLeft
    : corner.getBoundingClientRect().right;
  const right = bounds.left + region.clientLeft + region.clientWidth;
  const cell = button.closest("th").getBoundingClientRect();
  if (cell.left < left) region.scrollLeft += cell.left - left;
  else if (cell.right > right) region.scrollLeft += cell.right - right;
});
document.addEventListener("click", (e) => {
  let k = e.target.closest("button")?.dataset.do;
  if (k) return action(k).catch(toast);
  let el = e.target.closest(".item");
  if (!el) return;
  cursor = Number(el.dataset.i);
  let p = filtered[cursor].p;
  if (e.target.type === "checkbox") {
    if (selected.has(p)) selected.delete(p);
    else selected.add(p);
    footer();
    moveCursor(cursor);
  } else {
    focus = p;
    details();
    paint();
    $("aside [data-do=close]").focus();
  }
});
document.oncontextmenu = (e) => {
  let el = e.target.closest(".item");
  if (!el || busy) return;
  e.preventDefault();
  cursor = Number(el.dataset.i);
  focus = filtered[cursor].p;
  details();
  paint();
  $("aside [data-do=close]").focus();
};
document.onkeydown = (e) => {
  if ($("#sessionDialog").open) return;
  if (!$("dialog").open && e.ctrlKey && e.key === "f" && $("#query")) {
    e.preventDefault();
    $("#query").focus();
    $("#query").select();
  }
  if (!$("dialog").open && e.key === "F5") {
    e.preventDefault();
    if (!busy) task(sync);
  }
  if (
    $("dialog").open ||
    e.isComposing ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.shiftKey
  )
    return;
  if (
    e.key === "Escape" &&
    $("aside:not([hidden])") &&
    !e.target.matches("#query")
  ) {
    e.preventDefault();
    closeDetails();
    return;
  }
  if (e.target.matches('nav button[data-do^="tab"]')) {
    const sections = [
      ...document.querySelectorAll('nav button[data-do^="tab"]'),
    ];
    const index = sections.indexOf(e.target);
    const destination = {
      ArrowLeft: (index + sections.length - 1) % sections.length,
      ArrowRight: (index + 1) % sections.length,
      Home: 0,
      End: sections.length - 1,
    };
    if (Object.hasOwn(destination, e.key)) {
      e.preventDefault();
      sections[destination[e.key]].focus();
    }
    return;
  }
  if (!filtered.length) return;
  if (e.target.id === "query" && e.key === "ArrowDown") {
    e.preventDefault();
    moveCursor(cursor);
    return;
  }
  if (e.target.id !== "scroll") return;
  const pageSize = Math.max(
    1,
    Math.floor(e.target.clientHeight / (opts().view?.compact ? 36 : 50)),
  );
  const keys = {
    ArrowUp: cursor - 1,
    ArrowDown: cursor + 1,
    Home: 0,
    End: filtered.length - 1,
    PageUp: cursor - pageSize,
    PageDown: cursor + pageSize,
  };
  if (Object.hasOwn(keys, e.key)) {
    e.preventDefault();
    moveCursor(keys[e.key]);
  } else if (e.key === " " || e.key === "Enter") {
    e.preventDefault();
    if (!e.repeat)
      $("#pkg" + cursor + (e.key === " " ? " input" : ""))?.click();
  }
};
document.oninput = (e) => {
  if (["zclientNames", "zclientMode"].includes(e.target.id)) {
    referenceSequence++;
    const old = $("#clientValidated");
    if (old) old.hidden = true;
  }
  if (e.target.id === "query") {
    query = e.target.value;
    cursor = 0;
    $("#scroll").scrollTop = 0;
    filter();
  }
  if (e.target.id === "note") localStorage["note:" + focus] = e.target.value;
};
document.onchange = (e) => {
  let { id, value, checked } = e.target;
  if (id === "zrefPrompt") return referenceAction("choose").catch(toast);
  if (id === "zperfBefore")
    return action("x:performance:history").then(() => $("#zperfBefore")?.focus()).catch(toast);
  if (!id || id.startsWith("cleanup") || id.startsWith("reg") || id.startsWith("z") || ["query", "note"].includes(id)) return;
  if (["interfaceMode", "language"].includes(id)) {
    $("#toast").hidden = true;
    appearance(id, value);
    render();
    $("#" + id).focus();
    return;
  }
  if (id === "device") {
    changeDevice(value);
    return task(sync);
  }
  if (id === "profile") {
    report = "";
    user = d.users.find((u) => String(u.id) === value);
    opts().profile = user.id;
    selected.clear();
    focus = "";
    refresh();
    reset();
  } else if (id === "check") {
    for (let r of filtered)
      checked
        ? bulkEligible(r) && selected.add(r.p)
        : selected.delete(r.p);
  } else if (id === "state") state = value;
  else if (id === "category") category = value;
  else if (id === "risk") risk = value;
  else if (["en", "manual", "light"].includes(id)) pref[id] = checked;
  else opts()[id] = checked;
  save();
  if (["state", "category", "risk"].includes(id)) offset = cursor = 0;
  render();
  document.getElementById(id)?.focus({ preventScroll: true });
};
window.onresize = () => {
  const list = $("#scroll");
  if (list && document.activeElement === list) moveCursor(cursor);
  else paint();
};
async function start() {
  $("#sessionDialog").onclose = () => {
    if (!$("#sessionDialog").open)
      $("#sessionDialog section").replaceChildren();
  };
  render();
  let init = await file("init");
  adb = init.path;
  cats = init.cats;
  loadKnowledge(init.knowledge);
  privacyRegistry = init.registry;
  if(init.registryScheduler)startRegistryScheduler();
  await window.__TAURI__.event.listen(
    "safe-confirm",
    async ({ payload: v }) => {
      if (
        v.id !== op ||
        v.serial !== serial ||
        v.user !== user?.id ||
        !busy ||
        stop
      )
        return;
      const timeout = setTimeout(() => {
        if (op === v.id && $("dialog").open) $("dialog").close("no");
      }, 175000);
      let accept = false;
      try {
        const once=v.point==="once-disable"||v.point==="once-remove";
        accept = once ? await confirmPlan([
          v.serial+" · "+model()+" · #"+v.user,
          v.point==="once-remove"&&v.packages.every(id=>user.rows[id]==="Disabled")?
            T("Продолжить после пробного отключения","Continue after trial disable")+" · "+T("Проверить копию","Verify backup"):
          v.point==="once-disable"?T("Создать копии и отключить эти приложения?","Back up and disable these apps?"):
            T("Создать копии и попробовать отключение? Перед удалением запросим отдельное подтверждение.","Back up and try disabling? Removal will require separate confirmation."),
          ...v.packages,
          T("Разрешение действует только на эту операцию. Режим доступа не изменится.","Approval covers only this operation. Device policy stays unchanged.")
        ].join("\n"),T("Разрешить один раз","Allow once"),"guardedOnce") : await confirmPlan(
          [
            v.serial + " · #" + v.user,
            v.point,
            ...v.packages,
            v.packages.every(id=>user.rows[id]==="Disabled")?
              T("Удаление требует отдельного подтверждения. Можно потерять настройки, авторизацию, локальные документы и сохранения игр. Копия APK их не восстановит.","Removal requires separate approval. Settings, sign-ins, local documents and game saves may be lost. An APK backup cannot restore them.")+"\n"+
              T("Отмена","Cancel")+" → "+stateName("Disabled"):
            T(
              "Проверка после отключения пройдена. Удалить пакеты для профиля? Данные могут быть потеряны. Отмена запускает возврат.",
              "Checks after disabling passed. Remove for this profile? Data may be lost. Cancel to roll back.",
            ),
          ].join("\n"),
          T("Удалить", "Remove"),
          "guardedRemove",
        );
      } catch {
        accept = false;
      } finally {
        clearTimeout(timeout);
        await invoke("safe_decision", {
          id: v.id,
          accept: accept && !stop && op === v.id,
        });
      }
    },
  );
  await window.__TAURI__.event.listen("progress", ({ payload: v }) => {
    if (v.id !== op || (v.entry.transfer ? !busy : v.serial !== serial)) return;
    if (v.entry.goal && v.entry.result.Ok) {
      const g = v.entry.goal,
        u = d.users.find((x) => x.id === g.user);
      if (u) u.rows[g.package] = v.entry.result.Ok;
      if (user === u) {
        let r = rows.find((x) => x.p === g.package);
        if (r) r.s = v.entry.result.Ok;
        paint();
      }
    }
    events.push(v);
    if (events.length > 1500) events.shift();
    let e = v.entry;
    if (Number.isFinite(e.privacyElapsedMs)) {
      const duration=e.privacyDurationMs, elapsed=Math.min(duration,e.privacyElapsedMs);
      const progress=$("#watchProgress"), countdown=$("#watchRemaining");
      if(progress){progress.max=duration;progress.value=elapsed}
      phase=elapsed===duration?T("Завершение проверки…","Finishing checks…"):
        T("Осталось, с","Seconds remaining")+" · "+Math.ceil((duration-elapsed)/1000);
      if(countdown)countdown.textContent=phase;
      taskProgress(phase);
      if($("#phase"))$("#phase").textContent=phase;
      return;
    }
    if (e.transfer) transferProgress = e;
    phase = e.stage === "reboot" && e.status === "waiting"
      ? T("Ожидание записи настроек перед перезагрузкой · 12 с", "Waiting for settings before reboot · 12 s")
      : e.transfer ? transferLabel(e) : e.stage
      ? e.stage + " · " + e.ms + " ms · " + e.lines + " · " + e.status
      : e.goal.package + " · " + JSON.stringify(e.result);
    taskProgress(phase);
    if ($("#phase")) $("#phase").textContent = phase;
    if (busy && $("#announcements").textContent !== phase)
      $("#announcements").textContent = phase;
  });

  const first = task(sync);
  // Complete initial inventory before handing the stdio session to this window.
  await first;
  await connectMcp(first);
  mediaReady=!mcpEnabled;
  if(mediaReady)paint();
  if (preferences.state) toast(preferencesNotice());
  if (!mcpEnabled) {
    update();
    setInterval(() => update(), 21600000);
  }
  let tick = Date.now();
  setInterval(() => {
    let now = Date.now();
    if (now - tick > 60000 && !busy && mcpActive === null && !$("dialog").open)
      task(sync);
    tick = now;
  }, 10000);
}
start().catch(toast);
