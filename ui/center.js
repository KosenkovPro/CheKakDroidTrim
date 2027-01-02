"use strict";
const activity = [],
  media = new Map();
let report = "";
const mediaKey = (p) =>
  JSON.stringify([
    3,
    serial,
    d?.props["ro.build.fingerprint"],
    user?.id,
    user&&d?profileGeneration(d,user.id):null,
    p,
    d?.meta?.versions?.[user?.id]?.[p],
  ]);
const access = () => d?.policy || "read";
function packageRole(p, profile = user) {
  return d?.roles?.[profile.id]?.[p] ||
    d?.oem?.components?.[p] ||
    (d?.critical?.includes(p) ? "system" : null);
}
function bulkEligible(r) {
  return !r.unsafe && !packageRole(r.p);
}
function assess(r) {
  return assessProfile(r, user);
}
function assessProfile(r, profile) {
  const role = packageRole(r.p, profile);
  const linked = enabledConsumers(r.p,cats,profile);
  const impact = localizedKnowledge(localInfo(r.p)[pref.en ? 3 : 2]);
  const vendor = d?.oem?.prefixes?.some((prefix) => r.p.startsWith(prefix));
  const flags = [
    role,
    linked.length ? "dependencies" : null,
    vendor ? d.oem.family : null,
    r.risk !== "Recommended" ? r.risk : null,
    !r.a.length ? "unknown" : null,
    impact,
  ].filter(Boolean);
  return {
    package: r.p,
    state: r.s,
    rating: r.risk,
    role,
    linked,
    impact,
    flags,
    ...advise(r,{role,linked,impact,vendor,
      complete: !stale && !profile.cached && !profile.issues?.length &&
        d.roleIssues?.[profile.id]?.length === 0 && Number.isInteger(profile.id) &&
        profileGeneration(d,profile.id)!==null,
      description: packageDescription(r.a,pref.locale) ||
        (impact ? {text:impact,language:pref.locale??(pref.en?"en":"ru"),source:"knowledge"} : null)}),
    name: r.name,
    knowledge: impact ? adviceSource(r.p) : null,
    sources: r.a.map((x) => [x.source, x.removal]),
    confidence: role ? "system" : impact ? "knowledge" : r.a.length ? "catalog" : "unknown",
  };
}
function diff(a, b) {
  let changes = [];
  for (let p of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[p] !== b[p])
      changes.push({ package: p, before: a[p] ?? null, after: b[p] ?? null });
  }
  return changes;
}
const saved = (id) => file("saved", JSON.stringify([serial, id]));
function snapshotRows(s) {
  const u = s.users.find((x) => x.id === user.id);
  if (!u || u.issues?.length) throw "Profile missing or incomplete";
  return Object.fromEntries(u.packages.map((x) => [x.name, x.state]));
}
async function batches(profile) {
  const data = await file("batches", serial);
  const verified = new Map();
  for (const { entry } of data) {
    const { batch, goal, result } = entry;
    if (!result?.Ok || goal?.to !== result.Ok) continue;
    if (profile !== undefined && goal.user !== profile) continue;
    if (!verified.has(batch)) verified.set(batch, []);
    verified.get(batch).push(goal);
  }
  return data
    .filter((x) => x.entry.point && verified.has(x.entry.batch))
    .map((x) => ({
      batch: String(x.entry.batch),
      snapshot: x.entry.point,
      verified: verified.get(x.entry.batch),
    }));
}
const modes = ["read", "safe", "advanced", "expert"];
const modeNames = () => [
  T("Только чтение", "Read only"),
  T("Безопасный", "Safe"),
  T("Расширенный", "Advanced"),
  T("Эксперт", "Expert"),
];
const methodTools = [
  "dex_classes",
  "dex_methods",
  "dex_compare",
  "dex_references",
];
const libraryTools = ["dex_export", "dex_search", "dex_quality_report"];
const toolsExtra = new Set([
  ...libraryTools,
  "dex_engines_status",
  "build_compare",
  "jadx_setup",
  "dex_engines_setup",
  "decompile_dex",
  ...methodTools,
  "dex_sources",
  "oem_catalog",
  "oem_profile",
  "oem_audit",
  "policy",
  "analyze_device",
  "assess_risk",
  "dependencies",
  "explain_package",
  "recommend",
  "compare_devices",
  "compare_packages",
  "permissions",
  "performance",
  "storage",
  "backup_apk",
  "install_apk",
  "profile_dependencies",
  "package_links",
  "predict_impact",
  "simulate_removal",
  "validate_plan",
  "dependency_tree",
  "dependency_paths",
  "apk_certificates",
  "apk_resources",
  "apk_manifest",
  "apk_components",
  "privacy_profile",
  "privacy_report",
  "dex_scan",
  "graph",
  "firmware",
  "scenario",
  "inspect_archive",
  "archive_transfer",
  "archive_versions",
  "verify_apk",
  "restore_selected",
  "rollback",
  "presets",
  "health_check",
  "system_health",
  "safe_apply",
  "recovery_kit",
  "emergency_restore",
  "wireless",
  "changes",
  "reactivation_history",
  "ota_report",
  "metadata",
  "view",
  "trash",
  "activity",
  "privacy_watch",
  "privacy_scan",
  "privacy_file",
  "privacy_registry",
  "knowledge",
  "knowledge_update",
]);
async function transferArchive(a) {
  const exporting = a.action === "export";
  if (
    !a.serial ||
    !Number.isInteger(a.user) ||
    a.user < 0 ||
    !a.package ||
    !["export", "import"].includes(a.action)
  )
    throw T(
      "Укажите устройство, профиль и пакет",
      "Specify device, profile and package",
    );
  if (
    exporting
      ? !/^\d+$/.test(a.archiveId) || a.transferId !== undefined
      : a.archiveId !== undefined ||
        (a.transferId !== undefined && !/^[a-f0-9]{32}$/.test(a.transferId))
  )
    throw T("Проверьте ID архива или переноса", "Check archive or transfer ID");
  const title = exporting
    ? T("Зашифровать копию APK", "Encrypt APK backup")
    : T(
        "Импортировать архив в локальное хранилище",
        "Import archive to local storage",
      );
  // Do not add password fields to another operation's dialog.
  if (stop) throw "cancelled";
  if ($("dialog").open || $("dialog").onclose) throw "busy";
  const pending = confirmPlan(
    [
      title,
      a.serial + " · #" + a.user + " · " + a.package,
      a.archiveId ||
        a.transferId ||
        T("Выбор файла после подтверждения", "Choose file after confirmation"),
      T(
        "Пароль вводится только в этом окне. Локальное хранилище APK остаётся незашифрованным.",
        "Enter the password only here. Local APK storage remains unencrypted.",
      ),
    ].join("\n"),
    exporting ? T("Экспорт", "Export") : T("Импорт", "Import"),
  );
  const fields = [];
  for (const label of [
    T("Пароль", "Passphrase"),
    ...(exporting ? [T("Повторите пароль", "Repeat passphrase")] : []),
  ]) {
    const wrapper = document.createElement("label");
    wrapper.textContent = label + " ";
    const input = document.createElement("input");
    input.type = "password";
    input.autocomplete = exporting ? "new-password" : "current-password";
    wrapper.append(input);
    $("dialog section").append(wrapper);
    fields.push(input);
  }
  fields[0].focus();
  let passphrase;
  try {
    if (!(await pending) || stop) throw "cancelled";
    passphrase = fields[0].value;
    if (!passphrase.trim() || (exporting && passphrase !== fields[1].value))
      throw T(
        "Пароль пуст или не совпадает",
        "Passphrase missing or mismatched",
      );
  } finally {
    for (const input of fields) {
      input.value = "";
      input.parentElement.remove();
    }
  }
  return invoke("run", {
    id: ++op,
    serial: a.serial,
    job: {
      kind: "Transfer",
      request: {
        action: a.action,
        user: a.user,
        package: a.package,
        archiveId: a.archiveId,
        transferId: a.transferId,
        passphrase,
      },
    },
  });
}
function startWizard(packages, recovery, to = "Uninstalled", options={}) {
  const request = recovery
    ? { serial: recovery.serial, user: recovery.profile, packages, snapshot: recovery.snapshot }
    : { serial, user: user.id, packages, to, wizard:true, ...options,
        once:access()==="read"||(access()==="safe"&&to==="Uninstalled") };
  return task(async () => {
    const result = await extra(recovery ? "emergency_restore" : "safe_apply", request);
    report = JSON.stringify(result,null,2);
    tab = 5;
  });
}

function removalPlan(packages,to,profile,resume) {
  const items = packages.map(id => {
    const row = rows.find(r=>r.p===id);
    return { ...assess(row), name: row.name, unsafe: row.unsafe };
  });
  const blocked = items.filter(x=>x.role || x.unsafe || x.linked.length ||
    x.state !== (resume?"Disabled":"Enabled")).map(x=>x.package);
  return { mode:"removal_preview", serial, profile, generation:profileGeneration(d,profile),
    to, items, blocked, policy:access(), required:to==="Disabled"?"safe":"advanced",
    steps:["target","risk","backup","disable","health",
      ...(to==="Uninstalled"?["confirmRemoval","remove","health"]:[]),"result"],
    backup:["snapshot","recovery_kit","apk"], includesAppData:false };
}

