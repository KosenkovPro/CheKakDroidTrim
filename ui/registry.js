"use strict";
let privacyRegistry;
const regLang = () => pref.locale==="zh-Hans"?"zh":pref.locale??"en";
function regTranslate(language,ru,en,zh){
  if(language==="ru")return ru;
  if(language==="zh"||language==="zh-Hans")return zh??en;
  if(language==="en")return en;
  return (typeof translations!=="undefined"&&Object.hasOwn(translations,language)&&Object.hasOwn(translations[language],en))?translations[language][en]:en;
}
const registryLanguage = lang => ["ru","en","zh","zh-Hans","zh-Hant","es","de","fr","pt","it","ja","ko","tr","pl"].includes(lang);
const regText = (...args) => regTranslate(regLang(),...args);
const regTitle = () => regText("Приватность","Privacy","隐私");
const regCategories=["finance","commerce","communication","utilities","travel","media","security","stores"];
const regLabels = {
  reply:["Ответ издателя","Publisher response","发布者回应"],
  correction:["Исправление","Correction","更正"],
  finance:["Финансы","Finance","金融"],
  commerce:["Торговля","Commerce","购物"],
  communication:["Связь","Communication","通信"],
  utilities:["Сервисы","Utilities","实用工具"],
  travel:["Поездки","Travel","出行"],
  media:["Медиа","Media","媒体"],
  security:["Защита","Security","安全"],
  stores:["Магазины приложений","App stores","应用商店"],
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
const regKinds = ["static","observed","declared","reply","correction","limited","report","related","unknown"];
const regTopics = ["clients","vpn","inventory","restriction"];
const regLabel = id => regText(...regLabels[id]);
function registrySearch(a={}, db=privacyRegistry, scan=d, profile=user) {
  const language=a.language ?? regLang();
  if (!registryLanguage(language) ||
      (a.category!==undefined && !regCategories.includes(a.category)) ||
      (a.kind!==undefined && !regKinds.includes(a.kind)) ||
      (a.topic!==undefined && !regTopics.includes(a.topic))) throw Error("Invalid registry filter");
  const inventory = a.serial!==undefined || a.user!==undefined;
  if (inventory && (!a.serial || !Number.isInteger(a.user) || stale || scan?.serial!==a.serial ||
      profile?.id!==a.user || profile.cached || profile.issues.length)) throw Error("Sync profile first");
  const byId=new Map(db.apps.map(x=>[x.package,x]));
  const byPublisher=new Map();
  for(const record of db.apps) {
    if(!byPublisher.has(record.publisher))byPublisher.set(record.publisher,[]);
    byPublisher.get(record.publisher).push(record);
  }
  const keys=inventory ? Object.keys(profile.rows).filter(k=>["Enabled","Disabled"].includes(profile.rows[k])) : [...byId.keys()];
  const items=[], counts={studied:0,related:0,unknown:0};
  const q=(a.query??"").trim().toLowerCase();
  for(const id of keys.sort()) {
    const app=byId.get(id);
    const publisher=app ? db.publishers[app.publisher] : null;
    const status=!app?"unknown":app.history.length?"studied":"related";
    counts[status]++;
    if(a.category && app?.category!==a.category)continue;
    if(a.package!==undefined && id!==a.package) continue;
    if(q&&![id,app?.name,publisher?.name,app?.reviewedVersion,app?.apkSha256,app?.signerSha256,
      ...(app?.history||[]).flatMap(h=>{
        const f=db.findings[h.finding];
        return [db.sources[f.source].author,...(f.en.match(/\b[A-Z]+(?:_[A-Z]+)+\b/g)||[])];
      })].some(x=>x?.toLowerCase().includes(q))) continue;
    const history=(app?.history||[]).map(h=>{
      const f=db.findings[h.finding], source=db.sources[f.source];
      return {id:h.finding,kind:f.kind,topic:f.topic,date:f.date,text:regTranslate(language,f.ru,f.en,f.zh),reviewedVersion:h.reviewedVersion??app.reviewedVersion??null,
              url:source.url,author:source.author,page:h.page??f.page};
    });
    if((a.kind||a.topic) && !(status===a.kind&&!a.topic) &&
      !history.some(h=>(!a.kind||h.kind===a.kind)&&(!a.topic||h.topic===a.topic)))continue;
    const siblings=app?byPublisher.get(app.publisher).filter(x=>x!==app)
      .map(x=>({package:x.package,name:x.name,studied:!!x.history.length})):[];
    items.push({package:id,category:app?.category??null,name:app?.name??id,publisher,status,history,siblings,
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
async function openObservationAction(selected,pkg,actionName){
  if(selected.serial!==serial||selected.user!==user?.id||stale||busy)throw Error("Sync profile first");
  if(actionName==="wizard")return startWizard([pkg],null);
  return task(async()=>{
    const plan=await extra("privacy_profile",{...selected,package:pkg,preset:actionName,action:"preview"});
    report=JSON.stringify(plan,null,2);tab=5;
  });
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
    filter("regCategory",regText("Все категории","All categories","所有类别"),regCategories)+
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
  let nextUpdate=null;
  content.insertAdjacentHTML("afterbegin",'<details id="regUpdates"><summary>'+regText("Обновления реестра","Registry updates","数据库更新")+'</summary><div role="status"></div></details>');
  const controls=$("#regUpdates");
  controls.ontoggle=async()=>{
    if(!controls.open)return;
    const target=controls.querySelector("div");
    try{target.innerHTML=registryPanel(await registryCall("status"))}
    catch(e){target.textContent=String(e)}
  };
  let currentWatch=null, pendingAction=null, exportData=null;
  const scanAtOpen=d,profileAtOpen=user;
  async function analyze(pkg,seconds,options={}){
    const measuring=seconds&&!options.action;
    if(measuring)currentWatch={pkg,seconds,options};
    else if(seconds)currentWatch={pkg};
    if(pkg&&(scanAtOpen!==d||profileAtOpen!==user||stale))throw Error("Sync profile first");
    content.hidden=true;
    report.innerHTML='<p role="status">'+(measuring?esc(pkg)+" · "+seconds+" "+regText("с. Откройте приложение на Android и выполните проверяемое действие.","s. Open the app on Android and perform the action to check.","秒。请在 Android 上打开应用并执行待检查的操作。"):regText("Чтение файлов…","Reading files…","正在读取文件…"))+'</p>';
    if(measuring)report.insertAdjacentHTML("beforeend",'<progress id="watchProgress" aria-label="AppOps"></progress><p id="watchRemaining"></p><button class="outline" data-background>'+regText("В фон","Run in background","后台运行")+'</button>');
    $("#actions").innerHTML=btn("cancel",regText("Отмена","Cancel","取消"),"outline");
    body.scrollTop=0;
    let error="";
    const result=await task(async()=>{
      try{
        const observe=()=>localPrivacy("privacy_watch",{...selected,package:pkg,seconds,...options});
        return measuring?await trackedAnalysis("privacy_watch",observe):seconds?await observe():
          await localPrivacy(pkg?"privacy_scan":"privacy_file",pkg?{...selected,package:pkg}:{});
      }
      catch(e){error=String(e);throw e}
    });
    if(!dialog.open){
      if(measuring&&result)completedWatch={result,scan:scanAtOpen,profile:profileAtOpen};
      if(measuring)render();
      return;
    }
    $("#actions").innerHTML=closeButton;
    exportData=seconds?result:null;
    report.innerHTML='<button data-reg-back="1" class="outline">← '+regText("Назад","Back","返回")+'</button>'+
      (result?(seconds?watchPanel(result,source):localPrivacyPanel(result,source)):'<p role="alert">'+esc(registryError(error))+'</p>'+
        (error&&error!=="cancelled"?'<details><summary>'+regText("Подробности","Details","详情")+'</summary><code>'+esc(error)+'</code></details>':""));
    if(seconds&&result&&!result.sessions){
      const row=rows.find(x=>x.p===pkg);
      report.insertAdjacentHTML("beforeend",'<div class="row">'+
        (measuring?'<button data-repeat>'+regText("Повторить проверку","Repeat check","重新检查")+'</button>':"")+
        '<button class="outline" data-history="'+esc(pkg)+'">'+regText("История","History","历史记录")+'</button>'+
        (row?'<button data-next="background">'+regText("Проверить ограничение фона","Preview background limit","预览后台限制")+'</button>'+
        (row.s==="Enabled"?'<button data-next="wizard">'+T("Мастер удаления","Removal wizard")+'</button>':""):"")+'</div>');
    }
    if(exportData)report.insertAdjacentHTML("beforeend",exportButtons());
    report.querySelector("button").focus();
  }
  let selectedPackage=id;
  function refresh(){
    const a={query:$("#regQuery").value,category:$("#regCategory").value||undefined,kind:$("#regKind").value||undefined,topic:$("#regTopic").value||undefined};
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
          ' <input type="number" min="5" max="1800" value="15" class="watchSeconds" required></label>'+
          '<label>'+regText("Сценарий","Scenario","场景")+' <select class="watchScenario"><option value="active">'+regText("Использование","Active use","使用中")+'</option><option value="idle">'+regText("Покой","Idle","空闲")+'</option><option value="update">'+regText("После обновления","After update","更新后")+'</option></select></label>'+
          '<button class="outline" data-watch="'+esc(x.package)+'">'+regText("Начать наблюдение","Start observation","开始观察")+'</button>'+
          '<button data-combine="'+esc(x.package)+'">'+regText("Наблюдение и анализ APK","Observe and scan APK","观察并分析 APK")+'</button>'+
          '<button data-history="'+esc(x.package)+'">'+regText("История","History","历史记录")+'</button></div>'+
          '<div class="row"><label><input type="checkbox" class="watchSave"> '+regText("Сохранить локально до 30 сеансов на приложение","Keep up to 30 local sessions per app","每个应用在本地保留最多 30 次会话")+'</label>'+
          '<label><input type="checkbox" class="watchConnections"> '+regText("Читать IP и порты соединений. Они попадут в отчёт и при сохранении в историю.",
          "Read connection IPs and ports. These will appear in the report and any saved session.","读取连接 IP 和端口。地址将显示在报告和保存的会话中。")+'</label>'+
          '<label>'+regText("Ещё до 4 ID пакетов через запятую","Up to 4 more package IDs, comma separated","最多再输入 4 个包名，以逗号分隔")+' <input class="watchMore"></label></div>'+
          '<small>'+regText("Запустите приложение сами. Android может скрывать события. Для наблюдения нужен отдельный UID приложения.",
          "Open the app yourself. Android may hide events. A unique app UID is required.","请自行打开应用。Android 可能隐藏事件。需要独立的应用 UID。")+'</small>':"")+
        (x.publisher?'<p>'+source(x.publisher.url,x.publisher.name)+'</p>':"")+
        (x.apkSha256?'<p>APK SHA-256 · <code>'+esc(x.apkSha256)+'</code></p>':"")+
        (x.signerSha256?'<p>'+regText("Сертификат","Certificate","证书")+' SHA-256 · <code>'+esc(x.signerSha256)+'</code></p>':"")+
        x.history.map(h=>'<article><b>'+regLabel(h.kind)+'</b> · '+regLabel(h.topic)+' · '+esc(h.date||"")+(h.reviewedVersion?" · "+esc(h.reviewedVersion):"")+
          '<p>'+esc(h.text)+'</p>'+source(h.url,h.author+(h.page?" · "+regText("стр.","p.","页")+h.page:""))+'</article>').join("")+
        (x.siblings.length?'<h4>'+regText("Тот же издатель","Same publisher","同一发布者")+'</h4>'+x.siblings.map(s=>
          '<button class="outline" data-peer="'+esc(s.package)+'">'+esc(s.name)+" · "+(s.studied?regText("Исследование","Study","研究"):regLabel("related"))+'</button>').join(""):"")+
        '</details>').join("");
  }
  body.oninput=e=>{if(e.target.closest("#regReport")||e.target.matches(".watchSeconds,.watchSave,.watchConnections,.watchScenario,.watchMore"))return;selectedPackage="";refresh()};
  body.onclick=e=>{
    const button=e.target.closest("button");if(!button)return;
    if(button.hasAttribute("data-background")&&busy){dialog.close("background");return}
    if(busy)return;
    if(button.dataset.registryAction){
      nextUpdate={action:button.dataset.registryAction,digest:button.dataset.digest,intervalDays:Number(button.dataset.days)};
      dialog.close("update");return;
    }
    if(button.dataset.observationExport&&exportData)return saveObservation(exportData,button);
    if(button.dataset.history)return analyze(button.dataset.history,15,{action:"history"}).catch(toast);
    if(button.dataset.session)return analyze(currentWatch.pkg,15,{action:button.dataset.session,session:$("#watchOne").value,
      otherSession:button.dataset.session==="compare"?$("#watchTwo").value:undefined}).catch(toast);
    if(button.hasAttribute("data-repeat"))return analyze(currentWatch.pkg,currentWatch.seconds,currentWatch.options).catch(toast);
    if(button.dataset.next){
      pendingAction={pkg:currentWatch.pkg,action:button.dataset.next};
      dialog.close("next");return;
    }
    if(button.hasAttribute("data-reset-search")){
      selectedPackage=$("#regQuery").value=$("#regCategory").value=$("#regKind").value=$("#regTopic").value="";
      refresh();$("#regQuery").focus();return;
    }
    if(button.dataset.watch||button.dataset.combine){
      const card=button.closest("details"),seconds=card.querySelector(".watchSeconds");
      const additionalPackages=card.querySelector(".watchMore").value.split(/[\s,]+/).filter(Boolean);
      if(additionalPackages.length>4)return toast(regText("Не больше четырёх дополнительных пакетов","At most four additional packages","最多四个附加包"));
      if(seconds.reportValidity())return analyze(button.dataset.watch||button.dataset.combine,seconds.valueAsNumber,{
        connections:card.querySelector(".watchConnections").checked,additionalPackages,includeScan:!!button.dataset.combine,saveSession:card.querySelector(".watchSave").checked,
        scenario:card.querySelector(".watchScenario").value
      }).catch(toast);
      return;
    }
    if(button.hasAttribute("data-analyze"))return analyze(button.dataset.analyze).catch(toast);
    if(button.dataset.regBack){report.innerHTML="";content.hidden=false;$("#regQuery").focus();return}
    if(button.dataset.source)file("registry_source",button.dataset.source).catch(e=>toast(String(e)));
    if(button.dataset.peer){
      selectedPackage=button.dataset.peer;
      $("#regQuery").value=selectedPackage;
      $("#regScope").value="all";$("#regCategory").value=$("#regKind").value=$("#regTopic").value="";
      refresh();body.scrollTop=0;
    }
  };
  dialog.oncancel=e=>{if(busy){e.preventDefault();action("cancel").catch(toast)}};
  dialog.onclose=()=>{
    dialog.oncancel=null;
    body.oninput=body.onclick=dialog.onclose=null;
    dialog.classList.remove("registry");body.innerHTML="";
    if(nextUpdate)task(()=>updateRegistry(nextUpdate)).then(async()=>{
      await showRegistry(id);
      const panel=$("#regUpdates");if(panel)panel.open=true;
    }).catch(e=>toast(String(e)));
    if(pendingAction&&scanAtOpen===d&&profileAtOpen===user)
      openObservationAction(selected,pendingAction.pkg,pendingAction.action).catch(e=>toast(String(e)));
  };
  dialog.showModal();refresh();$("#regQuery")?.focus();
}

let completedWatch=null;
function showCompletedWatch(){
  const dialog=$("dialog"),body=dialog.querySelector("section");
  if(busy||dialog.open||dialog.onclose||stale||completedWatch?.scan!==d||completedWatch?.profile!==user)return;
  dialog.classList.add("registry");
  body.setAttribute("aria-label",regTitle());
  const source=(url,label)=>'<button data-source="'+esc(url)+'">'+esc(label)+'</button>';
  const data=completedWatch.result;
  body.innerHTML=watchPanel(data,source)+exportButtons();
  body.onclick=e=>{
    const button=e.target.closest("[data-observation-export]");
    if(button)return saveObservation(data,button);
    const url=e.target.closest("[data-source]")?.dataset.source;
    if(url)file("registry_source",url).catch(e=>toast(String(e)));
  };
  $("#actions").innerHTML=btn("no",regText("Закрыть","Close","关闭"),"outline");
  dialog.onclose=()=>{
    body.onclick=dialog.onclose=null;dialog.classList.remove("registry");body.innerHTML="";
  };
  dialog.showModal();
}

const registryCall=(action,approval=null)=>invoke("registry_update",{action,approval});
function registryInterval(days){
  return days===1?regText("Ежедневно","Daily","每天"):days===7?regText("Еженедельно","Weekly","每周"):regText("Вручную","Manual","手动");
}
function registryChanges(plan){
  return plan.changes.map(x=>({added:"+",removed:"−",changed:"~"})[x.change]+" "+x.package).join("\n");
}
function registryPanel(plan){
  const button=(action,label,days="")=>'<button type="button" class="outline" data-registry-action="'+action+'" data-days="'+days+'" data-digest="'+esc(plan.digest||"")+'">'+label+'</button>';
  return (plan.invalid?'<p>'+regText("Локальная копия повреждена или устарела. Используется встроенная.","Invalid or old local copy. Using built-in data.","本地副本无效或过期，正在使用内置数据。")+'</p>':"")+
    '<p>'+regText("Проверка на GitHub при открытом приложении. Список пакетов остаётся здесь. Установка только вручную.","Checks GitHub while open. Your package list stays local. Install manually.","仅在运行期间检查 GitHub。应用列表保留在本地。手动安装。")+'</p>'+
    '<p>'+registryInterval(plan.intervalDays)+" · "+(plan.checked?esc(new Date(plan.checked).toLocaleString()):"—")+'</p>'+
    '<div class="row">'+[0,1,7].filter(n=>n!==plan.intervalDays).map(n=>button("schedule",registryInterval(n),n)).join("")+
    button("check",regText("Проверить","Check now","检查"))+
    (plan.invalid||plan.current!==plan.builtin?button("reset",regText("Вернуть встроенный реестр","Restore built-in registry","恢复内置数据库")):"")+'</div>'+
    (plan.target?'<p>'+esc(plan.current+" → "+plan.target)+'</p><pre>'+esc(registryChanges(plan))+'</pre>':"")+
    (plan.available?button("install",regText("Установить","Install","安装")):"");
}
async function updateRegistry({action,digest,intervalDays}){
  if(action==="status"||action==="check")return registryCall(action);
  const schedule=action==="schedule",reset=action==="reset";
  if(schedule&&![0,1,7].includes(intervalDays))throw Error("intervalDays: 0, 1, 7");
  if(!schedule&&!reset&&action!=="install")throw Error("action");
  const plan=schedule?{intervalDays}:await registryCall(reset?"preview_reset":"status");
  if(!schedule&&!reset&&(!digest||digest!==plan.digest))throw Error("Check registry again");
  if(!schedule&&!plan.available)return plan;
  const message=schedule?
    regText("Проверять реестр на GitHub при открытом приложении? Автоустановка отключена.","Check GitHub while the app is open? No automatic installation.","应用运行时检查 GitHub？不会自动安装。")+"\n"+registryInterval(intervalDays):
    [reset?regText("Вернуть встроенный реестр?","Restore built-in registry?","恢复内置数据库？"):regText("Обновить реестр?","Update registry?","更新数据库？"),
    plan.current+" → "+plan.target,registryChanges(plan),"SHA-256 "+plan.digest].join("\n");
  if(stop||!await confirmPlan(message)||stop)throw "cancelled";
  const {catalog,...result}=await registryCall(action,plan);
  privacyRegistry=catalog;
  refresh();
  return result;
}
function startRegistryScheduler(){
  let notified="",running=false;
  async function check(){
    if(running||busy||mcpActive!==null)return;
    running=true;
    try{
      const data=await registryCall("tick");
      if(data.available&&data.digest!==notified&&!busy){
        notified=data.digest;
        toast(regText("Есть обновление реестра. Откройте «Приватность».","Registry update available under Privacy.","隐私数据库有更新。"));
      }
    }catch{ /* Keep the last verified registry offline. */ }
    finally{running=false}
  }
  setTimeout(check,10000);
  setInterval(check,3600000);
}
