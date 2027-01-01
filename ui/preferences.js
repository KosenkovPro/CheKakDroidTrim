"use strict";

// Keep unknown fields on downgrade. Never interpret a string such as "false"
// as consent to act on all profiles or wipe application data.
function openPreferences(storage) {
  const record = (v) =>
    v !== null && typeof v === "object" && !Array.isArray(v);
  let pref = {},
    raw,
    changed = false,
    state = null;
  try {
    raw = storage().getItem("settings");
    if (raw !== null) {
      pref = JSON.parse(raw);
      if (!record(pref)) throw Error("Invalid settings");
    }
  } catch {
    pref = { manual: true };
    changed = true;
    if (raw === undefined) state = "memory";
  }
  function check(obj, key, valid, fallback) {
    if (!Object.hasOwn(obj, key) || valid(obj[key])) return;
    if (fallback === undefined) delete obj[key];
    else obj[key] = fallback;
    changed = true;
  }
  const flag = (v) => typeof v === "boolean";
  const strings = (v) =>
    Array.isArray(v) && v.every((item) => typeof item === "string");
  const sort = (v) => ["p", "name", "risk", "s", "cat"].includes(v);
  check(pref, "en", flag);
  check(pref, "locale", code => typeof code === "string" && Object.hasOwn(languages,code));
  check(pref, "autoLanguage", flag);
  check(pref, "interfaceMode", v => ["simple","advanced","expert"].includes(v));
  check(pref, "light", flag);
  check(pref, "manual", flag, true);
  check(pref, "endpoints", strings);
  for (const key of Object.keys(pref)) {
    if (!key.startsWith("device:")) continue;
    check(pref, key, record, { disable: true });
    const options = pref[key];
    for (const k of ["all", "force", "wipe", "expert", "auto", "legacyClear"])
      check(options, k, flag);
    check(options, "archive", flag, true);
    if (!Object.hasOwn(options, "disable")) {
      options.disable = true;
      changed = true;
    }
    check(options, "disable", flag, true);
    check(
      options,
      "profile",
      (v) => v === null || (Number.isSafeInteger(v) && v >= 0),
    );
    check(options, "build", (v) => typeof v === "string");
    check(options, "view", record);
    const view = options.view;
    if (!view) continue;
    check(view, "star", strings);
    check(view, "sort", sort);
    check(view, "secondary", sort);
    for (const k of ["compact", "favorites", "hideCategory", "hideRisk"])
      check(view, k, flag);
    for (const k of [
      "width",
      "nameWidth",
      "groupWidth",
      "riskWidth",
      "checkWidth",
    ])
      check(view, k, Number.isSafeInteger);
  }
  function save() {
    if (state === "memory") return;
    try {
      const store = storage();
      if (changed) {
        // Preserve the exact original before the first write, including a sync.
        if (store.getItem("settings") !== raw) throw Error("Settings changed");
        const backup = "settings.recovery";
        const previous = store.getItem(backup);
        if (previous !== null && previous !== raw) throw Error("Backup exists");
        if (previous === null) store.setItem(backup, raw);
      }
      store.setItem("settings", JSON.stringify(pref));
      if (changed) state = "recovered";
      changed = false;
    } catch {
      state = "memory";
    }
  }
  if (changed) save();
  return {
    pref,
    save,
    get state() {
      return state;
    },
  };
}