async function reviewRemoval(plan) {
  const remove = plan.to === "Uninstalled";
  const target = plan.serial+" · "+model()+" · #"+plan.profile;
  const pages = [
    [T("Проверьте профиль и приложения","Check profile and apps"),target,
      T("Только этот профиль. Приложений","Only this profile. Apps")+" · "+plan.items.length,
      plan.resume ? T("Продолжить после пробного отключения","Continue after trial disable")+" · "+plan.resume : remove ? T("Пробное отключение → проверка → удаление","Trial disable → check → remove") :
        T("Отключение без удаления","Disable without removal"),
      ...plan.items.map(x=>[x.name,x.package].filter(Boolean).join(" · "))],
    [T("Что может перестать работать","What could stop working"),target,
      T("Каталог не гарантирует безопасность. Проверьте каждое приложение.","Ratings cannot guarantee safety. Check every app."),
      ...plan.items.map(x=>[x.package,translations[pref.locale]?.[x.rating] ?? x.rating,x.impact,
        x.role && T("Защищено","Protected")+" · "+x.role,
        x.linked.length && T("Зависят","Required by")+" · "+x.linked.join(", "),
        x.flags.join(", ")].filter(Boolean).join(" — ")),
      plan.blocked.length ? T("Мастер останавливает операцию. Исключите эти пакеты","Wizard stopped. Exclude these packages")+" · "+plan.blocked.join(", ") : ""],
    [T("Копия и пробное отключение","Backup and trial disable"),target+" → "+plan.to,...plan.items.map(x=>x.package),
      plan.once?T("Разрешение действует только на эту операцию. Режим доступа не изменится.","Approval covers only this operation. Device policy stays unchanged."):"",
      T("Сначала проверим Android, сохраним снимок, APK и комплект восстановления на компьютере. Затем отключим приложения и проверим систему.","Check Android, save a snapshot, APKs and recovery kit on this computer, then disable apps and check system health."),
      T("Локальные APK не зашифрованы. Личные данные не копируются. При сбое попробуем вернуть приложения.","Local APKs are unencrypted. App data is excluded. Rollback will be attempted on failure."),
      remove ? T("Удаление требует отдельного подтверждения. Можно потерять настройки, авторизацию, локальные документы и сохранения игр. Копия APK их не восстановит.","Removal requires separate approval. Settings, sign-ins, local documents and game saves may be lost. An APK backup cannot restore them.") : ""],
  ];
  if(plan.trialDays)pages[0].push(T("Напомнить через указанное число дней при синхронизации. Удаление вручную.","Remind on sync after this many days. Removal is manual.")+" "+plan.trialDays);
  if(plan.resume){
    pages[2][0]=T("Повторная проверка","Verify again");
    pages[2][3+plan.items.length]=T("Проверим исходную копию и установленный APK. Сохраним новую копию без личных данных. При сбое возврат может включить приложение.","Verify the original backup and installed APK. Save a new backup without app data. Recovery may enable the app on failure.");
  }
  for (let i=0;i<pages.length;) {
    const blocked = i===1 && plan.blocked.length;
    const answer = await confirmPlan(pages[i].filter(Boolean).join("\n\n"),
      blocked ? T("Закрыть","Close") : i===2&&plan.resume ? T("Проверить копию","Verify backup") : i===2 ? T("Сохранить и отключить","Back up and disable") :
      T("Далее","Next"),["wizardTarget","wizardRisk","wizardBackup"][i],i>0);
    if (!answer || (blocked && answer!=="back")) throw "cancelled";
    i += answer==="back" ? -1 : 1;
  }
}

