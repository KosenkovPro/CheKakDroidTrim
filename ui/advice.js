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

// A profile can only narrow the existing review set. Do not infer use from
// process activity, or treat a package name as evidence of collection.
const cleanupFeatures = [
  ["payments","Бесконтактная оплата","Contactless payments",/wallet|gms\.pay|tapandpay|samsungpay|spay|nfc|mirpay|payment/],
  ["auto","Android Auto","Android Auto",/projection\.gearhead|androidauto|carlink|carmode|carconnect|automotive/],
  ["watch","Умные часы","Smartwatch",/wearable|wearos|wearplugin|watch|health|fitness|huawei\.bone|mifit|hm\.health/],
  ["assistant","Голосовой помощник","Voice assistant",/assistant|bixby|quicksearchbox|voiceinteraction|voiceassist|hotword/],
  ["printing","Печать","Printing",/print|mopria/],
  ["family","Родительский контроль","Parental controls",/familylink|kids|parental|supervision|family\.link|familyservices/],
  ["cloud","Облачная синхронизация","Cloud sync",/cloud|backup|sync|skydrive|dropbox|google\.android\.apps\.(docs|photos)/],
  ["work","Рабочий профиль","Work profile",/managedprovisioning|devicepolicy|enterprise|intune|workprofile|knox|\.mdm/],
];
const cleanupPresets=[
  ["cautious","Осторожный","Cautious"],
  ["standard","Обычный","Standard"],
  ["privacy","Приватность","Privacy"],
  ["battery","Меньше фоновых служб","Fewer background services"],
  ["child","Детский смартфон","Child’s phone"],
  ["gaming","Игровой смартфон","Gaming phone"],
  ["custom","Свой список","Custom list"]
];
function cleanupCandidates(items,{preset,unused=[],packages}={}){
  if(preset!==undefined&&!cleanupPresets.some(([key])=>key===preset))throw Error("Unknown cleanup preset");
  if(!Array.isArray(unused)||unused.some(key=>!cleanupFeatures.some(([id])=>id===key))||
    (unused.length&&!preset))throw Error("Invalid unused features");
  if(preset==="custom"?(!Array.isArray(packages)||!packages.length):packages!==undefined)
    throw Error("Provide package IDs only for a custom list");
  const requested=new Set(packages);
  return items.filter(x=>{
    if(!x.review)return false;
    if(!preset)return true;
    const id=x.package.toLowerCase();
    if(cleanupFeatures.some(([key,,,pattern])=>pattern.test(id)&&
      (!unused.includes(key)||(key==="family"&&preset==="child"))))return false;
    const optional=optionalFeatures.has(id);
    const telemetry=/analytics|telemetry|diagnostic|feedback|bugreport|logservice|statistic|userexperience/.test(id);
    const background=/news|weather|widget|wallpaper|feedservice|briefing|dreams|magazine|tipsservice/.test(id);
    switch(preset){
      case "custom":return requested.has(x.package);
      case "cautious":return optional;
      case "privacy":return telemetry;
      case "battery":return background||telemetry;
      case "child":return /game|shopping|video|social|facebook|tiktok|instagram|youtube/.test(id);
      case "gaming":return !/game|gaming|playgames/.test(id)&&(background||telemetry||optional);
      default:return true;
    }
  }).sort((a,b)=>b.sources.length-a.sources.length||a.package.localeCompare(b.package));
}

