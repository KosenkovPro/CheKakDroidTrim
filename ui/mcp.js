"use strict";
let mcpActive = null,
  mcpEnabled = false;
function settingConfirmation(key, value) {
  const label = {
    manual: T("Отключить самообновление", "Disable self-update"),
    all: T("Применять действия ко всем доступным профилям", "Apply actions to all available profiles"),
    disable: T("Отключать вместо удаления", "Disable instead of removing"),
    force: T("Останавливать после отключения", "Force stop after disabling"),
    wipe: T("Предлагать очистку данных после отключения", "Offer to wipe data after disabling"),
    auto: T("Выделять из последнего TXT при синхронизации", "Select from last TXT at sync"),
    legacyClear: T("Предлагать очистку данных на старых версиях Android", "Offer data wipe on legacy Android"),
    archive: T("Сохранить APK перед удалением", "Archive APKs before removal"),
  }[key];
  const scope = key === "manual"
    ? T("Для всего приложения", "Application-wide")
    : T("Настройка устройства", "Device setting") + " · " + serial +
      " · " + T("Текущий профиль", "Current profile") + " #" + user.id;
  return [scope, label + " → " + (value ? T("Вкл.", "On") : T("Выкл.", "Off")),
    key + " = " + value].join("\n");
}
const listCursor = () =>
  $("#scroll") && filtered[cursor]
    ? { offset: cursor, package: filtered[cursor].p }
    : null;