async function extra(name, a = {}) {
  if (name === "inspect_archive")
    return invoke("run", {
      id: ++op,
      serial: a.serial || "",
      job: { kind: "InspectArchive", country: a.country, deviceGroups: a.deviceGroups },
    });
  if (name === "archive_transfer") return transferArchive(a);
  if (name === "recovery_kit") {
    if (
      !a.serial ||
      !a.snapshot ||
      !Number.isInteger(a.user) ||
      !a.packages?.length
    )
      throw T(
        "Нужны устройство, профиль, ID снимка и пакеты",
        "Device, profile, snapshot ID and packages required",
      );
    if (stop) throw "cancelled";
    return invoke("run", {
      id: ++op,
      serial: a.serial,
      job: {
        kind: "RecoveryKit",
        verify: a.verifyKit,
        user: a.user,
        snapshot: a.snapshot,
        packages: a.packages,
      },
    });
  }
  if (name === "oem_catalog") return run("OemCatalog", { sample: a.sample });
  if (name === "dex_engines_status")
    return invoke("update",{kind:name,install:""});
  if (name === "build_compare") return compareBuilds(a.left,a.right);
  if (name === "dex_engines_setup")
    return invoke("update", { kind: "dex_engines", install: "" });
  if (name === "jadx_setup")
    return invoke("update", { kind: "jadx", install: "" });
  if (name === "activity") return activity.map(row=>({...row}));
  if(name==="privacy_watch"){
    const data=await localPrivacy(name,a);
    return !a.format||a.format==="json"?data:observationExport(data,a.format);
  }
  if(name==="privacy_scan"||name==="privacy_file")return localPrivacy(name,a);
  if (name === "privacy_registry") return registryReport(a);
  if (name === "knowledge") return searchKnowledge(a);
  if (name === "knowledge_update") return updateKnowledge(a);
  if (name === "wireless") {
    const known = pref.endpoints || [];
    if (a.action === "list") return known;
    if (a.action === "forget") {
      if (!known.includes(a.addr)) throw T("Адрес не сохранён", "Address not saved");
      if (!(await confirmPlan(
        T("Удалить адрес из локального списка? Сопряжение сохранится.",
          "Remove this address from the local list? Pairing will be kept.") + "\n" + a.addr,
      ))) throw "cancelled";
      if (pref.endpoints !== known) throw "Saved addresses changed";
      pref.endpoints = known.filter((x) => x !== a.addr);
      save();
      return pref.endpoints;
    }
    if (
      a.action !== "discover" &&
      !(await confirmPlan("ADB · " + a.action + " " + a.addr))
    )
      throw "cancelled";
    const result = await run("Wireless", {
      op: a.action,
      addr: a.addr || "",
      pin: a.action === "pair" ? a.pin || "" : "",
    });
    if (["connect", "disconnect"].includes(a.action)) await sync();
    if (
      a.action === "connect" &&
      devices.some(([x, s]) => x === a.addr && s === "device")
    ) {
      pref.endpoints = [...new Set([...known, a.addr])];
      save();
    }
    return result;
  }
  if (name === "reactivation_history") {
    if (!serial || a.serial !== serial) throw "Device mismatch";
    const result = await run("Reactivations", { acknowledge: a.acknowledge });
    if (d) d.reactivation = { ...d.reactivation, unread: result.unread };
    return { ...result, watch: d?.reactivation, stale };
  }
  if (name === "system_health") {
    if (!serial || !Number.isInteger(user?.id)) throw "Sync first";
    return run("SystemHealth", { user: user.id });
  }
  if (name === "policy" && a.mode === "read" && serial && d) {
    d.policy = await run("Policy", { mode: "read" });
    opts().expert = false;
    opts().disable = true;
    save();
    return { serial, mode: access() };
  }
  if (!d || !user || stale) throw "Sync first";
  const profile = user.id;
  if (
    ["changes", "ota_report", "recommend", "compare_devices"].includes(name) &&
    (user.issues.length || user.cached)
  )
    throw "Incomplete profile";
  const ids = a.packages ?? [...selected];
  const resolve = (p) => {
    let r = rows.find((x) => x.p === p);
    if (!r) throw "Unknown package";
    return r;
  };
  const probe = (p, op, context) => {
    const archive = op === "verify_apk" ? a.archiveId : undefined;
    if (
      archive !== undefined &&
      (typeof archive !== "string" || !/^\d+$/.test(archive))
    )
      throw "Invalid archive ID";
    return run("Probe", { user: profile, package: resolve(p).p, op, archive, context });
  };
  if (libraryTools.includes(name)) {
    return run("SourceLibrary", {
      request: {
        package: resolve(a.package).p,
        user: profile,
        run: a.run,
        action: name,
        query: name === "dex_search" ? a.query : undefined,
        offset: a.offset,
        variant: a.variant,
        index: a.index,
      },
    });
  }
  if (methodTools.includes(name)) {
    const { query, owner, descriptor, dex, offset, run } = a;
    return probe(
      a.package,
      "decompile:methods:" +
        JSON.stringify({
          mode: name,
          engines: a.engines,
          variant: a.variant,
          query,
          owner,
          descriptor,
          dex,
          offset,
          run,
        }),
    );
  }
  switch (name) {
    case "oem_audit":
      return run("OemAudit");
    case "oem_profile": {
      const o = d.oem;
      return {
        ...o,
        components: Object.fromEntries(
          Object.entries(o.components).filter(([id]) =>
            Object.hasOwn(user.rows, id),
          ),
        ),
        profile,
        profiles: d.users.map((u) => ({
          id: u.id,
          work: u.work,
          issues: u.issues,
        })),
        packages: rows
          .filter(
            (r) =>
              o.prefixes.some((prefix) => r.p.startsWith(prefix)) ||
              o.components[r.p],
          )
          .map((r) => ({ package: r.p, state: r.s, role: assess(r).role })),
      };
    }
    case "decompile_dex":
      return probe(a.package, "decompile:" + (a.mode || "auto"));
    case "dex_sources":
      return run("Sources", {
        browse: {
          package: resolve(a.package).p,
          user: profile,
          run: a.run,
          variant: a.variant,
          issues: a.issues,
          remaining: a.remaining,
          index: a.index,
          offset: a.offset,
          query: a.query,
        },
      });
    case "policy":
      if (
        mcpActive !== null &&
        a.mode &&
        a.mode !== "read" &&
        a.serial !== serial
      )
        throw "Explicit serial required";
      if (a.mode && a.mode !== access()) {
        const context = planContext([profile]);
        if (
          a.mode !== "read" &&
          !(await confirmPlan(
            serial +
              " · " +
              model() +
              " · " + T("Всё устройство", "Entire device") +
              " · " + T("Выбран профиль", "Selected profile") + " #" + profile +
              " → " +
              a.mode +
              "\n" +
              T("Разрешить изменения на устройстве?", "Allow device changes?"),
          ))
        )
          throw "cancelled";
        d.policy = await run("Policy", { mode: a.mode, context });
        opts().expert = a.mode === "expert";
        opts().disable = true;
        save();
      }
      return { serial, mode: access() };
    case "analyze_device":
      if (a.knowledgeQuery !== undefined || a.evidence !== undefined)
        return compareKnowledge(a, d, user);
      return {
        ...overview(),
        oem: d.oem,
        roles: d.roles,
        roleIssues: d.roleIssues,
        critical: d.critical,
        counts: rows.reduce(
          (v, r) => ({ ...v, [r.risk]: (v[r.risk] || 0) + 1 }),
          {},
        ),
        protected: rows.map(assess).filter((x) => x.role),
      };
    case "assess_risk":
      return (ids.length ? ids.map(resolve) : rows).map(assess);
    case "recommend":
      return cleanupCandidates(rows.map(assess),a);
    case "trash":
      return rows
        .filter((r) => ["Disabled", "Uninstalled"].includes(r.s))
        .map((r) => ({
          package: r.p,
          state: r.s,
          recovery:
            r.s === "Disabled" ? "enable" : "install-existing if available",
        }));
    case "dependencies":
      return resolve(a.package).a.map(({ source, dependencies, neededBy }) => ({
        source,
        dependencies,
        neededBy,
      }));
    case "explain_package":
      return {
        ...assess(resolve(a.package)),
        knowledge: localInfo(a.package),
        knowledgeRecord: knowledgeRecord(a.package),
        catalogs: resolve(a.package).a,
        note: localStorage["note:" + a.package],
      };
    case "firmware":
      return firmwareReports();
    case "scenario": {
      const ids = scenario();
      if (!ids.length) return { matched: false };
      if (a.select) {
        importTxt(ids.join("\n"));
        return { matched: true, selected: [...selected] };
      }
      return { matched: true, packages: ids };
    }
    case "safe_apply":
    case "emergency_restore": {
      const restore = name === "emergency_restore";
      if (
        a.serial !== serial ||
        a.user !== profile ||
        user.cached ||
        user.issues.length
      )
        throw "Explicit live target required";
      if (!ids.length || new Set(ids).size !== ids.length)
        throw "Select distinct packages";
      const packages = ids.map((id) => resolve(id).p);
      const to = restore
        ? "Enabled"
        : a.to || (a.action === "remove" ? "Uninstalled" : "Disabled");
      const snapshot = restore ? a.snapshot : null;
      if (restore && !snapshot) throw "Safe snapshot ID required";
      const guided = !restore && (a.preview || a.wizard);
      if((a.trialDays!==undefined||a.resume!==undefined)&&!guided)throw Error("Wizard required");
      if(a.once&&!guided)throw "One-time approval requires the wizard";
      const once=guided&&a.once===true;
      if (guided) {
        if(a.trialDays!==undefined&&(to!=="Disabled"||!Number.isInteger(a.trialDays)||a.trialDays<1||a.trialDays>30))throw Error("trialDays");
        if(a.resume!==undefined&&(!a.resume||to!=="Uninstalled"))throw Error("resume");
        const plan = removalPlan(packages,to,profile,a.resume);
        if(a.trialDays)plan.trialDays=a.trialDays;
        if(a.resume){plan.resume=a.resume;plan.steps=["target","risk","verifyTrial","backup","confirmRemoval","remove","health","result"]}
        plan.once=once;
        if (a.preview) return plan;
        if (!once && (access()==="read" || (to==="Uninstalled" && access()==="safe")))
          throw "Set device policy first";
        planContext([profile]);
        await reviewRemoval(plan);
      }
      if (!once && access() === "read") throw "Read only";
      if (!restore && ids.some((id) => user.rows[id] !== (a.resume?"Disabled":"Enabled")))
        throw "Select enabled packages";
      if (!once && to === "Uninstalled" && !["advanced", "expert"].includes(access()))
        throw "Requires advanced mode";
      const context = planContext([profile]);
      const message = restore
        ? T(
            "Включить выбранные пакеты? Если сохранён режим «по умолчанию», приложение попробует вернуть его. Данные приложений не восстанавливаются.",
            "Enable selected packages? The app will try to restore the default setting if recorded. App data cannot be restored.",
          )
        : T(
            "Сохранить снимок, аварийный комплект и APK, затем отключить выбранные пакеты? При сбое приложение попытается вернуть пакеты и исходный режим включения. Удаление требует второго подтверждения.",
            "Save a snapshot, recovery kit and APKs, then disable these packages? On failure the app will attempt rollback including the original enabled setting. Removal needs a second confirmation.",
          );
      if (!guided &&
        !(await confirmPlan(
          [
            serial + " · #" + profile + " → " + to,
            snapshot,
            ...packages,
            message,
          ]
            .filter(Boolean)
            .join("\n"),
          undefined,
          restore ? "emergencyRestore" : "guardedApply",
        ))
      )
        throw "cancelled";
      if (guided) {
        phase = T("Снимок и APK → отключение → проверка Android","Snapshot and APKs → disable → check Android");
        footer();
      }
      stale = true;
      try {
        return await run("Guarded", {
          context,
          request: { user: profile, packages, to, snapshot, ...(a.trialDays?{trialDays:a.trialDays}:{}), ...(a.resume?{resume:a.resume}:{}), ...(once?{once:true}:{}) },
        });
      } finally {
        if (!stop)
          try {
            await sync();
          } catch {
            stale = true;
          }
      }
    }
    case "predict_impact":
    case "simulate_removal":
    case "validate_plan": {
      if (user.issues.length || user.cached) throw "Incomplete profile";
      const packages = name === "predict_impact" ? [a.package] : ids;
      if (!packages.length || new Set(packages).size !== packages.length)
        throw "Select distinct packages";
      const to =
        name === "validate_plan"
          ? a.to || (a.action === "remove" ? "Uninstalled" : "Disabled")
          : "Uninstalled";
      const goals = packages.map((id) => ({
        user: profile,
        package: resolve(id).p,
        from: user.rows[id],
        to,
        clear: false,
        stop: false,
      }));
      const live = await run("Forecast", { user: profile, goals });
      if (stop) throw "cancelled";
      return forecast(name, live, cats);
    }
    case "dependency_tree":
    case "dependency_paths": {
      resolve(a.package);
      if (user.issues.length || user.cached) throw "Incomplete profile";
      const live = await run("Links", { user: profile });
      if (stop) throw "cancelled";
      const result = dependencyReport(
        a.package,
        name,
        user.rows,
        cats,
        live,
        a.declaredOnly,
      );
      result.explorer = dependencyView(result, a);
      return result;
    }
    case "profile_dependencies": {
      if (user.issues.length || user.cached) throw "Incomplete profile";
      if (a.serviceQueries !== undefined || a.exclude !== undefined) {
        if (a.packages !== undefined) throw "Choose service queries or APK inspection";
        return serviceForecast(profile,a.serviceQueries,a.exclude ?? [],
          actions=>run("ServiceCandidates",{user:profile,actions}));
      }
      const packages = a.action === "selected" ? ids : a.packages;
      if (packages) {
        if (!packages.length || new Set(packages).size !== packages.length)
          throw "Select distinct packages";
        packages.forEach(resolve);
      }
      const live = await run("ProfileLinks", {
        user: profile,
        packages: packages ?? null,
      });
      if (stop) throw "cancelled";
      return profileEvidence(live);
    }
    case "package_links": {
      const v = await run("Links", { user: profile });
      if (a.package) {
        resolve(a.package);
        v.externalLibraries = (v.externalLibraries || []).filter(
          (x) => x.from === a.package,
        );
        v.sharedUsers = Object.fromEntries(
          Object.entries(v.sharedUsers || {}).filter(([, ids]) =>
            ids.includes(a.package),
          ),
        );
        v.items = v.items.filter(
          (x) => x.from === a.package || x.to === a.package,
        );
      }
      return v;
    }
    case "graph": {
      let live;
      try {
        live = await run("Links", { user: profile });
      } catch (e) {
        if (stop) throw e;
        live = { items: [], libraryIssue: String(e) };
      }
      return graph(a.package, live);
    }
    case "archive_versions":
      return probe(a.package, name);
    case "install_apk": {
      if (
        a.serial !== serial ||
        a.user !== profile ||
        user.cached ||
        user.issues.length ||
        !["advanced", "expert"].includes(access()) ||
        resolve(a.package).s !== "Uninstalled"
      )
        throw "Only removed packages, explicit target and advanced access required";
      const context = planContext([profile]);
      const r = await probe(a.package, "verify_apk", context);
      if (r.profileIdentity === "replaced")
        throw T("Профиль Android заменён. Восстановление заблокировано.", "Android profile was replaced. Restore blocked.");
      if (
        r.installContextAvailable !== true ||
        r.targetUser !== profile ||
        archivePeers(r) === null ||
        r.targetGeneration !== context.generations[profile] ||
        !(r.profileIdentity === "matched" && r.sourceGeneration === r.targetGeneration ||
          r.profileIdentity === "legacy" && r.sourceGeneration === null) ||
        r.package !== a.package ||
        (a.archiveId !== undefined && r.archiveId !== a.archiveId) ||
        !/^[0-9a-f]{64}$/.test(r.approvalDigest) ||
        !r.packageMatches ||
        !r.sdkSupported ||
        !r.abiSupported ||
        !r.sameBuild
      )
        throw "Incompatible archive";
      if (
        !(await confirmPlan(
          serial +
            " #" +
            profile +
            " · " +
            a.package +
            " · " +
            r.versionCode +
            " · ID " +
            r.archiveId +
            "\n" +
            (r.profileIdentity === "legacy"
              ? T("В архиве нет серийного номера профиля. Исходный профиль не подтверждён.",
                  "Archive has no profile serial. Original profile identity is unverified.") + "\n"
              : "") +
            archivePeers(r) + "\n" +
            r.signers.join("\n") +
            "\n" +
            T(
              "Установить APK из архива? Код приложения общий для всех профилей. Данные не восстановятся.",
              "Install archived APK? Code is shared across profiles. Data will not be restored.",
            ),
          T("Установить", "Install"),
          "installApk",
        ))
      )
        throw "cancelled";
      stale = true;
      const result = await run("Probe", {
        user: profile,
        package: a.package,
        op: name,
        archive: r.archiveId,
        approved: r.approvalDigest,
        context,
      });
      await sync();
      return result;
    }
    case "apk_certificates":
      return probe(a.package, "apk_view:" + JSON.stringify({ mode: name }));
    case "apk_resources":
      return probe(
        a.package,
        "apk_view:" +
          JSON.stringify({
            mode: name,
            query: a.query,
            kind: a.kind,
            offset: a.offset,
            run: a.run,
          }),
      );
    case "privacy_profile": {
      if (
        a.serial !== serial ||
        a.user !== profile ||
        !["preview", "apply", "preview_rollback", "rollback"].includes(a.action)
      )
        throw "Invalid privacy target";
      if (a.additionalPackages !== undefined) {
        const scan = d, generation = profileGeneration(d, profile);
        return privacyGroup(a, {
          resolve: p => resolve(p).p,
          check: () => {
            if (stop || stale || scan !== d || a.serial !== serial || profile !== user?.id ||
                generation !== profileGeneration(d, profile)) throw "cancelled";
          },
          run: (request, digest) => run("PrivacyProfile", {request, digest}),
          hash: value => file("rollbackDigest", value),
          confirm: group => confirmPlan([
            serial + " · #" + profile + " · " + group.plans[0].policy,
            group.rollback
              ? T("Вернуть фоновую работу выбранным приложениям?", "Restore background work for these apps?")
              : T("Ограничить фоновую работу? Уведомления могут задерживаться. При сбое приложение попробует вернуть проверенные изменения в обратном порядке. Отмена останавливает запись.", "Restrict background work? Notifications may be delayed. On failure, verified changes will be restored in reverse order where possible. Cancellation stops writes."),
            ...group.plans.map(p => p.package + " · " + p.from + " → " + p.to + "\n" + p.command),
            "SHA-256 · " + group.digest,
          ].join("\n"), undefined, group.rollback ? "privacyRollback" : "privacyApply"),
        });
      }
      const request = {
        package: resolve(a.package).p,
        user: profile,
        preset: a.preset,
        rollback: ["preview_rollback", "rollback"].includes(a.action),
      };
      const plan = await run("PrivacyProfile", { request });
      if (a.digest !== undefined && a.digest !== plan.digest)
        throw "Privacy plan changed";
      if (["preview", "preview_rollback"].includes(a.action)) return plan;
      if (!["advanced", "expert"].includes(access()))
        throw T("Нужен расширенный режим", "Requires advanced mode");
      if (
        !(await confirmPlan(
          [
            serial + " · #" + profile + " · " + request.package,
            plan.setting + " · " + plan.from + " → " + plan.to,
            T("Режим доступа", "Access policy") + " · " + plan.policy,
            plan.command,
            "SHA-256 · " + plan.digest,
            request.rollback
              ? T(
                  "Вернуть сохранённый доступ? Приложение снова сможет им пользоваться.",
                  "Restore saved access? The app will be able to use it again.",
                )
              : T(
                  "Ограничить доступ? Android может остановить приложение. Возможны пропуски уведомлений и фоновых задач.",
                  "Restrict access? Android may stop the app. Notifications and background work may be missed.",
                ),
          ].join("\n"),
          undefined,
          request.rollback ? "privacyRollback" : "privacyApply",
        ))
      )
        throw "cancelled";
      if (stop || serial !== a.serial || user?.id !== profile)
        throw "cancelled";
      return run("PrivacyProfile", { request, digest: plan.digest });
    }
    case "apk_manifest":
    case "apk_components":
    case "privacy_report":
    case "dex_scan":
    case "verify_apk":
    case "permissions":
      return probe(a.package, name);
    case "metadata": {
      const v = await probe(a.package, name);
      cacheMedia(a.package, v.metadata);
      refresh();
      return v;
    }
    case "backup_apk": {
      if (!ids.length) throw "Select packages";
      if (user.cached || user.issues.length) throw "Incomplete profile";
      const context = planContext([profile]);
      ids.forEach(resolve);
      if (
        !(await confirmPlan(
          serial + " · #" + profile + " · APK → PC\n" + ids.join("\n"),
        ))
      )
        throw "cancelled";
      let results = [];
      for (let p of ids) {
        try {
          results.push(await probe(p, name, context));
        } catch (e) {
          if (stop || targetDrift(e)) throw e;
          results.push({ package: p, error: String(e) });
        }
      }
      return results;
    }
    case "performance": {
      const {
        action,
        samples,
        intervalMs,
        id,
        before,
        package: pkg,
        user: uid,
      } = a;
      if (
        (pkg !== undefined || uid !== undefined) &&
        (action !== "record" || !pkg || !Number.isInteger(uid))
      )
        throw T(
          "Для записи укажите пакет и профиль вместе",
          "Set both package and profile when recording",
        );
      return run("Performance", {
        request: {
          action,
          samples,
          intervalMs,
          id,
          before,
          package: pkg,
          user: uid,
        },
      });
    }
    case "storage":
      return run("Storage");
    case "health_check":
      await sync();
      if (stale) throw "offline";
      return {
        health: await run("Storage"),
        profiles: overview().profiles,
        issues: d.issues,
        roles: d.roles,
      };
    case "compare_packages": {
      if (
        a.serial !== serial ||
        a.user !== profile ||
        !Number.isInteger(profile) ||
        user.issues.length ||
        user.cached
      )
        throw T("Обновите активный профиль", "Refresh the active profile");
      if (
        !a.packages ||
        ids.length < 2 ||
        ids.length > 4 ||
        new Set(ids).size !== ids.length
      )
        throw T(
          "Выберите от двух до четырёх разных пакетов",
          "Select two to four distinct packages",
        );
      const targets = ids.map(resolve);
      const entries = [];
      const current = user;
      const check = () => {
        if (stop || stale || user !== current || serial !== a.serial)
          throw "cancelled";
      };
      for (const r of targets) {
        check();
        const { role, confidence } = assess(r);
        const meta = {
          package: r.p,
          state: r.s,
          category: r.cat,
          rating: r.risk,
          role: role || null,
          confidence,
        };
        let data;
        phase =
          T("Чтение манифестов", "Reading manifests") +
          " · " +
          (entries.length + 1) +
          " / " +
          targets.length +
          " · " +
          r.p;
        if ($("#phase")) $("#phase").textContent = phase;
        try {
          data = await probe(r.p, "apk_components");
        } catch (e) {
          check();
          if (
            /cancelled|offline|unauthorized|transport|timeout|stale|changed during|mismatch/i.test(
              String(e),
            )
          )
            throw e;
          entries.push({ meta, error: String(e) });
          continue;
        }
        check();
        entries.push({ meta, apk: summarizePackage(data, r.p, profile) });
      }
      return packageComparison(serial, profile, entries, !!a.differencesOnly);
    }
    case "compare_devices": {
      const source = user, scan = d, first = serial, peer = a.other, peerProfile = a.otherUser ?? profile;
      if (!Number.isInteger(peerProfile) || peerProfile < 0 || peerProfile > 0xffffffff)
        throw T("Неверный номер профиля", "Invalid profile number");
      if (first === peer || !devices.some((x) => x[0] === peer && x[1] === "device"))
        throw T("Выберите второе подключённое устройство", "Select another connected device");
      const other = await invoke("run", {
        id: ++op, serial: peer, job: { kind: "Scan" },
      });
      const u = other.users.find((x) => x.id === peerProfile);
      if (stop) throw "cancelled";
      if (stale || user !== source || d !== scan || serial !== first ||
          !u || u.issues.length || u.cached || source.issues.length || source.cached)
        throw T("Профиль недоступен или данные устарели", "Profile unavailable or stale");
      return a.detailed ? deviceComparison(scan, other, source, u, first, peer) : diff(source.rows, u.rows);
    }
    case "ota_report":
    case "changes": {
      const id = a.id || (await file("snapshots", serial))[0];
      if (!id) throw "No snapshot";
      const old = await saved(id),
        next = a.other ? await saved(a.other) : d;
      const result = otaComparison(
        old,
        next,
        profile,
        snapshotRows(old),
        a.other ? snapshotRows(next) : user.rows,
        community,
        a.transition,
      );
      if (name === "ota_report") {
        if(a.recovery!==undefined) {
          if(!a.other || !a.recovery || a.recovery===id || a.recovery===a.other) throw "Choose before, after and recovery snapshots";
          const live = a.recovery==="current";
          const last = live ? d : await saved(a.recovery);
          result.recovery = {id:a.recovery,...recoveryEvidence(result,next,last,live?user.rows:snapshotRows(last))};
        }
        return { ...result, id, other: a.other || null };
      }
      const {
        versions,
        versionChanges,
        ratings,
        firmwareChanged,
        changes,
        profileIdentity,
        sourceGeneration,
        targetGeneration,
        notices,
      } = result;
      return {
        mode: "changes",
        profile,
        id,
        other: a.other || null,
        versions,
        versionChanges,
        ratings,
        firmwareChanged,
        changes,
        profileIdentity,
        sourceGeneration,
        targetGeneration,
        notices,
      };
    }
    case "restore_selected": {
      if (
        !["preview", "apply"].includes(a.action) ||
        !serial ||
        a.serial !== serial ||
        !Number.isInteger(profile) ||
        a.user !== profile ||
        !Array.isArray(a.packages) ||
        !a.packages.length
      )
        throw T(
          "Укажите профиль и выделите пакеты",
          "Specify a profile and select packages",
        );
      if (user.cached || user.issues.length) throw "Incomplete profile";
      const request = {
        serial,
        user: profile,
        packages: [...a.packages],
        snapshot: a.snapshot,
        batch: a.batch,
      };
      const plan = await run("RestorePlan", { request });
      const notes = [
        T("Снимок", "Snapshot") + " · " + plan.snapshot + " · #" + profile,
      ];
      if (plan.profileIdentity !== "matched") {
        const warning = plan.profileIdentity === "replaced"
          ? T("Профиль заменён", "Profile replaced")
          : T("Не удалось сверить серийный номер профиля", "Profile serial could not be verified");
        if (a.action === "apply") throw warning;
        notes.push(warning);
      }
      if (plan.batch) notes.push(T("Партия", "Batch") + " · " + plan.batch);
      if (!plan.sameBuild)
        notes.push(
          T("Сборка отличается или неизвестна", "Build differs or unknown"),
        );
      if (plan.unchanged.length)
        notes.push(
          T("Уже совпадают", "Already matched") +
            " · " +
            plan.unchanged.join(", "),
        );
      // Rust rechecks the source digest at commit. Bind the public preview
      // separately to the commands, risk assessment and current policy.
      const selection = { request, digest: plan.digest };
      let digest;
      const checkPreview = async (execution) => {
        digest = await file("rollbackDigest", JSON.stringify([
          "restore-selected-v2", request, plan, execution,
        ]));
        if (a.expectedDigest !== undefined && a.expectedDigest !== digest)
          throw T("План изменился. Повторите просмотр.", "Plan changed. Preview again.");
        notes.push("SHA-256 · " + digest);
      };
      if (!plan.goals.length) await checkPreview(null);
      const result = plan.goals.length
        ? await perform(plan.goals, notes, a.action === "preview", {
            selection, identities: new Map([[profile, plan.profileIdentity]]), checkPreview,
          })
        : { applied: 0, applicable: [], notes, summary: [], blocked: plan.profileIdentity !== "matched" };
      if (!result) throw "cancelled";
      return { mode: name, action: a.action, request, ...plan, ...result, digest };
    }
    case "rollback": {
      if(a.recoveryCenter){
        if(a.action!=="list"||a.serial!==serial||a.user!==profile||user.cached||user.issues.length)throw Error("Explicit live target required");
        return recoveryView();
      }
      if (mcpActive !== null && a.action === "apply" && a.serial !== serial)
        throw "Explicit serial required";
      if (a.user !== undefined && (!Number.isInteger(a.user) || a.user !== profile))
        throw "Profile mismatch";
      const list = await batches(a.user);
      if (a.action === "list") {
        if (a.expectedDigest !== undefined) throw "Preview or apply required";
        return list;
      }
      const b = a.batch ? list.find((x) => x.batch === a.batch) : list[0];
      if (!b) throw "Batch missing";
      await sync();
      if (stop) throw "cancelled";
      if (stale) throw "offline";
      if (a.user !== undefined && user?.id !== a.user) throw "Profile mismatch";
      const grouped = new Map(), goals = [], profiles = [];
      const notes = [
        T("Партия", "Batch") + " · " + b.batch,
        T("Снимок", "Snapshot") + " · " + b.snapshot,
        a.user === undefined
          ? T("Все профили партии", "All profiles in batch")
          : T("Только профиль", "Only profile") + " #" + a.user,
      ];
      for (let g of b.verified) {
        const u = available().find((x) => x.id === g.user && !x.cached);
        if (u?.rows[g.package] !== g.to) {
          notes.push(T("Пропущено", "Skipped") + " #" + g.user + " " + g.package);
          continue;
        }
        if (!grouped.has(g.user)) grouped.set(g.user, []);
        grouped.get(g.user).push(g.package);
      }
      const identities = new Map();
      for (const [id, packages] of grouped) {
        const request = { serial, user: id, packages, batch: b.batch };
        const plan = await run("RestorePlan", { request });
        identities.set(id, plan.profileIdentity);
        if (stop) throw "cancelled";
        if (plan.snapshot !== b.snapshot || plan.goals.length !== packages.length)
          throw "Batch changed. Preview again.";
        if (!plan.sameBuild)
          notes.push(T("Сборка отличается или неизвестна", "Build differs or unknown") + " #" + id);
        profiles.push({ request, digest: plan.digest });
        goals.push(...plan.goals);
      }
      let digest;
      const checkPreview = async (execution) => {
        digest = await file("rollbackDigest", JSON.stringify([
          "rollback-v1", a.user ?? null, b.batch, b.snapshot,
          b.verified.map((g) => [g.user, g.package, g.from, g.to]),
          profiles.map((p) => [p.request.user, p.digest, identities.get(p.request.user)]),
          execution,
        ]));
        if (a.expectedDigest !== undefined && a.expectedDigest !== digest)
          throw T(
            "План отката изменился. Повторите просмотр.",
            "Rollback plan changed. Preview again.",
          );
      };
      const result = await perform(goals, notes, a.action !== "apply", {
        selection: { profiles }, identities, checkPreview,
      });
      if (!result) throw "cancelled";
      return { ...result, mode: name, action: a.action, digest, batch: b.batch,
        allProfiles: a.user === undefined, snapshot: b.snapshot, profiles: [...grouped.keys()] };
    }
    case "presets": {
      const device = serial, generation = profileGeneration(d, profile);
      const key = "presets:" + JSON.stringify([device, profile]);
      const original = localStorage[key], list = JSON.parse(original || "[]");
      if (a.action === "list") return list;
      if (!["save", "load", "delete"].includes(a.action)) throw "Unknown preset action";
      if (!a.name?.trim()) throw T("Введите название", "Name required");
      const item = list.find((x) => x.name === a.name);
      if (!item && a.action !== "save") throw T("Сценарий не найден", "Unknown preset");
      const check = () => {
        if (stale || serial !== device || user?.id !== profile ||
            profileGeneration(d, profile) !== generation || localStorage[key] !== original)
          throw T("Профиль или список изменился", "Profile or list changed");
      };
      const title = [device, profile, JSON.stringify(a.name)].join(" · ");
      if (a.action === "load") {
        if (user.cached || user.issues.length) throw "Incomplete profile";
        if (item.generation == null || generation === null) {
          if (!(await confirmPlan(
            T("Исходный профиль не подтверждён. Заменить выделение?",
              "Original profile identity is unverified. Replace selection?") +
            "\n" + title + "\n" + item.packages.join("\n"),
          ))) throw "cancelled";
          check();
        } else if (item.generation !== generation)
          throw T("Профиль Android заменён", "Android profile was replaced");
        let skipped = importTxt(item.packages.join("\n"));
        return { selected: [...selected], skipped };
      }
      const next = list.filter((x) => x.name !== a.name);
      if (a.action === "save") {
        if (!ids.length) throw "Empty selection";
        ids.forEach(resolve);
        next.push({ name: a.name, packages: [...new Set(ids)], generation });
      }
      if (item) {
        const prompt = a.action === "save"
          ? T("Перезаписать сценарий?", "Replace preset?")
          : T("Удалить сценарий?", "Delete preset?");
        if (!(await confirmPlan([prompt, title, ...item.packages,
          ...(a.action === "save" ? [T("Новый состав", "New selection"), ...ids] : []),
        ].join("\n")))) throw "cancelled";
        check();
      }
      localStorage[key] = JSON.stringify(next);
      return next;
    }
    case "view": {
      // Validate the entire request before publishing any part of the change.
      if (a.favorite !== undefined) resolve(a.favorite);
      const v = { ...opts().view };
      for (let k of [
        "sort",
        "secondary",
        "compact",
        "favorites",
        "hideCategory",
        "hideRisk",
        "width",
        "nameWidth",
        "groupWidth",
        "riskWidth",
        "checkWidth",
      ])
        if (a[k] !== undefined) v[k] = a[k];
      if (a.favorite) {
        let f = new Set(v.star || []);
        if (f.has(a.favorite)) f.delete(a.favorite);
        else f.add(a.favorite);
        v.star = [...f];
      }
      opts().view = v;
      save();
      refresh();
      return v;
    }
  }
}
function resultView(data = JSON.parse(report)) {
  if (data?.mode === "presets") {
    if (!data.items.length) return esc(T("Нет сценариев", "No presets"));
    return '<div class="reportList">' + data.items.map((item, i) =>
      '<div class="row"><details><summary>' + esc(item.name) +
      " · " + item.packages.length + "</summary><pre>" +
      esc(item.packages.join("\n")) + "</pre></details>" +
      btn("x:presets:load:" + i, T("Загрузить", "Load"), "accent") +
      btn("x:presets:delete:" + i, T("Удалить", "Delete"), "outline") +
      "</div>").join("") + "</div>";
  }
  if (data?.mode === "knowledge") return knowledgePanel(data);
  if (data?.mode === "knowledge_update") return catalogPanel(data);
  if (data?.mode === "clientAccess") return clientAccessPanel(data);
  if (data?.mode === "reference") return referencePanel(data);
  const items = Array.isArray(data)
    ? data
    : data?.changes || data?.protected || [];
  const list = items.filter(
    (x) => x?.package && user && Object.hasOwn(user.rows, x.package),
  );
  const raw = '<pre id="result" tabindex="0" role="region" aria-label="JSON">' + esc(report) + "</pre>";
  const analysis = analysisPanel(data, raw);
  if (analysis) return analysis;
  if (!list.length) return raw;
  return (
    '<div class="reportList">' +
    list
      .map(
        (x) =>
          '<div class="row">' +
          btn("x:open:" + encodeURIComponent(x.package), x.package, "accent") +
          "<small>" +
          esc(
            [
              x.decision && adviceLabel(x.decision),
              x.name,
              x.before && stateName(x.before),
              x.after && "→ " + stateName(x.after),
              x.state && stateName(x.state),
              x.rating,
              x.role,
              x.impact,
              x.decision && x.reasons.map(adviceLabel).join(" · "),
              x.description?.text !== x.impact && x.description?.text?.slice(0,180),
            ]
              .filter(Boolean)
              .join(" · "),
          ) +
          "</small></div>",
      )
      .join("") +
    "</div><details><summary>JSON</summary>" +
    raw +
    "</details>"
  );
}
function center(card) {
  const data = report && JSON.parse(report);
  const rollback = data?.mode === "rollback" && data.action === "preview" ? data : null;
  const b = (id, label, style = "outline") =>
    btn("x:" + id, label, style, "", busy);
  const input = (key, label, type = "text", value = "") =>
    '<input type="' +
    type +
    '" id="z' +
    key +
    '" value="' + esc(value) + '" placeholder="' +
    esc(label) +
    '" aria-label="' +
    esc(label) +
    '">';
  const row = (...args) => '<div class="row">' + args.join("") + "</div>";
  const pane = (title, ...items) => card(title, row(...items));
  let v = opts().view || {},
    columns = ["p", "name", "s", "cat", "risk"].map((k, i) => [
      k,
      [
        "ID",
        T("Имя", "Name"),
        T("Статус", "State"),
        T("Группа", "Group"),
        T("Риск", "Risk"),
      ][i],
    ]);
  return (
    (d
      ? card(
          esc(model()) + " · " + esc(serial),
          row(
            ...modes.map((k, i) =>
              b(
                "policy:" + k,
                modeNames()[i],
                access() === k ? "primary" : "outline",
              ),
            ),
          ) +
            "<p>" +
            esc(d.props["ro.build.fingerprint"]) +
            "</p>" +
            row(
              ...user.counts.map(
                (n, i) =>
                  '<strong class="metric">' +
                  n +
                  " <small>" +
                  [
                    T("всего", "total"),
                    T("установлено", "installed"),
                    T("активно", "active"),
                    T("отключено", "disabled"),
                  ][i] +
                  "</small></strong>",
              ),
            ) +
            row(
              b(
                "reactivation_history",
                T("Повторная активация и OTA", "Reactivations and OTA") +
                  " · " +
                  (d.reactivation?.unread || 0),
                d.reactivation?.unread ? "warn" : "outline",
              ),
              b("oem_catalog", T("Каталог OEM", "OEM catalog")),
              b("oem_audit", T("Аудит OEM", "OEM audit")),
              b("oem_profile", "OEM · " + (d.oem?.family || "—")),
              b("analyze_device", T("Диагностика", "Inventory")),
              b("health_check", T("Проверить систему", "Health check")),
              b("system_health", T("Системные службы", "System services")),
              b(
                "safe_apply:disable",
                T("Отключить с проверкой", "Verified disable"),
              ),
              b(
                "safe_apply:remove",
                T("Удалить с проверкой", "Verified removal"),
                "warn",
              ),
              b("storage", T("Память и заряд", "Storage and battery")),
              b("recommend", T("К изучению", "Review")),
              b("assess_risk", T("Риски выделения", "Selection risks")),
              b(
                "simulate_removal",
                T("Симуляция удаления", "Simulate removal"),
              ),
              b(
                "validate_plan:disable",
                T("Проверить отключение", "Check disable plan"),
              ),
              b(
                "validate_plan:remove",
                T("Проверить удаление", "Check removal plan"),
              ),
            ),
        )
      : pane(
          T("Справка", "Reference"),
          b("oem_catalog", T("Каталог OEM", "OEM catalog")),
        )) +
    card(T("Проверка сборок и движков", "Build and engine checks"),
      "<p>"+T("Вставьте два отчёта JSON для одной платформы и одного коммита. Сравнение не проверяет происхождение файлов.",
              "Paste two JSON reports for one target and commit. Comparison does not verify provenance.")+"</p>"+
      ["left","right"].map((key,i)=>{
        const title=i?T("Второй отчёт","Second report"):T("Первый отчёт","First report");
        return '<textarea id="z'+key+'" rows="2" style="width:100%" maxlength="12000" placeholder="'+title+'" aria-label="'+title+'"></textarea>';
      }).join("")+row(b("build_compare",T("Сравнить сборки","Compare builds")),
        b("dex_engines_status",T("Проверить файлы DEX-движков","Verify DEX engine files")))) +
    card(T("Симуляция OEM без устройства", "Offline OEM simulation"),
      "<p>" + T("Введите только свойства из каталога, по одному ключ=значение на строку. Не вставляйте полный дамп.",
        "Enter only catalog properties, one key=value per line. Do not paste a full dump.") +
      '</p><textarea id="zoemSample" maxlength="4096" rows="3" style="width:100%" placeholder="ro.product.brand=Samsung" aria-label="' +
      T("Свойства OEM", "OEM properties") + '"></textarea>' +
      b("oem_catalog:simulate", T("Проверить образец", "Analyze sample"))) +
    (d
      ? pane(
          T("Производительность устройства", "Device performance"),
          input(
            "perfPackage",
            T("Пакет · необязательно", "Package · optional"),
          ),
          input(
            "perfSamples",
            T("Замеры · 2–120 (5)", "Samples · 2–120 (5)"),
            "number",
          ),
          input(
            "perfInterval",
            T(
              "Интервал, мс · 1000–30000 (2000)",
              "Interval, ms · 1000–30000 (2000)",
            ),
            "number",
          ),
          b("performance:record", T("Записать серию", "Record series")),
          b("performance:history", T("История замеров", "Measurement history")),
          "<small>" +
            T(
              "Общие показатели охватывают все профили. Для приложения используется выбранный профиль. Имена процессов и служб сохраняются локально.",
              "System metrics cover all profiles. App metrics use the selected profile. Process and service names are saved locally.",
            ) +
            "</small>",
        )
      : "") +
    (!d
      ? pane(
          T("Аварийный комплект из снимка", "Offline recovery kit"),
          input("kitSerial", T("Серийный номер", "Serial")),
          input("kitProfile", T("ID профиля", "Profile ID"), "number"),
          input("safePoint", T("ID снимка", "Snapshot ID")),
          input(
            "kitPackages",
            T("Пакеты через пробел", "Space-separated packages"),
          ),
          b("recovery_kit", T("Создать комплект", "Create kit")),
          input("verifyKit", T("ID комплекта", "Kit ID")),
          b("recovery_kit:verify", T("Проверить комплект", "Verify kit")),
        )
      : "") +
    pane(
      T("Проверка внешнего архива", "External archive check"),
      "<p>" +
        T(
          "Выберите один APK, все части split APK или один APKS, APKM, XAPK. Без установки.",
          "Select one APK, all split APKs or one APKS, APKM or XAPK. No installation.",
        ) +
        "</p>",
      ...(d ? [
        "<p>" + T(
          "Для моделирования APKS можно указать страну пользователя и группы устройства. Пустое поле означает, что данных нет. Введите [] для устройства без групп.",
          "Optionally simulate APKS delivery with a user country and device groups. Blank means unknown. Enter [] for no groups.",
        ) + "</p>",
        input("apksCountry", T("Страна, например DE", "Country, e.g. DE")),
        input("apksGroups", T("Группы через запятую", "Comma-separated groups")),
      ] : []),
      b("inspect_archive", T("Выбрать файлы", "Choose files")) +
        (d ? b("inspect_archive:device", T("Подобрать APKS для устройства", "Match APKS to device")) : ""),
    ) +
    pane(
      T("Зашифрованная копия APK", "Encrypted APK backup"),
      ...(!d
        ? [
            input("transferSerial", T("Устройство", "Serial")),
            input("transferUser", T("Профиль", "Profile"), "number"),
          ]
        : []),
      input("transferPackage", T("Имя пакета", "Package ID")),
      input("generation", T("ID версии для экспорта", "Archive ID for export")),
      b("archive_transfer:export", T("Зашифровать", "Encrypt")),
      input(
        "transferToken",
        T("ID переноса или диалог", "Transfer ID or dialog"),
      ),
      b("archive_transfer:import", T("Импортировать", "Import")),
    ) +
    (report
      ? card(
          T("Результат", "Result"),
          '<div id="centerReport">' + resultView(data) + "</div>" +
            b("close", T("Закрыть", "Close")),
        )
      : "") +
    (d
      ? pane(
          T("Восстановление", "Recovery"),
          b("trash", T("Корзина", "Trash")),
          input("safePoint", T("ID снимка", "Snapshot ID")),
          b(
            "recovery_kit",
            T("Создать аварийный комплект", "Create recovery kit"),
          ),
          input("verifyKit", T("ID комплекта", "Kit ID")),
          b("recovery_kit:verify", T("Проверить комплект", "Verify kit")),
          b(
            "emergency_restore",
            T("Аварийный возврат выделенных", "Emergency restore selection"),
            "warn",
          ),
          box("zrollbackAll", T("Откат по всем профилям партии", "Undo across all batch profiles"), rollback?.allProfiles),
          b("rollback:list", T("Список партий", "Batches")),
          input("batch", T("ID или последняя", "ID or latest"), "text", rollback?.batch),
          b("rollback:preview", T("План", "Preview")),
          b("rollback:apply", T("Отменить партию", "Undo batch"), "warn"),
        ) +
        pane(
          T("Выборочный откат", "Selective restore") +
            " · #" +
            user.id +
            " · " +
            T("выделено", "selected") +
            " " +
            selected.size,
          b(
            "restore_selected:sources",
            T("Снимки и партии", "Snapshots and batches"),
          ),
          input("source", T("ID снимка или партии", "Snapshot or batch ID")),
          b(
            "restore_selected:snapshot",
            T("План по снимку", "Preview snapshot"),
          ),
          b("restore_selected:batch", T("План по партии", "Preview batch")),
        ) +
        pane(
          T("Сравнение", "Compare"),
          b(
            "compare_packages",
            T("Сравнить выбранные приложения", "Compare selected apps") +
              " · " +
              selected.size,
          ),
          box(
            "zdiffOnly",
            T("Скрыть совпадения", "Hide identical rows"),
            false,
          ),
          input("id", T("Снимок или последний", "Snapshot or latest")),
          input("other", T("Второй или текущее", "Second or current")),
          b("changes", T("Изменения", "Changes")),
          select("ztransition",[["unknown",T("Способ не указан","Method unknown")],["sdkImage",T("Замена образа SDK","SDK image replacement")],["ota","OTA"]],"unknown",T("Заявленный способ","Declared method")),
          input("recovery",T("Снимок возврата или current","Recovery snapshot or current")),
          b("ota_report", T("Прошивка и OTA", "Firmware and OTA")),
          select(
            "zdevice",
            devices.filter((x) => x[0] !== serial && x[1] === "device").map((x) => [x[0], x[0]]),
            "",
            T("Второе устройство", "Second device"),
          ),
          input("otherProfile", T("Профиль второго устройства", "Second device profile"), "number", user.id),
          b("compare_devices", T("Сравнить устройства", "Compare devices")),
        ) +
        pane(
          T("Сценарии выделения", "Selection presets"),
          input("name", T("Название", "Name")),
          ...["list", "save", "load", "delete"].map((k, i) =>
            b(
              "presets:" + k,
              [
                T("Список", "List"),
                T("Сохранить", "Save"),
                T("Загрузить", "Load"),
                T("Удалить", "Delete"),
              ][i],
            ),
          ),
          b("backup_apk", T("Сохранить APK", "Back up APK")),
        ) +
        pane(
          T("Таблица", "Table"),
          select("zsort", columns, v.sort, T("Сортировка", "Sort by")),
          select("zsecondary", columns, v.secondary, T("Затем по", "Then by")),
          box("zcompact", T("Компактно", "Compact"), v.compact),
          box("zfavorites", "★", v.favorites),
          box("zhideCategory", T("Без групп", "Hide groups"), v.hideCategory),
          box("zhideRisk", T("Без оценок", "Hide ratings"), v.hideRisk),
          input("nameWidth", T("Имя, px", "Name, px"), "number", v.nameWidth),
          input("groupWidth", T("Группа, px", "Group, px"), "number", v.groupWidth),
          input("riskWidth", T("Риск, px", "Risk, px"), "number", v.riskWidth),
          input("checkWidth", T("Выбор, px", "Select, px"), "number", v.checkWidth),
          input("width", T("Статус, px", "Status, px"), "number", v.width),
          b("view", T("Применить", "Apply")),
        )
      : "") +
    pane(
      "ADB · Wi-Fi",
      select(
        "zknown",
        [
          ["", T("Сохранённые", "Saved")],
          ...(pref.endpoints || []).map((x) => [x, x]),
        ],
        "",
        T("Сохранённые адреса ADB", "Saved ADB endpoints"),
      ),
      input("addr", "IP:port"),
      input("pin", "PIN", "password"),
      ...["discover", "pair", "connect", "disconnect", "forget", "list"].map((k, i) =>
        b(
          "wireless:" + k,
          [
            T("Найти", "Discover"),
            T("Сопряжение", "Pair"),
            T("Подключить", "Connect"),
            T("Отключить", "Disconnect"),
            T("Забыть", "Forget"),
            T("Список", "List"),
          ][i],
        ),
      ),
    ) +
    (d && user ? pane(T("Прогноз служб без отключения", "Service availability preview"),
      input("serviceQueries", T("Пакет действие [optional] · разделитель ;", "Package action [optional] · separate with ;")),
      input("serviceExclude", T("Исключить пакеты через запятую", "Exclude packages, comma separated")),
      b("profile_dependencies:services",T("Проверить службы","Check services"))) : "") +
    pane(
      T("База знаний", "Knowledge base"),
      knowledgeFilter(),
      b("knowledge", T("Найти", "Search")),
      d && user ? b("analyze_device:knowledge", T("Сверить с профилем", "Compare with profile")) : "",
      b(
        "knowledge_update:status",
        T("Версия и обновления", "Version and updates"),
      ),
    ) +
    pane(
      "CheKak · MCP",
      b(
        "dex_engines_setup",
        T(
          "Установить JADX, CFR и Vineflower",
          "Install JADX, CFR and Vineflower",
        ),
      ),
      b("jadx_setup", T("Установить JADX · 75 МБ", "Install JADX · 75 MB")),
      b("firmware", T("Отчёты прошивки", "Firmware reports")),
      b("scenario", T("Подобрать сценарий", "Match scenario")),
      b("scenario:load", T("Выделить по сценарию", "Select scenario")),
      b("package_links", T("Связи Android", "Android links")),
      b(
        "profile_dependencies:selected",
        T("Связи APK выделенных", "Selected APK links"),
      ),
      b(
        "profile_dependencies:all",
        T("Связи APK всего профиля", "Full profile APK links"),
      ),
      b("graph", T("Граф зависимостей", "Dependency graph")),
      b("activity", T("Журнал MCP", "MCP activity")),
      b("clientAccess", T("Права клиента MCP", "MCP client permissions")),
      b("reference", T("Справка и шаблоны MCP", "MCP guides and prompts")),
    )
  );
}
async function centerAction(k) {
  if (["x:safe_apply:disable","x:safe_apply:remove"].includes(k))
    return startWizard([...selected],null,k.endsWith(":remove")?"Uninstalled":"Disabled");
  const [, name, action] = k.split(":"),
    field = (x) => $("#z" + x)?.value || "";
  if (name === "clientAccess") return clientAccessAction(action);
  if (name === "reference") return referenceAction(action, k.split(":")[3]);
  if (name === "explore") return exploreAction(action, k.split(":")[3]);
  if (name === "devicePage") {
    const data = JSON.parse(report);
    if (data.mode !== "compare_devices") return;
    $("#deviceComparison").outerHTML = deviceComparisonPanel(data, Number(action));
    $("#deviceComparison").focus();
    return;
  }
  if (name === "cmpPage") {
    const data = JSON.parse(report);
    if (data.mode !== "compare_packages") return;
    $("#pkgComparison").outerHTML = comparisonPanel(data, Number(action));
    $("#pkgComparison").focus();
    return;
  }
  if (name === "open") {
    focus = decodeURIComponent(action);
    reset();
    query = focus;
    tab = 0;
    return render();
  }
  if (name === "close") {
    report = "";
    return render();
  }
  const a = {
    action,
    mode: action,
    serial,
    user: user?.id,
    select: action === "load",
    package:
      ["graph", "package_links"].includes(name) && action !== "one"
        ? ""
        : focus,
    addr: field("addr") || field("known"),
    pin: field("pin"),
    batch: field("batch"),
    source: k.split(":")[3] === undefined ? field("source") : "",
    snapshot: field("safePoint"),
    id: field("id"),
    other: field(["changes", "ota_report"].includes(name) ? "other" : "device"),
    query: field("search"),
    name: field("name"),
  };
  if (name === "build_compare") { a.left=field("left"); a.right=field("right"); }
  if (name === "ota_report") {
    a.transition=field("transition")||"unknown";
    if(field("recovery").trim()) a.recovery=field("recovery").trim();
  }
  if (name === "profile_dependencies" && action === "services") {
    a.serviceQueries = field("serviceQueries").split(";").map(v=>v.trim()).filter(Boolean);
    a.exclude = field("serviceExclude").split(",").map(v=>v.trim()).filter(Boolean);
  }
  if (name === "oem_catalog" && action === "simulate") {
    a.sample = field("oemSample").trim();
    if (!a.sample) throw T("Введите свойства OEM", "Enter OEM properties");
  }
  if (name === "compare_devices") {
    a.detailed = true;
    const input = $("#zotherProfile");
    a.otherUser = input?.validity?.badInput ? NaN : Number(input?.value || user.id);
  }
  if (["dependency_tree", "dependency_paths"].includes(name)) {
    if (action === "graph") a.package = field("graphRoot");
    a.query = "";
  }
  if (name === "inspect_archive") {
    if (action !== "device") a.serial = "";
    else {
      const country = field("apksCountry").trim();
      const groups = field("apksGroups").trim();
      if (country) a.country = country.toUpperCase();
      if (groups) a.deviceGroups = groups === "[]" ? [] : groups.split(",").map((s) => s.trim());
    }
  }
  if (name === "reactivation_history" && action === "ack") {
    const prev = JSON.parse(report);
    if (prev.mode !== "reactivation_history") throw "History required";
    a.acknowledge = prev.events[Number(k.split(":")[3])]?.id;
    if (!a.acknowledge) throw "Event required";
  }
  if (name === "rollback") {
    if ($("#zrollbackAll")?.checked) delete a.user;
    else if (!Number.isInteger(a.user)) throw "Profile required";
  }
  if (name === "compare_packages") {
    a.packages = [...selected];
    a.differencesOnly = !!$("#zdiffOnly")?.checked;
  }
  if (name === "performance") {
    a.id = undefined;
    a.package = undefined;
    a.user = undefined;
    if (action === "history" && field("perfBefore"))
      a.before = field("perfBefore");
    if (action === "record") {
      a.package = field("perfPackage").trim() || undefined;
      if (a.package) a.user = user.id;
      a.samples = Number(field("perfSamples") || 5);
      a.intervalMs = Number(field("perfInterval") || 2000);
    }
    if (["show", "compare"].includes(action)) {
      const previous = JSON.parse(report);
      if (previous.mode !== "performance_history") throw "History required";
      a.id = previous.series[Number(k.split(":")[3])]?.id;
      if (action === "compare") a.before = field("perfBefore");
    }
  }
  if (name === "archive_transfer") {
    const generation = k.split(":")[3];
    if (generation !== undefined) {
      const prev = JSON.parse(report);
      if (
        prev.mode !== "archive_versions" ||
        prev.profile !== user?.id ||
        !prev.versions.some(
          (v) => v.archiveId === generation && v.status === "unchecked",
        )
      )
        throw "Invalid archive selection";
      a.package = prev.package;
      a.archiveId = generation;
    } else {
      if (!d) {
        a.serial = field("transferSerial").trim();
        a.user = /^\d+$/.test(field("transferUser"))
          ? Number(field("transferUser"))
          : null;
      }
      a.package = field("transferPackage").trim();
      if (action === "export") a.archiveId = field("generation").trim();
      else a.transferId = field("transferToken").trim() || undefined;
    }
  }
  if (name === "recovery_kit" && action === "recheck") {
    const previous = JSON.parse(report);
    const kit = previous.mode === "safe_apply" ? previous.kit : previous;
    if (kit?.mode !== "recovery_kit" || !kit.kitId) throw "Recovery kit required";
    const {serial, profile, snapshot, packages} = kit.manifest;
    Object.assign(a, {serial, user:profile, snapshot, packages, verifyKit:kit.kitId});
  } else if (name === "recovery_kit") {
    if (action === "verify") {
      a.verifyKit = field("verifyKit").trim();
      if (!a.verifyKit) throw T("Нужен ID комплекта", "Kit ID required");
    }
    if (d) a.packages = [...selected];
    else {
      a.serial = field("kitSerial").trim();
      a.user = /^\d+$/.test(field("kitProfile"))
        ? Number(field("kitProfile"))
        : null;
      a.packages = field("kitPackages").trim().split(/\s+/).filter(Boolean);
    }
  }
  if (["verify_apk", "install_apk"].includes(name) && action) {
    const previous = JSON.parse(report);
    if (
      previous.mode !== "archive_versions" ||
      previous.profile !== user.id ||
      !previous.versions.some(
        (v) => v.archiveId === action && v.status === "unchecked",
      )
    )
      throw "Invalid archive selection";
    a.package = previous.package;
    a.archiveId = action;
  }
  if (name === "apk_resources") {
    a.query = "";
    if (action) {
      const prev = JSON.parse(report);
      a.package = prev.package;
      a.run = prev.run;
      if (action === "search") {
        a.query = field("resource");
        a.kind = field("resourceType");
      } else {
        a.query = prev.query;
        a.kind = prev.kind;
        a.offset =
          action === "next" ? prev.next : Math.max(0, prev.offset - 80);
      }
    }
  }
  if (methodTools.includes(name)) {
    a.query = "";
    if (action) {
      const prev = JSON.parse(report);
      const row = prev.rows?.[Number(k.split(":")[3])];
      a.package = prev.package;
      a.run = prev.run;
      if (action === "stub") {
        const hint = prev.unresolved?.[Number(k.split(":")[3])]?.methodHints?.[Number(k.split(":")[4])];
        if (name !== "dex_methods" || prev.mode !== "dex_quality_report" ||
            !hint?.query || !prev.methodRun || prev.profile !== a.user)
          throw T("Обновите отчёт качества", "Refresh the quality report");
        a.run = prev.methodRun;
        a.query = hint.query;
      }
      if (action === "class") {
        a.owner = row.owner;
        a.dex = row.dex;
      }
      if (action === "method") {
        a.descriptor = row.descriptor || row.caller;
        a.dex = row.dex;
      }
      if (action === "target") a.descriptor = row.target;
      if (action === "engines") {
        a.engines = true;
        a.variant = prev.variant;
      }
      if (action === "variant") {
        a.variant = k.split(":")[3];
        a.engines = prev.engines;
      }
      if (
        action === "selected" ||
        action === "variant" ||
        action === "engines"
      ) {
        a.descriptor = prev.descriptor;
        a.dex = prev.dex;
      }
      if (["search", "next", "back"].includes(action)) {
        Object.assign(a, {
          dex: prev.dex,
          owner: prev.owner,
          descriptor: prev.descriptor,
          query: prev.query,
        });
        if (action === "search") a.query = field("method");
        else
          a.offset =
            action === "next" ? prev.next : Math.max(0, prev.offset - 80);
      }
    }
  }
  if (libraryTools.includes(name)) {
    const prev = JSON.parse(report);
    a.package = prev.package;
    a.run = prev.run;
    if (action === "next") a.offset = prev.next;
    if (name === "dex_search") {
      a.query = action === "next" ? prev.query : field("java");
      a.variant = action === "next" ? prev.variant : action;
    }
    if (name === "dex_export") {
      a.variant = action === "file" ? prev.variant : action;
      if (action === "file" || action === "fileAll") {
        a.index = prev.index;
        if (action === "fileAll") a.variant = "all";
      }
    }
  }
  if (name === "dex_sources" && action) {
    const previous = JSON.parse(report);
    a.package = previous.package;
    a.run = previous.run;
    a.remaining =
      action === "remaining" || (action === "next" && previous.remaining);
    if (action === "hit" || action === "unresolved") {
      const row = (action === "hit" ? previous.hits : previous.unresolved)[
        Number(k.split(":")[3])
      ];
      a.index = row.index;
      a.variant = action === "hit" ? row.variant : "best";
      a.offset = row.offset || 0;
    }
    if (action === "jump") {
      a.index = previous.index;
      a.variant = previous.variant;
      a.offset = Number(k.split(":")[3]);
    }
    if (action === "variant") {
      a.variant = k.split(":")[3];
      a.index = previous.index;
    }
    if (action === "next") a.variant = previous.variant;
    a.issues = action === "issues" || (action === "next" && previous.issues);
    a.query =
      action === "search"
        ? field("java")
        : action === "next"
          ? previous.query
          : "";
    if (action === "next") {
      a.index = previous.index;
      a.offset = previous.next;
    }
    if (action === "read") a.index = Number(k.split(":")[3]);
  }
  if (name === "decompile_dex" && action && report && tab === 5)
    a.package = JSON.parse(report).package || focus;
  if (name === "knowledge_update" && action === "install") {
    const previous = JSON.parse(report);
    if (previous.mode !== "knowledge_update" || !previous.available)
      throw "Check catalog first";
    a.digest = previous.digest;
  }
  if (name === "knowledge" || (name === "analyze_device" && action === "knowledge")) {
    if (name === "analyze_device") a.knowledgeQuery = a.query;
    a.detailed = true;
    a.evidence = field("evidence") || "all";
    knowledgeQuery = a.query;
    knowledgeEvidence = a.evidence;
    delete a.package;
  }
  if (name === "view") {
    if (action === "star") a.favorite = focus;
    else {
      for (let key of ["sort", "secondary"]) a[key] = field(key);
      for (let key of ["compact", "favorites", "hideCategory", "hideRisk"])
        a[key] = $("#z" + key).checked;
      for (let k of [
        "width",
        "nameWidth",
        "groupWidth",
        "riskWidth",
        "checkWidth",
      ])
        if (field(k)) a[k] = +field(k);
    }
  }
  await task(async () => {
    if (name === "privacy_profile" && k.split(":")[3] === "group") {
      const prev = JSON.parse(report);
      const packages = [...selected];
      if (packages.length < 2 || packages.length > 10 || prev.profile !== a.user)
        throw T("Выберите от 2 до 10 приложений", "Select 2–10 apps");
      a.package = packages[0];
      a.additionalPackages = packages.slice(1);
      a.preset = "background";
      if (action === "apply" || action === "rollback") {
        if (prev.mode !== "privacy_group" || prev.verified || prev.serial !== serial ||
            prev.rollback !== (action === "rollback") ||
            JSON.stringify(packages) !== JSON.stringify(prev.plans.map(p => p.package)))
          throw T("Повторите предпросмотр группы", "Preview the group again");
        a.digest = prev.digest;
      }
    } else if (name === "privacy_profile") {
      const prev = JSON.parse(report);
      if (
        !["privacy_report", "privacy_profile"].includes(prev.mode) ||
        prev.profile !== a.user
      )
        throw "Privacy report required";
      a.package = prev.package;
      a.preset = k.split(":")[3];
      if (["apply", "rollback"].includes(action)) {
        if (
          prev.mode !== "privacy_profile" ||
          prev.verified ||
          prev.preset !== a.preset ||
          prev.rollback !== (action === "rollback")
        )
          throw "Privacy preview required";
        a.digest = prev.digest;
      }
    }
    if (name === "privacy_report" && action === "refresh") {
      const prev = JSON.parse(report);
      if (prev.mode !== "privacy_profile" || prev.profile !== a.user)
        throw "Privacy profile required";
      a.package = prev.package;
    }
    if (name === "rollback" && action === "apply") {
      const prev = report && JSON.parse(report);
      if (prev?.mode !== name || prev.action !== "preview" || prev.blocked ||
          !prev.applicable?.length || !prev.digest || prev.batch !== a.batch)
        throw T("Сначала просмотрите план отката партии.", "Preview the batch rollback first.");
      a.expectedDigest = prev.digest;
    }
    if (name === "restore_selected") {
      if (action === "sources") {
        const sources = {
          mode: "restore_sources",
          profile: user.id,
          snapshots: await file("snapshots", serial),
          batches: (await batches())
            .filter((b) => b.verified.some((g) => g.user === user.id))
            .map((b) => b.batch),
        };
        report = JSON.stringify(sources, null, 2);
        tab = 5;
        return;
      }
      if (action === "apply") {
        const prev = JSON.parse(report);
        if (
          prev.mode !== name ||
          prev.action !== "preview" ||
          prev.blocked ||
          !prev.applicable?.length
        )
          throw "Preview first";
        Object.assign(a, prev.request, { expectedDigest: prev.digest });
        a.snapshot = prev.request.snapshot;
        a.batch = prev.request.batch;
      } else {
        if (!["snapshot", "batch"].includes(action)) throw "Source required";
        const index = k.split(":")[3];
        let source = a.source;
        if (!source) {
          if (index === undefined)
            throw T(
              "Укажите ID снимка или партии",
              "Specify snapshot or batch ID",
            );
          const prev = JSON.parse(report);
          if (
            prev.mode !== "restore_sources" ||
            prev.profile !== user.id ||
            index === undefined
          )
            throw "Source required";
          source = (action === "batch" ? prev.batches : prev.snapshots)[
            Number(index)
          ];
        }
        a.batch = action === "batch" ? source : undefined;
        a.snapshot = action === "snapshot" ? source : undefined;
        a.action = "preview";
        a.packages = [...selected];
      }
    }
    if (name === "presets" && k.split(":").length === 4) {
      const prev = JSON.parse(report);
      if (prev?.mode !== name || prev.serial !== serial || prev.profile !== user.id ||
          prev.generation !== profileGeneration(d, user.id) ||
          JSON.stringify(prev.items) !== JSON.stringify(await extra(name, { action: "list" })))
        throw T("Обновите список сценариев", "Refresh the preset list");
      a.name = prev.items[Number(k.split(":")[3])].name;
    }
    let v = await trackedAnalysis(name, () => extra(name, a));
    if (name === "metadata") {
      toast(v.metadata?.error || v.metadata?.label || v.package);
      return;
    }
    if (name === "view" || name === "policy") return;
    if (name === "activity") v = {mode:name, items:v};
    if (name === "presets" && action === "load") {
      report = "";
      tab = 0;
      return;
    }
    if (name === "presets")
      v = { mode: name, serial, profile: user.id, generation: profileGeneration(d, user.id), items: v };
    report =
      JSON.stringify(v, (key, val) => (key === "icon" ? undefined : val), 2) ||
      "";
    tab = 5;
  });
}

