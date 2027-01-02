"use strict";
let privacyRegistry;
const regLang = () => pref.locale?.startsWith("zh") ? "zh" : pref.locale==="ru" ? "ru":"en";
const regText = (ru,en,zh) => ({ru,en,zh})[regLang()];
const regTitle = () => regText("Приватность","Privacy","隐私");
const regLabels = {
  static:["Признаки в коде","Code evidence","代码迹象"],
  observed:["Наблюдалось в тесте","Observed in test","测试中已观察"],
  declared:["Заявлено издателем","Publisher disclosure","发布者声明"],
  limited:["Не выявлено в первом обзоре","Not found in first review","初次未发现"],
  report:["Вывод по выборке","Sample-wide finding","样本总体结论"],
  related:["Общий издатель","Same publisher","同一发布者"],
  unknown:["Нет данных","No evidence","暂无数据"],
  clients:["Поиск VPN-клиентов","VPN app discovery","查询 VPN 客户端"],
  vpn:["Определение VPN","VPN detection","检测 VPN"],
  inventory:["Установленные приложения","Installed apps","已安装应用"],
  restriction:["Ограничение доступа","Restricted access","限制访问"],
};
const regKinds = ["static","observed","declared","limited","report","related","unknown"];
const regTopics = ["clients","vpn","inventory","restriction"];
const regLabel = id => regText(...regLabels[id]);
function registrySearch(a={}, db=privacyRegistry, scan=d, profile=user) {
  const language=a.language ?? regLang();
  if (!["ru","en","zh"].includes(language) ||
      (a.kind!==undefined && !regKinds.includes(a.kind)) ||
      (a.topic!==undefined && !regTopics.includes(a.topic))) throw Error("Invalid registry filter");
  const inventory = a.serial!==undefined || a.user!==undefined;
  if (inventory && (!a.serial || !Number.isInteger(a.user) || stale || scan?.serial!==a.serial ||
      profile?.id!==a.user || profile.cached || profile.issues.length)) throw Error("Sync profile first");
  const byId=new Map(db.apps.map(x=>[x.package,x]));
  const keys=inventory ? Object.keys(profile.rows).filter(k=>["Enabled","Disabled"].includes(profile.rows[k])) : [...byId.keys()];
  const items=[], counts={studied:0,related:0,unknown:0};
  const q=(a.query??"").trim().toLowerCase();
  for(const id of keys.sort()) {
    const app=byId.get(id);
    const publisher=app ? db.publishers[app.publisher] : null;
    const status=!app?"unknown":app.history.length?"studied":"related";
    counts[status]++;
    if(a.package!==undefined && id!==a.package) continue;
    if(![id,app?.name,publisher?.name].some(x=>x?.toLowerCase().includes(q))) continue;
    const history=(app?.history||[]).map(h=>{
      const f=db.findings[h.finding], source=db.sources[f.source];
      return {id:h.finding,kind:f.kind,topic:f.topic,date:f.date,text:f[language],
              ...source,page:h.page??f.page};
    });
    if((a.kind||a.topic) && !(status===a.kind&&!a.topic) &&
      !history.some(h=>(!a.kind||h.kind===a.kind)&&(!a.topic||h.topic===a.topic)))continue;
    const siblings=app?db.apps.filter(x=>x.publisher===app.publisher&&x!==app)
      .map(x=>({package:x.package,name:x.name,studied:!!x.history.length})):[];
    items.push({package:id,name:app?.name??id,publisher,status,history,siblings,
      reviewedVersion:app?.reviewedVersion??null,apkSha256:app?.apkSha256??null,
      signerSha256:app?.signerSha256??null,buildVerified:false,
      ...(inventory?{state:profile.rows[id],versionCode:scan.meta.versions?.[a.user]?.[id]??null}:{})});
  }
  return {version:db.version,language,scope:inventory?"profile":"catalog",
    ...(inventory?{serial:a.serial,user:a.user}:{}),counts,total:keys.length,matched:items.length,items};
}
function registryLink(id) {
  const app=privacyRegistry?.apps.find(x=>x.package===id);
  return btn("registryCard",regTitle()+(app?" · "+(app.history.length?app.name:regLabel("related")):""),"outline");
}
function registryError(error){
  if(error==="cancelled")return regText("Отменено","Cancelled","已取消");
  if(/Shared or privileged UID/.test(error))return regText(
    "У приложения общий или системный UID. Нельзя отделить его трафик. Вернитесь к карточке и проверьте APK и DEX.",
    "A shared or system UID prevents traffic attribution. Go back to analyze the APK and DEX.",
    "共享或系统 UID 无法区分应用流量。请返回分析 APK 和 DEX。");
  if(/profile|offline|transport|sync|boot|UID changed|UID missing|unauthorized/i.test(error))return regText(
    "Проверьте соединение и профиль, затем обновите список приложений.",
    "Check the connection and profile, then refresh the app list.",
    "请检查连接和用户资料，然后刷新应用列表。");
  return regText("Не удалось завершить проверку.","Could not finish the check.","无法完成检查。");
}
async function registryInventory(a) {
  const scan=d, profile=user, generation=profileGeneration(scan,a.user);
  if(stale||!a.serial||a.serial!==serial||scan?.serial!==serial||profile?.id!==a.user||
     !Number.isInteger(a.user)||profile.cached||generation===null) throw Error("Sync profile first");
  const result=await run("RegistryInventory",{user:a.user,generation,versions:scan.sdk>=28});
  if(stale||scan!==d||profile!==user||serial!==a.serial) throw Error("Profile changed");
  return {scan:{serial,meta:{versions:{[a.user]:result.versions}}},
          profile:{id:a.user,issues:[],rows:result.rows}};
}
async function registryReport(a) {
  if(a.serial===undefined && a.user===undefined)return registrySearch(a);
  const local=await registryInventory(a);
  return registrySearch(a,privacyRegistry,local.scan,local.profile);
}
async function showRegistry(id) {
  const dialog=$("dialog"), body=dialog.querySelector("section");
  if(busy||dialog.open||dialog.onclose||!privacyRegistry)return;
  const selected={serial,user:user?.id};
  const canRead=d && !stale && Number.isInteger(user?.id) && !user.cached;
  const snapshot=canRead ? await task(()=>registryInventory(selected)) : null;
  if(dialog.open||dialog.onclose||busy)return;
  const canScan=!!snapshot;
  const all=regText("Весь реестр","All records","全部记录");
  const local=regText("На устройстве","On device","设备上");
  const search=regText("Приложение, пакет или издатель","App, package or publisher","应用、包名或发布者");
  const filter=(key,label,values)=>select(key,[["",label],...values.map(v=>[v,regLabel(v)])],"",label);
  dialog.classList.add("registry");
  body.setAttribute("aria-label",regTitle());
  body.innerHTML='<h2>'+regTitle()+' · '+esc(privacyRegistry.version)+'</h2><p>'+
    regText("Сравнение по ID пакета выполняется локально. Версия и подпись не проверены. Общий издатель не доказывает сбор данных.",
    "Package IDs are compared locally. Build and signer are unverified. A shared publisher does not establish collection.",
    "仅在本地匹配包名。未验证版本和签名。同一发布者并不证明收集数据。")+
    '</p>'+(!canScan?'<p role="status">'+regText("Доступен автономный реестр. Для анализа установленного приложения подключите устройство и обновите список.",
      "Offline registry only. Connect a device and refresh the list to analyze installed apps.",
      "当前仅提供离线数据库。请连接设备并刷新列表以分析已安装的应用。")+'</p>':"")+
    '<div class="row">'+select("regScope",canScan?[["all",all],["device",local+" #"+user.id]]:[["all",all]],canScan&&(!id||Object.hasOwn(snapshot.profile.rows,id))?"device":"all",regTitle())+
    '<input type="search" class="grow" id="regQuery" aria-label="'+search+'" placeholder="'+search+'" value="'+esc(id)+'">'+
    filter("regKind",regText("Все источники","All evidence","全部证据"),regKinds)+
    filter("regTopic",regText("Все темы","All topics","全部主题"),regTopics)+'</div><p id="regCounts" role="status"></p><div id="regList"></div>';
  $("#actions").innerHTML=btn("no",regText("Закрыть","Close","关闭"),"outline");
  const source=(url,label)=>'<button type="button" class="outline" data-source="'+esc(url)+'" title="'+esc(url)+'">'+esc(label)+' ↗</button>';
  // A package can be a prefix of a sibling (for example 2GIS and its beta).
  const content=document.createElement("div");
  content.id="regBrowser";
  while(body.firstChild)content.append(body.firstChild);
  content.insertAdjacentHTML("afterbegin",'<button class="outline" data-analyze="">'+
    regText("Открыть APK или DEX","Open APK or DEX","打开 APK 或 DEX")+'</button>');
  const report=document.createElement("div");
  report.id="regReport";
  body.append(content,report);
  const closeButton=$("#actions").innerHTML;
  async function analyze(pkg,seconds){
    content.hidden=true;
    report.innerHTML='<p role="status">'+(seconds?esc(pkg)+" · "+seconds+" "+regText("с. Откройте приложение на Android и выполните проверяемое действие.","s. Open the app on Android and perform the action to check.","秒。请在 Android 上打开应用并执行待检查的操作。"):regText("Чтение файлов…","Reading files…","正在读取文件…"))+'</p>';
    $("#actions").innerHTML=btn("cancel",regText("Отмена","Cancel","取消"),"outline");
    body.scrollTop=0;
    let error="";
    const result=await task(async()=>{
      try{return seconds?await localPrivacy("privacy_watch",{...selected,package:pkg,seconds}):await localPrivacy(pkg?"privacy_scan":"privacy_file",pkg?{...selected,package:pkg}:{})}
      catch(e){error=String(e);throw e}
    });
    if(!dialog.open)return;
    $("#actions").innerHTML=closeButton;
    report.innerHTML='<button data-reg-back="1" class="outline">← '+regText("Назад","Back","返回")+'</button>'+
      (result?(seconds?watchPanel(result):localPrivacyPanel(result,source)):'<p role="alert">'+esc(registryError(error))+'</p>'+
        (error&&error!=="cancelled"?'<details><summary>'+regText("Подробности","Details","详情")+'</summary><code>'+esc(error)+'</code></details>':""));
    report.querySelector("button").focus();
  }
  let selectedPackage=id;
  function refresh(){
    const a={query:$("#regQuery").value,kind:$("#regKind").value||undefined,topic:$("#regTopic").value||undefined};
    if(selectedPackage)a.package=selectedPackage;
    if($("#regScope").value==="device")Object.assign(a,selected);
    let result;
    try{result=registrySearch(a,privacyRegistry,snapshot?.scan,snapshot?.profile)}catch(e){dialog.close();toast(String(e));return}
    const {counts,items}=result;
    $("#regCounts").textContent=result.matched+" / "+result.total+" · "+regText("Изучены","Studied","已研究")+" "+counts.studied+
      " · "+regLabel("related")+" "+counts.related+" · "+regLabel("unknown")+" "+counts.unknown;
    if(!items.length){
      $("#regList").innerHTML='<p>'+regText("Совпадений нет. Измените запрос или область поиска.",
        "No matches. Change your search or scope.","没有匹配项。请更改搜索条件或范围。")+'</p>'+
        '<button class="outline" data-reset-search>'+regText("Сбросить фильтры","Reset filters","重置筛选")+'</button>';
      return;
    }
    $("#regList").innerHTML=items.sort((a,b)=>Number(!a.publisher)-Number(!b.publisher)||b.history.length-a.history.length)
      .map(x=>'<details '+(items.length===1?"open":"")+'><summary><strong>'+esc(x.name)+'</strong> · '+
        esc(x.history.length?[...new Set(x.history.map(h=>regLabel(h.topic)))].join(" · "):regLabel(x.status))+
        '</summary><code>'+esc(x.package)+'</code> '+esc(x.versionCode??"")+' '+(x.state?stateName(x.state):"")+
        (x.status==="unknown"?'<p>'+regText("Публикаций в реестре нет. Поведение приложения неизвестно.",
          "No registry publications. App behavior is unknown.","数据库暂无相关研究，应用行为未知。")+'</p>':"")+
        (snapshot&&Object.hasOwn(snapshot.profile.rows,x.package)?'<p><button class="primary" data-analyze="'+esc(x.package)+'">'+
          regText("Анализировать APK и DEX","Analyze APK and DEX","分析 APK 和 DEX")+'</button></p>'+
          '<div class="row"><label>'+regText("Время наблюдения, с","Observation time, s","观察时间（秒）")+
          ' <input type="number" min="5" max="60" value="15" class="watchSeconds" required></label>'+
          '<button class="outline" data-watch="'+esc(x.package)+'">'+regText("Начать наблюдение","Start observation","开始观察")+'</button></div>'+
          '<small>'+regText("Запустите приложение сами. Android может скрывать события. Для наблюдения нужен отдельный UID приложения.",
          "Open the app yourself. Android may hide events. A unique app UID is required.","请自行打开应用。Android 可能隐藏事件。需要独立的应用 UID。")+'</small>':"")+
        (x.publisher?'<p>'+source(x.publisher.url,x.publisher.name)+'</p>':"")+
        x.history.map(h=>'<article><b>'+regLabel(h.kind)+'</b> · '+regLabel(h.topic)+' · '+(h.date||"")+
          '<p>'+esc(h.text)+'</p>'+source(h.url,h.author+(h.page?" · "+regText("стр.","p.","页")+h.page:""))+'</article>').join("")+
        (x.siblings.length?'<h4>'+regText("Тот же издатель","Same publisher","同一发布者")+'</h4>'+x.siblings.map(s=>
          '<button class="outline" data-peer="'+esc(s.package)+'">'+esc(s.name)+" · "+(s.studied?regText("Исследование","Study","研究"):regLabel("related"))+'</button>').join(""):"")+
        '</details>').join("");
  }
  body.oninput=e=>{if(e.target.matches(".watchSeconds"))return;selectedPackage="";refresh()};
  body.onclick=e=>{
    const button=e.target.closest("button");if(!button)return;
    if(busy)return;
    if(button.hasAttribute("data-reset-search")){
      selectedPackage=$("#regQuery").value=$("#regKind").value=$("#regTopic").value="";
      refresh();$("#regQuery").focus();return;
    }
    if(button.dataset.watch){
      const seconds=button.closest("details").querySelector(".watchSeconds");
      if(seconds.reportValidity())return analyze(button.dataset.watch,seconds.valueAsNumber).catch(toast);
      return;
    }
    if(button.hasAttribute("data-analyze"))return analyze(button.dataset.analyze).catch(toast);
    if(button.dataset.regBack){report.innerHTML="";content.hidden=false;$("#regQuery").focus();return}
    if(button.dataset.source)file("registry_source",button.dataset.source).catch(e=>toast(String(e)));
    if(button.dataset.peer){
      selectedPackage=button.dataset.peer;
      $("#regQuery").value=selectedPackage;
      $("#regScope").value="all";$("#regKind").value=$("#regTopic").value="";
      refresh();body.scrollTop=0;
    }
  };
  dialog.oncancel=e=>{if(busy){e.preventDefault();action("cancel").catch(toast)}};
  dialog.onclose=()=>{
    dialog.oncancel=null;
    body.oninput=body.onclick=dialog.onclose=null;
    dialog.classList.remove("registry");body.innerHTML="";
  };
  dialog.showModal();refresh();$("#regQuery")?.focus();
}