function showCleanupGuide(){
  const dialog=$("dialog"), body=dialog.querySelector("section");
  if(busy||dialog.open||dialog.onclose||!d||!user||stale||user.cached||user.issues.length)return;
  const scan=d, profile=user, assessments=rows.map(assess);
  const title=T("Подобрать приложения","Personalize cleanup");
  dialog.classList.add("registry");
  body.setAttribute("aria-label",title);
  body.innerHTML='<h2>'+title+' · #'+user.id+'</h2><label>'+T("Профиль очистки","Cleanup preset")+" "+
    select("cleanupPreset",cleanupPresets.map(([id,ru,en])=>[id,T(ru,en)]),"standard",title)+'</label>'+
    '<fieldset><legend>'+T("Какие функции вы не используете?","Which features do you NOT use?")+'</legend>'+
    '<div class="row">'+cleanupFeatures.map(([key,ru,en])=>'<label><input type="checkbox" value="'+key+'"> '+T(ru,en)+'</label>').join("")+'</div></fieldset>'+
    '<p>'+T("Если сомневаетесь, оставьте поле пустым. Отбор по названию пакета приблизительный. Он не подтверждает сбор данных или расход батареи.",
      "Leave uncertain features unchecked. Package name matches are approximate and cannot establish data collection or battery use.")+'</p>'+
    '<label id="cleanupCustom" hidden>'+T("ID пакетов через пробел или запятую","Package IDs separated by spaces or commas")+
    '<textarea id="cleanupIds"></textarea></label>'+
    '<input type="search" id="cleanupQuery" aria-label="'+T("Поиск","Search")+'" placeholder="'+T("Поиск","Search")+'">'+
    '<p id="cleanupCount" role="status"></p><div id="cleanupItems"></div>';
  $("#actions").innerHTML=btn("no",T("Закрыть","Close"),"outline")+
    '<button id="cleanupReview" class="primary" disabled>'+T("Проверить отключение","Review disabling")+'</button>';
  const chosen=new Set();
  const review=$("#cleanupReview");
  let limit=50, visible=[];
  function count(){
    review.disabled=!chosen.size;
    $("#cleanupCount").textContent=visible.length+" · "+T("Выбрано","Selected")+" "+chosen.size+
      (!visible.length?" · "+(d.roleIssues?.[user.id]?.length!==0||profileGeneration(d,user.id)===null?
        adviceLabel("incomplete"):T("Кандидатов нет. Измените условия.","No candidates. Adjust the filters.")):"");
  }
  function update(){
    const preset=$("#cleanupPreset").value;
    $("#cleanupCustom").hidden=preset!=="custom";
    const packages=preset==="custom"?[...new Set($("#cleanupIds").value.split(/[\s,]+/).filter(Boolean))]:undefined;
    const unused=[...body.querySelectorAll("fieldset input:checked")].map(el=>el.value);
    const query=$("#cleanupQuery").value.trim().toLowerCase();
    visible=packages?.length===0?[]:cleanupCandidates(assessments,{preset,unused,packages}).filter(x=>
      [x.package,x.name,x.description?.text].some(v=>v?.toLowerCase().includes(query)));
    $("#cleanupItems").innerHTML=visible.slice(0,limit).map(x=>'<article><label><input type="checkbox" value="'+esc(x.package)+'"'+
      (chosen.has(x.package)?" checked":"")+'> <b>'+esc(x.name||x.package)+'</b></label><p>'+esc(x.package)+'</p>'+
      advicePanel(x)+'</article>').join("")+(visible.length>limit?'<button id="cleanupMore" class="outline">'+T("Показать ещё","Show more")+'</button>':"");
    count();
  }
  body.oninput=e=>{
    if(e.target.closest("#cleanupItems")){
      if(e.target.checked)chosen.add(e.target.value);else chosen.delete(e.target.value);
      count();return;
    }
    chosen.clear();limit=50;update();
  };
  body.onclick=e=>{if(e.target.id==="cleanupMore"){limit+=50;update();$("#cleanupMore")?.focus()}};
  review.onclick=()=>dialog.close("reviewCleanup");
  dialog.returnValue="";
  dialog.onclose=()=>{
    body.oninput=body.onclick=dialog.onclose=null;
    dialog.classList.remove("registry");body.innerHTML="";
    if(dialog.returnValue!=="reviewCleanup"||!chosen.size)return;
    if(scan!==d||profile!==user||stale||busy)return toast(adviceLabel("incomplete"));
    const ids=[...chosen];
    if(ids.some(id=>!rows.some(r=>r.p===id&&assess(r).review)))return toast(adviceLabel("incomplete"));
    startWizard(ids,null,"Disabled").catch(e=>toast(String(e)));
  };
  update();dialog.showModal();$("#cleanupPreset").focus();
}