async function exploreAction(action, arg) {
  const data = JSON.parse(report);
  if (
    !["dependency_tree", "dependency_paths"].includes(data.mode) ||
    !data.explorer
  )
    return;
  const { node, query, page } = data.explorer;
  if (["reverse", "root", "source"].includes(action)) {
    const mode =
      action !== "reverse"
        ? data.mode
        : data.mode === "dependency_tree"
          ? "dependency_paths"
          : "dependency_tree";
    await task(async () => {
      const next = await extra(mode, {
        package: action === "source" ? data.root : node,
        declaredOnly:
          action === "source" ? !data.declaredOnly : data.declaredOnly,
      });
      report = JSON.stringify(next, null, 2);
    });
  } else {
    const options = { node, query, page };
    if (action === "node")
      Object.assign(options, {
        node: decodeURIComponent(arg),
        query: "",
        page: 0,
      });
    else if (action === "find" || action === "clear")
      Object.assign(options, {
        query: action === "find" ? $("#zdepQuery").value : "",
        page: 0,
      });
    else if (action === "next" || action === "prev")
      options.page += action === "next" ? 1 : -1;
    else return;
    data.explorer = dependencyView(data, options);
    report = JSON.stringify(data, null, 2);
    $("#depExplorer").outerHTML = dependencyExplorer(data);
    $("#result").textContent = report;
  }
  const panel = $("#depExplorer");
  panel?.focus({ preventScroll: true });
  panel?.scrollIntoView({ block: "start" });
}

