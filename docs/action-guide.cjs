// Generate reference templates only. Never invoke a tool from this script.
const tools = require("../mcp-tools.json");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const inspect = new Set(fs.readFileSync(path.join(__dirname,"access-30fbccf.txt"),"utf8")
  .split(/\r?\n/).filter(s=>s.startsWith("PASS inspect ")).map(s=>s.split(" ")[2]));
const routes = {
  "Устройство и профиль": "status sync profile reboot",
  "Приложения → список": "packages select view details metadata trash",
  "Приложения → план": "preview apply",
  "Остановить": "cancel",
  "Настройки": "settings files wireless",
  "Разделы": "navigate",
  "Снимки": "snapshot changes reactivation_history ota_report",
  "Журнал": "history",
  "О программе → обновления": "update",
  "Центр → режим доступа": "policy",
  "Центр → анализ": "analyze_device assess_risk explain_package recommend compare_packages compare_devices permissions storage",
  "Центр → диагностика": "health_check system_health performance",
  "Центр → восстановление": "restore_selected rollback safe_apply recovery_kit emergency_restore",
  "Центр → сценарии": "presets scenario",
  "Центр → журнал MCP": "activity",
  "Центр → база знаний": "knowledge_update knowledge",
  "Центр → APK": "backup_apk inspect_archive archive_transfer archive_versions verify_apk install_apk apk_manifest apk_certificates apk_resources apk_components",
  "Центр → приватность": "privacy_profile privacy_report",
  "Центр → DEX": "dex_scan jadx_setup dex_engines_setup decompile_dex dex_classes dex_methods dex_compare dex_references dex_sources dex_quality_report dex_search dex_export",
  "Центр → прошивка": "firmware oem_catalog oem_profile oem_audit",
  "Центр → зависимости": "graph package_links dependencies dependency_tree dependency_paths predict_impact simulate_removal validate_plan profile_dependencies",
};
const route = new Map(Object.entries(routes).flatMap(([label,ids])=>ids.split(" ").map(id=>[id,label])));
assert.equal(route.size,tools.length);
const readActions = {snapshot:["list"],rollback:["list","preview"],restore_selected:["preview"],
  performance:["history","show","compare"],privacy_profile:["preview","preview_rollback"],knowledge_update:["status"]};
function casesFor({name,inputSchema:s}) {
  const values = s.properties;
  const keys = Object.keys(values).filter(k=>values[k].enum || (["preview","apply"].includes(name)&&["clear","all","stop"].includes(k)));
  let rows = [{}];
  for (const k of keys) rows=rows.flatMap(row=>(values[k].enum||[false,true]).map(v=>({...row,[k]:v})));
  if(name==="privacy_profile")rows.push(...rows.filter(r=>r.preset==="background").map(r=>({...r,additionalPackages:["<second>"]})));
  if(name==="policy")rows.unshift({});
  return rows.map(row=>{
    for(const k of s.required)if(!(k in row))row[k]=values[k].type==="array"?["<"+k+">"]:"<"+k+">";
    if(name==="apply"||name==="preview")row.packages=["<package>"];
    if(name==="apply")row.expectedDigest="<preview.digest>";
    if(row.additionalPackages&&["apply","rollback"].includes(row.action))row.digest="<preview.digest>";
    return row;
  });
}
const lines=["# Сценарии UI, CLI и MCP для 2.0.1","",
  "Шаблоны параметров, а не команды для массового запуска. Замените поля в угловых скобках, укажите числовой user и дополните параметры конкретного действия по mcp-tools.json. Часть сочетаний предназначена для проверки отказов. Права процесса и режим доступа приложения проверяются отдельно. Для recovery_kit в inspect дополнительно требуется verifyKit.",
  "", "Столбец контроля указывает, что наблюдать в диалоге. Наличие строки не доказывает успешное выполнение. Фактические результаты приведены в [протоколе](ACCEPTANCE-2.0.1.md).", "",
  "Раздел UI | CLI | MCP tools/call | Доступ процесса | Контроль",
  "--- | --- | --- | --- | ---"];
for(const t of tools){
  const n=t.name;
  assert(route.has(n),n);
  for(const a of casesFor(t)){
    const read=inspect.has(n)&&(!readActions[n]||readActions[n].includes(a.action))&&!(n==="policy"&&a.mode);
    const stage=read?"Чтение или отказ":n==="apply"?["План",a.to==="Uninstalled"?"удаление":"",a.clear?"очистка":""].filter(Boolean).join(" → "):
      n==="privacy_profile"?"Расширенный режим, план и подтверждение":n==="archive_transfer"?"Выбор файла, локальный пароль":
      n==="install_apk"?"Профиль и подпись APK":n==="safe_apply"?"Защищённый план":n==="emergency_restore"?"Снимок и возврат":
      n==="knowledge_update"&&["install","reset"].includes(a.action)?"Редакция и изменения":"По условиям действия";
    const quote=s=>String.fromCharCode(96)+s+String.fromCharCode(96);
    lines.push([route.get(n),quote("--call "+n+" '"+JSON.stringify(a)+"'"),quote(JSON.stringify({name:n,arguments:a})),read?"inspect":"full",stage].join(" | "));
  }
}
process.stdout.write(lines.join("\n")+"\n");