function clientConfirmation() {
  const dialog = $("dialog");
  return (
    mcpActive !== null && dialog?.confirmOwner === mcpActive && !!dialog.onclose
  );
}
const overview = () => ({
  devices,
  ota: d?.ota,
  reactivation: d?.reactivation,
  policy: access(),
  serial,
  adb,
  profile: user?.id,
  properties: d?.props,
  issues: d?.issues,
  profiles: d?.users.map(({ rows, ...meta }) => meta),
  stale,
  busy: busy || clientConfirmation(),
  awaitingConfirmation: clientConfirmation() && $("dialog").open,
  confirmationStage: clientConfirmation() && $("dialog").open ? $("dialog").confirmStage : null,
  phase,
  ...(typeof transferProgress !== "undefined" && transferProgress ? { transferProgress } : {}),
  tab,
  ...(typeof preferences !== "undefined" && preferences.state
    ? { settingsStorage: preferences.state }
    : {}),
  settings: {
    en: !!pref.en,
    light: !!pref.light,
    manual: !!pref.manual,
    ...opts(),
    interfaceMode: layout(),
    autoLanguage: !!pref.autoLanguage,
    language: pref.autoLanguage ? "auto" : pref.locale,
    resolvedLanguage: pref.locale,
    languages: Object.keys(languages),
  },
  selected: [...selected],
  focus,
  cursor: listCursor(),
  query,
  state,
  category,
  risk,
  latest,
  release: releasePlan,
  catalogs: cats.map(({ data, ...meta }) => ({
    ...meta,
    size: Object.keys(data).length,
  })),
});
async function mcpTool(name, a) {
  if(name==="demo")return demoLesson(a);
  if (name === "status") return overview();
  if (name === "cancel") {
    if (installing) throw "Installer launch already approved";
    releaseRequest++;
    const pending = clientConfirmation();
    if (pending) {
      // close() and onclose run in separate turns. Cancel a pending Yes too.
      const dialog = $("dialog");
      if (dialog.open) dialog.close("no");
      else dialog.returnValue = "no";
    }
    const running = busy;
    if (running) await action("cancel");
    return { stopRequested: pending || (running && stop) };
  }
  if (name === "history")
    return (await file("history"))
      .filter((x) => !x.serial || x.serial === serial)
      .slice(0, Math.min(a.limit ?? 50, 500));
  if (busy || $("dialog").open) throw "busy";
  if (["recovery_kit", "archive_transfer", "inspect_archive"].includes(name))
    return task(() => extra(name, a));
  if (a.serial !== undefined && name !== "sync" && a.serial !== serial)
    throw "Device mismatch";
  if (a.user !== undefined && name !== "profile" && a.user !== user?.id)
    throw "Profile mismatch";
  if (
    [
      "profile",
      "packages",
      "details",
      "select",
      "preview",
      "apply",
      "snapshot",
      "reboot",
    ].includes(name) &&
    !d
  )
    throw "Sync first";
  if (toolsExtra.has(name)) return task(() => extra(name, a));
  switch (name) {
    case "sync":
      if (a.serial !== undefined && a.serial !== serial) changeDevice(a.serial);
      await task(() => sync(!!a.wait));
      break;
    case "profile": {
      const u = d.users.find((x) => x.id === a.user);
      if (!u) throw "Unknown profile";
      if (user !== u) {
        report = "";
        user = u;
        opts().profile = u.id;
        save();
        selected.clear();
        focus = "";
        reset();
        refresh();
      }
      if (a.retry) await action("retry");
      break;
    }
    case "packages":
      tab = 0;
      query = a.query ?? query;
      category = a.category ?? category;
      risk = a.risk ?? risk;
      state = a.state ?? state;
      offset = cursor = 0;
      render();
      if (
        Number.isSafeInteger(a.offset) &&
        a.offset > 0 &&
        a.offset < filtered.length
      )
        moveCursor(a.offset, false);
      return {
        cursor: listCursor(),
        total: filtered.length,
        items: filtered
          .slice(a.offset || 0, (a.offset || 0) + Math.min(a.limit ?? 100, 500))
          .map(({ a, ...r }) => ({
            ...r,
            decision: assess({...r,a}).decision,
            bulkEligible: bulkEligible(r),
            selected: selected.has(r.p),
          })),
      };
    case "details":
      if (a.package && !rows.some((x) => x.p === a.package))
        throw "Package missing";
      tab = 0;
      focus = a.package;
      if (focus && a.note !== undefined) localStorage["note:" + focus] = a.note;
      render();
      if (focus) {
        const index = filtered.findIndex((r) => r.p === focus);
        if (index >= 0) moveCursor(index, false);
      }
      return {
        cursor: listCursor(),
        details: rows.find((x) => x.p === focus),
        assessment: focus ? assess(rows.find((x) => x.p === focus)) : undefined,
        note: localStorage["note:" + focus],
        flags:
          a.inspect && focus && user.id !== null && !stale
            ? await action("inspect")
            : undefined,
      };
    case "select": {
      tab = 0;
      render();
      const ids = a.mode.endsWith("Filtered")
        ? filtered
            .filter((x) => a.mode === "clearFiltered" || bulkEligible(x))
            .map((x) => x.p)
        : a.packages || [];
      if (ids.some((p) => !Object.hasOwn(user.rows, p)))
        throw "Package missing";
      if (["clear", "replace"].includes(a.mode)) selected.clear();
      if (a.mode !== "clear")
        for (let p of ids) {
          if (["remove", "clearFiltered"].includes(a.mode)) selected.delete(p);
          else selected.add(p);
        }
      break;
    }
    case "preview":
    case "apply": {
      if (
        stale ||
        user.issues.length ||
        (a.clear && a.to !== "Disabled" && d.sdk >= 23)
      )
        throw "Invalid target or stale data";
      let ids = [...new Set(a.packages ?? selected)];
      if (!ids.length || ids.some((p) => !Object.hasOwn(user.rows, p)))
        throw "Invalid selection";
      let goals = ids.flatMap((p) =>
        (a.all ? available() : [user])
          .filter((u) => Object.hasOwn(u.rows, p) && u.rows[p] !== a.to)
          .map((u) => ({
            ...goal(u, p, a.to, true),
            stop: !!a.stop,
            clear: !!a.clear,
          })),
      );
      return task(() => perform(goals, [], name === "preview", {
        request: {
          packages: ids, to: a.to, all: !!a.all, clear: !!a.clear, stop: !!a.stop,
          expectedDigest: a.expectedDigest,
        },
      }));
    }
    case "settings": {
      if (a.key.startsWith("language.")) {
        appearance("language",a.value ? a.key.slice(9) : "auto");
        break;
      }
      const global = ["autoLanguage", "en", "light", "manual"].includes(a.key);
      if (!global && (!serial || !d || !user || stale)) throw "Sync first";
      if (a.key === "expert") {
        if (!a.value && access() !== "expert") return { serial, mode: access() };
        if (a.serial !== serial) throw "Explicit serial required";
        return task(() =>
          extra("policy", { serial: a.serial, mode: a.value ? "expert" : "safe" }),
        );
      }
      if (
        !["autoLanguage", "en", "light"].includes(a.key) &&
        !(await confirmPlan(
          settingConfirmation(a.key, a.value),
        ))
      )
        throw "cancelled";
      if (a.key === "autoLanguage" || a.key === "en")
        appearance("language", a.key === "autoLanguage" && a.value ? "auto" :
          a.key === "en" ? (a.value ? "en" : "ru") : pref.locale);
      else if (global) pref[a.key] = a.value;
      else opts()[a.key] = a.value;
      save();
      break;
    }
    case "navigate": {
      if (quickPages.includes(a.page)) {
        if (stale) throw "Sync first";
        quickFilter(a.page);
        render();
        const quickCountsCache = quickCounts();
        return { ...overview(), total: filtered.length,
          counts: Object.fromEntries(quickPages.map((key,i) => [key, quickCountsCache[i]])) };
      }
      if (layouts.some(mode => a.page === "apps_" + mode)) {
        appearance("interfaceMode", a.page.slice(5));
        tab = 0;
        break;
      }
      let i = [
        "apps",
        "snapshots",
        "history",
        "settings",
        "about",
        "center",
      ].indexOf(a.page);
      await action(i < 0 ? a.page : "tab" + i);
      break;
    }
    case "snapshot":
      if (a.expectedDigest !== undefined && !["compare", "restore"].includes(a.action))
        throw "Compare or restore required";
      if (a.action === "list") return file("snapshots", serial);
      if (stale) throw "Stale data";
      if (a.action === "save") return task(() => run("Backup"));
      return task(() => restore(a.action === "compare", a.id, a.expectedDigest));
    case "reboot":
      if (stale) throw "Stale data";
      await action("reboot");
      break;
    case "files":
      if (["txt", "export"].includes(a.action) && !user) throw "Sync first";
      if (a.inline) {
        if (a.action === "txt" && typeof a.text === "string") {
          let skipped = importTxt(a.text);
          render();
          return { selected: [...selected], skipped };
        }
        if (a.action === "export") return { text: exportedSelection() };
        if (a.action === "report") return diagnosticReport();
        throw "Invalid inline action";
      }
      if (a.action === "path" && !(await confirmPlan("MCP · ADB → PATH")))
        throw "cancelled";
      await action(a.action);
      break;
    case "update":
      if (a.target === "install")
        return installRelease(a.channel ?? "stable", a.expectedDigest);
      if (a.expectedDigest !== undefined) throw "Unexpected digest";
      if (a.target === "check") await update(true, a.channel ?? "stable");
      else {
        if (a.channel !== undefined || !["NG", "UAD"].includes(a.target))
          throw "Invalid catalog request";
        await action(a.target);
      }
      break;
    default:
      throw "Unknown tool";
  }
  render();
  return overview();
}
async function connectMcp(first) {
  // A queued request does not own the initial device sync.
  let queued = null;
  const cancelRequest = async () => {
    if (!queued) return mcpTool("cancel", {});
    queued.cancelled = true;
    return { stopRequested: true };
  };
  async function dispatchRequest(p) {
    if (p.cancel !== undefined) {
      if (mcpActive !== null && mcpActive === p.cancel) await cancelRequest();
      return;
    }
    if (p.taskMethod) return receiveTask(p, first);
    if (p.statusToken) {
      const accepted = await invoke("mcp_status_stage", {
        synced: false,
        token: p.statusToken,
      });
      if (!accepted) return;
    }
    const start = Date.now();
    const entry = { time: new Date(start).toISOString(), name: p.name, state: "waiting" };
    activity.unshift(entry);
    activity.splice(100);
    if (p.task) {
      entry.state = "task";
      try { return await receiveTask(p, first, entry); }
      finally {
        if (entry.state === "task") entry.state="failed";
        entry.durationMs=Math.max(0,Date.now()-start);
      }
    }
    let readonly = ["status", "history", "cancel"].includes(p.name);
    let failed = false,
      output,
      owned = false;
    try {
      if (p.name === "cancel" && mcpActive === null)
        throw "No active client request";
      if (!readonly) {
        if (mcpActive !== null) throw "busy";
        mcpActive = p.id;
        owned = true;
        queued = { cancelled: false };
      }
      if (p.name === "cancel") output = await cancelRequest();
      else {
        await first;
        if (p.statusToken) void invoke("mcp_status_stage", { synced: true, token: p.statusToken });
        if (owned) {
          if (queued.cancelled) throw "cancelled";
          queued = null;
        }
        entry.state = "running";
        output = await mcpTool(p.name, p.args);
      }
    } catch (e) {
      failed = true;
      output = String(e);
    } finally {
      if (owned) {
        queued = null;
        mcpActive = null;
      }
    }
    entry.durationMs=Math.max(0,Date.now()-start);
    entry.state = failed ? (output === "cancelled" ? "cancelled" : "failed") : "completed";
    const replyToken = p.statusToken ? null : await invoke("mcp_result_ready",{id:p.id});
    await invoke("mcp_reply", {
      id: p.id,
      output: output ?? null,
      failed,
      ...(p.statusToken ? { statusToken: p.statusToken } : {replyToken}),
    });
  }
  // Serialize only admission. A cancellation must follow the request it targets
  // without waiting for the operation or its confirmation dialog to finish.
  let admission = Promise.resolve();
  await window.__TAURI__.event.listen("mcp-request", ({ payload: p }) => {
    let work;
    const admitted = admission.then(async () => {
      if (p.deliveryToken && !(await invoke("mcp_accept_delivery", {
        token: p.deliveryToken, id: p.id, waitResult: p.taskMethod === "tasks/result",
      }))) return;
      work = dispatchRequest(p);
    });
    admission = admitted.catch(() => {});
    return admitted.then(() => work);
  });
  await invoke("mcp_preflight");
  mcpEnabled = await invoke("mcp_ready");
  if (mcpEnabled) document.title = "CheKakDroidTrim · MCP";
}