function compareBuilds(left,right) {
  function parse(raw) {
    const invalid=T("Неверный отчёт сборки","Invalid build report");
    if (typeof raw!=="string" || raw.length>12000) throw invalid;
    let v;
    try {v=JSON.parse(raw);} catch {throw invalid;}
    const valid=(s,re)=>typeof s==="string" && re.test(s);
    const digest=s=>valid(s,/^[a-f0-9]{64}$/);
    if(v?.format!==1 || !valid(v.commit,/^[a-f0-9]{40}$/) ||
       !valid(v.run,/^[1-9][0-9]{0,20}$/) ||
       !valid(v.target,/^(x86_64|aarch64)-(apple-darwin|pc-windows-msvc|unknown-linux-gnu)$/) ||
       !digest(v.executable) || !v.files || typeof v.files!=="object" || Array.isArray(v.files) ||
       !Object.keys(v.files).length || Object.keys(v.files).length>32 ||
       Object.entries(v.files).some(([name,sha])=>!/^CheKakDroidTrim_[a-zA-Z0-9._-]{1,160}$/.test(name)||!digest(sha)))
      throw invalid;
    return v;
  }
  const a=parse(left),b=parse(right);
  if(a.commit!==b.commit || a.target!==b.target || a.run===b.run)
    throw T("Нужны разные запуски одной цели и коммита","Use different runs of one target and commit");
  const files=[...new Set([...Object.keys(a.files),...Object.keys(b.files)])].sort().map(name=>({
    name, left:a.files[name]??null,right:b.files[name]??null,equal:a.files[name]===b.files[name],
    kind:name.endsWith(".cdx.json")?"sbom":name.endsWith("-portable.exe")?"executable":"container"
  }));
  return {mode:"build_compare",target:a.target,commit:a.commit,runs:[a.run,b.run],
    executable:{left:a.executable,right:b.executable,equal:a.executable===b.executable},files};
}
