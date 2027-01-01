"use strict";
// Catalog claims are directional. Index both forms, but only count consumers
// enabled in the profile being evaluated. Visibility alone is not a dependency.
function consumerIndex(catalogs) {
  const index = new Map();
  function add(provider, consumer) {
    if (typeof provider !== "string" || typeof consumer !== "string" ||
        !provider || !consumer || provider === consumer) return;
    if (!index.has(provider)) index.set(provider,new Set());
    index.get(provider).add(consumer);
  }
  for (const catalog of catalogs) {
    for (const [id,entry] of Object.entries(catalog.data)) {
      if (Array.isArray(entry.dependencies))
        for (const provider of entry.dependencies) add(provider,id);
      if (Array.isArray(entry.neededBy))
        for (const client of entry.neededBy) add(id,client);
    }
  }
  return index;
}
let indexedCatalogs, consumers;
function updateConsumers(catalogs) {
  consumers = consumerIndex(catalogs);
  indexedCatalogs = catalogs;
}
function enabledConsumers(id,catalogs,profile) {
  if (indexedCatalogs !== catalogs) updateConsumers(catalogs);
  return [...(consumers.get(id) || [])].filter(p=>profile.rows[p]==="Enabled").sort();
}
function packageDescription(entries,locale) {
  for (const key of [locale,locale.split("-")[0],"en","ru",null]) {
    for (const entry of entries) {
      const field = entry.description;
      const text = key ? field?.[key] : field;
      if (typeof text === "string" && text.trim())
        return {text:text.trim().slice(0,2000),language:key,source:entry.source};
    }
  }
  return null;
}
// Exact optional features only. Local advice cannot override catalog warnings.
const optionalFeatures = new Set(["com.android.egg","com.android.dreams.basic",
  "com.android.printspooler","com.android.wallpaper.livepicker","com.android.htmlviewer"]);
function advise(r,{role,linked,impact,vendor,complete,description}) {
  const local = optionalFeatures.has(r.p) && !!impact &&
    (!r.a.length || r.risk==="Recommended");
  const reasons = [];
  if (role) reasons.push("role");
  if (linked.length) reasons.push("dependencies");
  if (r.risk === "Conflict") reasons.push("conflict");
  else if (r.unsafe) reasons.push("unsafe");
  if (!complete) reasons.push("incomplete");
  if (r.s !== "Enabled") reasons.push("inactive");
  if (vendor) reasons.push("oem");
  if (impact) reasons.push(local ? "optional" : "impact");
  if (!local) {
    if (!r.a.length || r.risk === "Unlisted") reasons.push("unlisted");
    else if (r.risk !== "Recommended" && !r.unsafe) reasons.push("rating");
  }
  if (!description && !impact) reasons.push("undescribed");
  const decision = role || linked.length || r.unsafe || r.risk === "Conflict" ? "keep" :
    r.s!=="Enabled" ? "inactive" : !complete ? "unknown" :
    vendor ? "check" : local ? "review" : impact ? "check" :
    reasons.includes("unlisted") || !description ? "unknown" :
    reasons.length ? "check" : "review";
  if (!reasons.length) reasons.push("catalog");
  return {decision,reasons,description,review:decision==="review"};
}
function adviceLabel(key) {
  switch(key) {
    case "keep": return T("Лучше оставить","Keep installed");
    case "check": return T("Проверить последствия","Check impact");
    case "review": return T("К проверке","Review");
    case "unknown": return T("Недостаточно данных","Insufficient evidence");
    case "inactive": return T("Неактивно","Inactive");
    case "role": return T("Системная роль защищена от удаления.","Protected system role.");
    case "dependencies": return T("Зависят от него","Depends on this app");
    case "conflict": return T("Каталоги расходятся","Catalogs disagree");
    case "unsafe": return T("Высокий риск","High risk");
    case "incomplete": return T("Нужна полная синхронизация устройства и профиля","Full device and profile sync required");
    case "oem": return T("Компонент производителя","Vendor package");
    case "impact": return T("База знаний","Knowledge base");
    case "unlisted": return T("Нет оценки","Unrated");
    case "rating": return T("Оценка","Rating");
    case "undescribed": return T("Описание отсутствует","No description available");
    case "optional": return T("Проверьте, нужна ли вам эта функция","Check whether you use this feature");
    case "catalog": return T("Каталог рекомендует. Перед удалением попробуйте отключение.","Catalog suggestion. Try disabling before removal.");
    default: return key;
  }
}
function advicePanel(info) {
  const desc=info.description;
  const evidence=info.reasons.map(adviceLabel).join(" · ");
  return '<section class="advice"><strong>'+esc(adviceLabel(info.decision))+'</strong>'+
    '<p>'+esc(evidence)+'</p>'+
    (info.impact?'<p>'+esc(info.impact)+'</p><small>'+esc([info.knowledge.evidence,info.knowledge.updated].join(" · "))+'</small>':"")+
    (desc && desc.text !== info.impact?'<p>'+esc(desc.text)+'</p><small>'+esc([desc.source,desc.language].filter(Boolean).join(" · "))+'</small>':"")+
    (info.role?'<p class="warn">'+esc(info.role)+'</p>':"")+
    (info.linked.length?'<p class="warn">'+esc(info.linked.join(", "))+'</p>':"")+
    '<small>'+esc(info.sources.map(pair=>pair.join(" · ")).join(" / "))+'</small></section>';
}
