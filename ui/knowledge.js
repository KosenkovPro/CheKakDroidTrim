"use strict";
let knowledgeCatalog;
let knowledgeQuery = "",
  knowledgeEvidence = "all";
const knowledgeIndex = new Map();
const knowledgeById = new Map();
const sourceLabels = {fdroid:"F-Droid", uad:"UAD-ng", privacy:"CheKakPrivacyRegistry"};
// These links document the exact package identifier only. Catalog updates
// cannot supply or override links to external sites.
const packageReferences = new Map(Object.entries({
  "com.miui.home": "https://zhuti.designer.intl.xiaomi.com/tutorial/guide/",
  "com.asus.launcher": "https://github.com/TelegramMessenger/Telegram-Android/blob/3d718c8d36b0d0eb521c22c09bbc23a4aa3d98d1/TMessagesProj/src/main/java/org/telegram/messenger/NotificationBadge.java#L117",
  "com.oppo.launcher": "https://github.com/TelegramMessenger/Telegram-Android/blob/3d718c8d36b0d0eb521c22c09bbc23a4aa3d98d1/TMessagesProj/src/main/java/org/telegram/messenger/NotificationBadge.java#L252",
  "com.sonyericsson.home": "https://github.com/TelegramMessenger/Telegram-Android/blob/3d718c8d36b0d0eb521c22c09bbc23a4aa3d98d1/TMessagesProj/src/main/java/org/telegram/messenger/NotificationBadge.java#L360",
  "com.android.vending": "https://developer.android.com/distribute/marketing-tools/linking-to-google-play?hl=en",
  "com.google.android.apps.nexuslauncher": "https://android.googlesource.com/platform/platform_testing/%2B/0cc3725d598665548a2b7576558ce6b06b1abec3/libraries/launcher-helper/src/android/support/test/launcherhelper/NexusLauncherStrategy.java",
  "com.google.android.packageinstaller": "https://android.googlesource.com/platform/frameworks/base/%2B/0fd43f11e8718c43346e5af5b2b08a949347e352/services/core/java/com/android/server/integrity/AppIntegrityManagerServiceImpl.java",
  "com.google.android.permissioncontroller": "https://android.googlesource.com/platform/prebuilts/devtools/%2B/refs/tags/aml_per_341011100",
  "com.hihonor.android.launcher": "https://developer.honor.com/en/doc/guides/100794",
  "com.hihonor.appmarket": "https://developer.honor.com/en/doc/guides/100889",
  "com.huawei.android.launcher": "https://developer.huawei.com/consumer/en/doc/themes-specification9",
  "com.huawei.appmarket": "https://developer.huawei.com/consumer/en/doc/AppGallery-connect-Guides/agc-comments-develop-0000001062858332",
  "com.huawei.health": "https://developer.huawei.com/consumer/en/doc/connectivity-guides/integrating-phone-sdk-0000001051137958/",
  "com.huawei.hwid": "https://developer.huawei.com/consumer/en/codelab/HMSAdsTransformOAID-Kotlin/#4",
  "com.huawei.systemmanager": "https://developer.huawei.com/consumer/cn/doc/system-Guides/faq-0000001359736761/",
  "com.miui.securitycenter": "https://dev.mi.com/xiaomihyperos/documentation/detail?pId=2255",
  "com.samsung.android.honeyboard": "https://docs.samsungknox.com/admin/knox-manage/kbas/kba-671-how-to-add-keyboard-language-kiosk/",
  "com.sec.android.app.launcher": "https://www.samsung.com/ae/b2b-faqs/samsung-knox/how-do-i-set-a-custom-launcher-with-the-navigation-bar-using-knox-configure/",
  "android": "https://android.googlesource.com/platform/frameworks/base/+/android-14.0.0_r1/core/res/AndroidManifest.xml",
  "com.android.bluetooth": "https://android.googlesource.com/platform/packages/modules/Bluetooth/+/android-14.0.0_r1/android/app/AndroidManifest.xml",
  "com.android.chrome": "https://play.google.com/store/apps/details?id=com.android.chrome",
  "com.android.egg": "https://android.googlesource.com/platform/frameworks/base/+/android-14.0.0_r1/packages/EasterEgg/AndroidManifest.xml",
  "com.android.inputmethod.latin": "https://android.googlesource.com/platform/packages/inputmethods/LatinIME/+/android-14.0.0_r1/java/AndroidManifest.xml",
  "com.android.launcher3": "https://android.googlesource.com/platform/packages/apps/Launcher3/+/android-14.0.0_r1/AndroidManifest.xml",
  "com.android.networkstack": "https://android.googlesource.com/platform/packages/modules/NetworkStack/+/android-14.0.0_r1/AndroidManifest.xml",
  "com.android.nfc": "https://android.googlesource.com/platform/packages/apps/Nfc/+/android-14.0.0_r1/AndroidManifest.xml",
  "com.android.packageinstaller": "https://android.googlesource.com/platform/frameworks/base/+/android-14.0.0_r1/packages/PackageInstaller/AndroidManifest.xml",
  "com.android.permissioncontroller": "https://android.googlesource.com/platform/packages/modules/Permission/+/android-14.0.0_r1/PermissionController/AndroidManifest.xml",
  "com.android.phone": "https://android.googlesource.com/platform/packages/services/Telephony/+/android-14.0.0_r1/AndroidManifest.xml",
  "com.android.providers.media": "https://android.googlesource.com/platform/packages/providers/MediaProvider/+/android-10.0.0_r1/AndroidManifest.xml",
  "com.android.providers.settings": "https://android.googlesource.com/platform/frameworks/base/+/android-14.0.0_r1/packages/SettingsProvider/AndroidManifest.xml",
  "com.android.providers.telephony": "https://android.googlesource.com/platform/packages/providers/TelephonyProvider/+/android-14.0.0_r1/AndroidManifest.xml",
  "com.android.settings": "https://android.googlesource.com/platform/packages/apps/Settings/+/android-14.0.0_r1/AndroidManifest.xml",
  "com.android.shell": "https://android.googlesource.com/platform/frameworks/base/+/android-14.0.0_r1/packages/Shell/AndroidManifest.xml",
  "com.android.systemui": "https://android.googlesource.com/platform/frameworks/base/+/android-14.0.0_r1/packages/SystemUI/AndroidManifest.xml",
  "com.google.android.gms": "https://play.google.com/store/apps/details?id=com.google.android.gms",
  "com.google.android.inputmethod.latin": "https://play.google.com/store/apps/details?id=com.google.android.inputmethod.latin",
  "com.google.android.youtube": "https://play.google.com/store/apps/details?id=com.google.android.youtube",
  "com.transsion.XOSLauncher": "https://play.google.com/store/apps/details?id=com.transsion.XOSLauncher"
}));
const communityReferences = new Map(Object.entries({
  "com.coloros.launcher": "https://github.com/Cobylinweiqi/Deskly",
  "com.motorola.launcher3": "https://github.com/Genymobile/scrcpy/issues/6659",
  "com.oneplus.launcher": "https://github.com/reiryuki/OPlus-Launcher-34-Magisk-Module/blob/main/customize.sh",
  "com.bbk.launcher2": "https://github.com/sakumuc/vivo-theme-pack-for-funtouch-os/blob/main/BlueArchiveTheme.itz/com.bbk.launcher2"
}));
const reviewedListings = new Set([
  "com.sec.android.app.voicenote",
  "com.sec.android.app.myfiles",
  "com.samsung.android.oneconnect",
  "com.samsung.android.calendar",
  "com.samsung.android.email.provider",
  "com.samsung.android.app.watchmanager",
  "com.mi.android.globalFileexplorer",
  "com.miui.calculator",
  "com.miui.player",
  "com.motorola.camera3",
  "com.motorola.moto",
  "com.coloros.filemanager",
  "com.oplus.games",
  "com.google.android.apps.nbu.files",
  "com.google.android.apps.fitness"
]);
function packageReference(id) {
  const line=typeof catalogSources==="undefined"?undefined:catalogSources.get(id);
  if (line!==undefined) {
    const kind=line===0?"fdroid":line>0?"uad":"privacy";
    const url=line===0 ? "https://f-droid.org/packages/"+id+"/" :
      line>0 ? "https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/blob/eeff282b7faced0b9a082ce80d76c3ff9f6b8908/resources/assets/uad_lists.json#L"+line :
      "https://github.com/KosenkovPro/CheKakPrivacyRegistry/blob/45cca3cbbbf97a942372eeae181189e353b9a924/registry.json#L"+(-line);
    return {kind,url,checked:"2027-01-02"};
  }
  if(reviewedListings.has(id))return {url:"https://play.google.com/store/apps/details?id="+id,kind:"playListing",checked:"2027-01-02"};
  if (communityReferences.has(id)) return {url:communityReferences.get(id),kind:"community",checked:"2026-12-29"};
  const url = packageReferences.get(id);
  if (!url) return null;
  return {
    url,
    kind: url.startsWith("https://play.google.com/")
      ? "playListing"
      : url.startsWith("https://android.googlesource.com/")
        ? url.endsWith("/AndroidManifest.xml") ? "aospManifest" : "aospSource"
        : url.startsWith("https://github.com/")
          ? "integrationSource"
          : "vendorDocumentation",
    checked: "2026-12-24",
  };
}
const knowledgeLevels = ["all", "guard", "editorial"];
function loadKnowledge(data) {
  if (data.schema !== 1) throw Error("Unsupported catalog schema");
  knowledgeCatalog = data;
  knowledgeIndex.clear();
  knowledgeById.clear();
  for (const entry of data.entries) {
    const { package: id, ru, en } = entry;
    knowledgeById.set(id,entry);
    knowledgeIndex.set(id, [ru.name, en.name, ru.impact, en.impact]);
  }
}
function adviceSource(id) {
  const entry = knowledgeById.get(id);
  return {version:knowledgeCatalog.version,updated:entry.updated,
    evidence:entry.evidence,source:entry.source};
}
function localInfo(id) {
  return knowledgeIndex.get(id) || [];
}
function localizedKnowledge(value){
  const locale=typeof pref==="undefined"?"en":pref.locale;
  if(typeof translations==="undefined"||!Object.hasOwn(translations,locale))return value;
  return Object.hasOwn(translations[locale],value)?translations[locale][value]:value;
}
function knowledgeRecord(id) {
  const entry = knowledgeById.get(id);
  return entry
    ? {
        ...entry,
        recovery: entry.evidence==="guard" ? {
          ru:"Не отключайте защищённый компонент. Если его состояние уже изменено, проверьте системную роль и обратитесь к документации изготовителя.",
          en:"Keep protected components enabled. If already changed, check the system role and consult the manufacturer's recovery instructions."
        } : {
          ru:"Сначала попробуйте отключение. Для возврата откройте «Восстановление», найдите операцию и выберите «Вернуть». После обновления прошивки проверьте пакет заново. Данные приложения в копию APK не входят.",
          en:"Try disabling first. Open Recovery, find the operation and choose Restore. Recheck the package after a system update. APK backups exclude app data."
        },
        source: knowledgeCatalog.sources[entry.source],
        packageReference: packageReference(id),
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
  const ref = entry.packageReference;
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
    (entry.ruleSource ? "<p>" + esc(entry.ruleSource) + "</p>" : "") +
    (ref
      ? "<p>" +
        T("Источник идентификатора пакета", "Package ID source") +
        " · " + esc({
          ...sourceLabels,
          aospManifest: "AOSP",
          playListing: "Google Play",
          aospSource: T("Исходники и метки AOSP", "AOSP source and tags"),
          vendorDocumentation: T("Документация производителя", "Vendor documentation"),
          community: T("Стороннее упоминание, прошивка не проверена", "Community reference, firmware unverified"),
          integrationSource: T("Сторонняя интеграция · Telegram", "Third-party integration · Telegram"),
        }[ref.kind]) +
        " · " + esc(ref.checked) +
        "</p><code>" + esc(ref.url) + "</code>"
      : "")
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
      [entry.package, sourceLabels[packageReference(entry.package)?.kind] || "", ...localInfo(entry.package).map(localizedKnowledge), ...localInfo(entry.package)]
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
function invalidateKnowledgeComparison() {
  if (report && report.includes('"inventory"')) {
    const data = JSON.parse(report);
    if (data?.mode === "knowledge" && data.inventory) report = "";
  }
}
function compareKnowledge(args, scan, profile) {
  const generation = profileGeneration(scan, profile.id);
  const { fingerprint, sdk } = buildInfo(scan);
  const missing = scan.roleIssues?.[profile.id];
  if (!args.serial || args.serial !== scan.serial || args.user !== profile.id ||
      !Number.isInteger(profile.id) || profile.cached || profile.issues.length ||
      generation === null || !fingerprint || !Array.isArray(missing))
    throw T("Нужна полная синхронизация устройства и профиля", "Full device and profile sync required");
  const result = searchKnowledge({
    query: args.knowledgeQuery, evidence: args.evidence, detailed: true,
  });
  const versions = scan.meta.versions?.[profile.id];
  const roles = scan.roles?.[profile.id];
  let listed = 0;
  for (const entry of result.entries) {
    const id = entry.package;
    const found = Object.hasOwn(profile.rows, id);
    if (found) listed++;
    entry.observation = {
      listed: found,
      state: found ? profile.rows[id] : null,
      versionCode: found && versions && Object.hasOwn(versions, id) ? versions[id] : null,
      role: roles && Object.hasOwn(roles, id) ? roles[id] : null,
    };
  }
  result.inventory = { serial: scan.serial, user: profile.id, generation, fingerprint, sdk,
    listed, unlisted: result.entries.length - listed, roleIssues: missing };
  return result;
}

function knowledgeInventory(info) {
  if (!info) return "";
  return "<p><strong>" + T("При последней синхронизации", "At last sync") +
    "</strong> · " + esc(info.serial) + " · #" + info.user + " · serialNo " +
    info.generation + "</p><p><code>" + esc(info.fingerprint) + "</code></p><p>" +
    T("В системном списке", "In system list") + " · " + info.listed + " · " +
    T("Не найдены", "Not listed") + " · " + info.unlisted + "</p>" +
    (info.roleIssues.length ? "<p>" + T("Не удалось проверить роли", "Could not check roles") +
      " · " + esc(info.roleIssues.join(", ")) + "</p>" : "") +
    "<p>" + T("Пакеты, удалённые из профиля, могут остаться в списке. Отсутствие записи или роли не доказывает безопасность удаления.",
      "Packages removed from this profile may remain listed. A missing entry or role does not establish that removal is safe.") + "</p>";
}

function knowledgeObservation(row) {
  if (!row) return "";
  return '<p class="knowledgeObservation"><strong>' +
    (row.listed ? esc(stateName(row.state)) : T("Нет в системном списке", "Not in system list")) +
    "</strong>" + (row.versionCode ? " · versionCode " + esc(row.versionCode) : "") +
    (row.role ? " · " + T("Роль", "Role") + " · " + esc(row.role) : "") + "</p>";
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
    knowledgeInventory(data.inventory) +
    (data.entries.length
      ? ""
      : '<p role="status">' + T("Совпадений нет", "No matches") + "</p>") +
    data.entries
      .map((entry) => {
        const item = entry[lang];

        return (
          "<article><strong>" +
          esc(localizedKnowledge(item.name)) +
          "</strong> · <code>" +
          esc(entry.package) +
          "</code>" + knowledgeObservation(entry.observation) + "<p>" +
          esc(localizedKnowledge(item.impact)) + (entry.recovery?"</p><p>"+esc(localizedKnowledge(entry.recovery[lang])):"") +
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

function catalogFields(change) {
  const labels = {
    "ru.name": T("Название RU", "Name RU"),
    "ru.impact": T("Назначение RU", "Purpose RU"),
    "en.name": T("Название EN", "Name EN"),
    "en.impact": T("Назначение EN", "Purpose EN"),
    updated: T("Дата", "Date"),
    source: T("Источник", "Source"),
    evidence: T("Степень проверки", "Evidence"),
  };
  return (change.fields || []).map((key) =>
    Object.hasOwn(labels, key) ? labels[key] : key).join(", ");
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
async function updateKnowledge({ action, digest, registry, intervalDays }) {
  if(registry)return updateRegistry({action,digest,intervalDays});
  if(action==="schedule"||intervalDays!==undefined)throw Error("Use registry=true");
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
            (x.fields?.length ? " · " + esc(catalogFields(x)) : "") +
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
