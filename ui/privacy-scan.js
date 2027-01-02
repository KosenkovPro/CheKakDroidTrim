"use strict";
// Signals describe declarations, references and class definitions. Combining
// two signals does not establish an argument value or a runtime data flow.
const privacyLabels={
  inventory:["API списка приложений","App inventory API","应用列表 API"],
  services:["Поиск служб по типу","Service query","服务查询"],
  lookup:["Запрос пакета или обработчика","Package or handler lookup","查询包或处理程序"],
  visibility:["Расширенная видимость пакетов","Broad package visibility","广泛的软件包可见性"],
  targeted:["Явно перечислено пакетов","Explicit package declarations","明确列出的应用包"],
  vpnQuery:["Запрос видимости VPN-служб","VPN service visibility","VPN 服务可见性"],
  vpnAction:["Строка VPN-службы","VPN service string","VPN 服务字符串"],
  vpnMarker:["Строка о VPN","VPN-related string","VPN 相关字符串"],
  interfaceMarker:["Имя виртуального интерфейса","Virtual interface name","虚拟接口名称"],
  transport:["Проверка типа сети","Network transport API","网络类型 API"],
  interfaces:["Интерфейсы или MTU","Interfaces or MTU","网络接口或 MTU"],
  proxy:["Настройки прокси","Proxy settings","代理设置"],
  usage:["История использования","Usage history","使用记录"],
  location:["Местоположение","Location","位置"],
  phone:["Данные телефона","Phone information","电话信息"],
  sim:["Оператор, регион или роуминг","Carrier, region or roaming","运营商、地区或漫游"],
  identifiers:["Идентификаторы устройства","Device identifiers","设备标识符"],
  adid:["Рекламный ID","Advertising ID","广告标识符"],
  clipboard:["Буфер обмена","Clipboard","剪贴板"],
  camera:["Камера","Camera","相机"],
  microphone:["Микрофон","Microphone","麦克风"],
  contacts:["Контакты","Contacts","联系人"],
  sdk:["Классы SDK","SDK classes","SDK 类"],
};
function privacySummary(raw,language,record,version){
  const kinds=new Set(), sdks=new Set();
  let skippedStrings=0;
  const label=words=>["ru","en","zh"].includes(language)?words[["ru","en","zh"].indexOf(language)]:regTranslate(language,...words);
  for(const part of raw.parts) {
    for(const src of [part.manifest,...part.dex].filter(Boolean)){
      skippedStrings+=src.skippedStrings||0;
      for(const [kind,value] of src.signals){
        kinds.add(kind);
        if(kind==="sdk")sdks.add(value);
      }
    }
  }
  const has=(...keys)=>keys.some(k=>kinds.has(k));
  const indicators=[];
  if(has("inventory","usage"))indicators.push("inventory");
  if(has("vpnQuery","vpnAction") && has("services"))indicators.push("clients");
  if(has("vpnMarker","interfaceMarker") && has("transport","interfaces"))indicators.push("vpn");
  // Only compare to the specific product. A publisher match never contributes evidence.
  const history=record?.history??[];
  const topics=[...new Set(history.map(h=>h.topic))];
  const comparison={
    reviewedVersion:record?.reviewedVersion??null, registryVersion:version, status:!raw.package?"standalone":record?.status??"unknown",
    buildVerified:false, history, publisher:record?.publisher??null,
    sharedTopics:indicators.filter(t=>topics.includes(t)),
    localOnly:indicators.filter(t=>!topics.includes(t)),
    historicalOnly:topics.filter(t=>!indicators.includes(t)),
  };
  return {...raw,mode:"local_privacy",language,analysis:"static",runtimeVerified:false,
    signals:[...kinds].sort().map(id=>({id,label:label(privacyLabels[id])})),
    sdkHints:[...sdks].sort(),skippedStrings,comparison,
    limits:label(["Декларации и ссылки в коде не доказывают запуск, сбор или передачу данных. Общая тема не подтверждает совпадение поведения. Нативный, загружаемый и скрытый код может остаться незамеченным.",
      "Declarations and references do not establish execution, collection or transmission. A shared topic does not verify behavior. Native, downloaded and obscured code may be missed.",
      "声明和代码引用无法证明执行、收集或传输。主题相同不能证实行为相同。可能遗漏原生、动态加载或混淆的代码。"])};
}
async function localPrivacy(name,a){
  const language=a.language??regLang();
  if(!registryLanguage(language))throw Error("Invalid language");
  const watch=name==="privacy_watch", installed=watch||name==="privacy_scan";
  let raw;
  if(installed){
    const scan=d, profile=user, generation=profileGeneration(scan,a.user);
    if(stale||!a.serial||a.serial!==serial||scan?.serial!==serial||profile?.id!==a.user||
       !Number.isInteger(a.user)||profile.cached||generation===null||!a.package)
      throw Error("Sync profile first");
    const seconds=a.seconds??15;
    if(watch&&(!Number.isInteger(seconds)||seconds<5||seconds>1800))throw Error("Expected 5–1800 seconds");
    const options={};
    if(watch){
      options.seconds=seconds;
      for(const key of ["action","session","otherSession","additionalPackages","scenario","includeScan","saveSession","connections"])
        if(a[key]!==undefined)options[key]=a[key];
    }
    raw=await run(watch?"PrivacyWatch":"PrivacyScan",{package:a.package,user:a.user,generation,...options});
    if(stale||scan!==d||profile!==user||serial!==a.serial||raw.package!==a.package)
      throw Error("Profile or package changed");
  }else{
    raw=await invoke("run",{id:++op,serial:"",job:{kind:"PrivacyFile"}});
  }
  if(stop)throw "cancelled";
  if(watch){
    const attach=v=>watchSummary({...v,serial:a.serial},language);
    if(raw.sessions)return {...raw,language,serial:a.serial,user:a.user};
    if(raw.before)return compareObservations(attach(raw.before),attach(raw.after));
    const {scan,additional,...item}=raw;
    const result=attach(item);
    if(additional)result.additional=additional.map(attach);
    if(scan){
      if(scan.package!==raw.package)throw Error("Unexpected APK package");
      const record=registrySearch({package:raw.package,language}).items[0];
      result.scan=privacySummary(scan,language,record,privacyRegistry.version);
      result.evidence=combinedEvidence(result,result.scan);
    }
    return result;
  }
  const record=raw.package?registrySearch({package:raw.package,language}).items[0]:null;
  return {...privacySummary(raw,language,record,privacyRegistry.version),
    ...(installed?{serial:a.serial,user:a.user}:{})};
}

function localPrivacyPanel(r,source){
  const t=regText,c=r.comparison;
  const labels=new Map(r.signals.map(s=>[s.id,s.label]));
  const list=a=>a.map(esc).join(" · ")||"—";
  const group=(title,topics)=>'<p><b>'+title+'</b> '+list(topics.map(regLabel))+'</p>';
  const signals=src=>src.signals.map(([key,v])=>'<li>'+esc(labels.get(key))+' · <code>'+esc(v)+'</code></li>').join("");
  const manifest=m=>'<details><summary>AndroidManifest.xml · '+t("Разрешения","Permissions","权限")+' '+m.permissions.length+
    ' · queries '+m.queries.length+'</summary><ul>'+signals(m)+'</ul><p>'+list(m.permissions)+'</p><p>'+list(m.queries)+'</p></details>';
  const part=p=>'<article><b>'+esc(p.split??"DEX")+(p.split===""?"base.apk":"")+'</b> · '+p.bytes+' B<p>SHA-256 · <code>'+esc(p.sha256)+'</code></p>'+
    (p.manifest?manifest(p.manifest):"")+p.dex.map(x=>'<details><summary>'+esc(x.name)+' · '+x.signals.length+'</summary><code>'+
    esc(x.sha256)+'</code><ul>'+signals(x)+'</ul></details>').join("")+'</article>';
  return '<h3>'+t("Локальный анализ","Local analysis","本地分析")+' · '+esc(r.package??"DEX")+'</h3>'+
    '<p>versionCode '+esc(r.versionCode??"—")+' · DEX '+r.dexCount+' · '+t("Пропущено длинных строк","Long strings skipped","跳过的长字符串")+' '+r.skippedStrings+'</p>'+
    '<p>'+esc(r.limits)+'</p><h4>'+t("Признаки в файлах","File evidence","文件证据")+'</h4><p>'+
    (r.signals.length?list([...labels.values()]):t("Сигналов по этим правилам нет","No matches for these rules","这些规则没有命中"))+'</p>'+
    '<p>SDK · '+list(r.sdkHints)+'</p>'+
    (r.nativeLibraries?'<p>'+t("Есть нативные библиотеки. Их код не анализировался.","Native libraries present. Their code was not inspected.","存在未分析的原生库。")+'</p>':"")+
    '<h4>'+regTitle()+' · '+esc(c.registryVersion)+'</h4>'+
    (c.status==="standalone"?t("У DEX нет проверяемого ID пакета.","Standalone DEX has no verifiable package ID.","独立 DEX 无法验证包名。"):
     (c.publisher?source(c.publisher.url,c.publisher.name):"")+
     (c.status==="studied"?"":regLabel(c.status))+
     group(t("Общие темы","Shared topics","共同主题"),c.sharedTopics)+
     group(t("Только локальные признаки","Local indicators only","仅本地迹象"),c.localOnly)+
     group(t("Только в истории","Historical evidence only","仅历史记录"),c.historicalOnly)+
     c.history.map(h=>'<p>'+source(h.url,h.author+(h.page?" · "+h.page:""))+' '+esc(h.date||"")+' · '+regLabel(h.kind)+' · '+esc(h.text)+'</p>').join(""))+
    '<h4>'+t("Основания по файлам","Evidence by file","按文件查看证据")+'</h4>'+r.parts.map(part).join("");
}

function watchSummary(raw,language){
  const t=(...words)=>regTranslate(language,...words);
  const labels={
    access:t("Доступ","Access","访问"),
    rejection:t("Отказ","Rejected","拒绝"),
    running:t("Активно при замере","Active at sample","采样时正在运行")
  };
  return {...raw,language,events:raw.events.map(e=>({...e,label:labels[e.kind]})),
    limits:t("Показано первое обнаружение каждой операции и результата. Активная операция могла начаться раньше. AppOps может пропускать события. Объём трафика UID не раскрывает адреса, содержимое, проверку VPN или передачу списка приложений.",
    "Only the first detection per operation and outcome is shown. Active operations may predate observation. AppOps can miss events. UID traffic totals do not identify destinations, content, VPN checks or transmission of an app list.",
    "仅显示每种操作和结果的首次发现。运行中的操作可能更早开始。AppOps 可能漏报。UID 流量不能确定目的地址、内容、VPN 检测或应用列表传输。")};
}
function observationTable(r){
  const t=regText, missing=t("Нет данных","Unavailable","不可用");
  const bytes=v=>v?("↓ "+esc(v.rxBytes)+" · ↑ "+esc(v.txBytes)):missing;
  return '<h3>'+t("Наблюдение","Observation","观察")+" · "+esc(r.package)+'</h3>'+
    '<p>UID '+esc(r.uid)+' · AppOps '+r.appOpsSamples+'/'+r.timeline.length+' · '+
    t("Не распознано","Unparsed","未解析")+" "+r.unparsed+'</p><p>'+
    t("Трафик за сеанс, байт","Session traffic, bytes","会话流量（字节）")+" "+bytes(r.traffic)+'</p>'+
    '<p>'+esc(r.limits)+'</p>'+connectionPanel(r.connections)+'<h4>'+t("События Android","Android events","Android 事件")+'</h4>'+
    (r.events.length?r.events.map(e=>'<article><b>'+esc(e.op)+'</b> · '+esc(e.label)+' · '+esc(e.sampleMs)+' ms</article>').join(""):
      '<p>'+(r.appOpsSamples?t("События не обнаружены","No events detected","未检测到事件"):missing)+'</p>')+
    trafficChart(r)+'<details><summary>'+t("Все замеры","All samples","所有采样")+'</summary><table><thead><tr><th>'+t("Замер, мс","Sample, ms","采样（毫秒）")+'</th><th>AppOps</th><th>'+
    t("За интервал, байт","Interval, bytes","区间流量（字节）")+'</th></tr></thead><tbody>'+
    r.timeline.map((v,i)=>'<tr><td>'+esc(v.sampleMs)+'</td><td>'+(v.appOpsAvailable?"✓":missing)+'</td><td>'+
      (i?bytes(v.traffic):v.networkAvailable?t("Начало","Baseline","基线"):missing)+'</td></tr>').join("")+'</tbody></table></details>';
}

// An observed AppOp is evidence of that operation only. No causal inference
// between an API reference, a byte counter and a historical finding.
function combinedEvidence(live,scan){
  if(live.package!==scan.package)throw Error("Package mismatch");
  const groups={
    camera:["CAMERA"],microphone:["RECORD_AUDIO"],location:["COARSE_LOCATION","FINE_LOCATION","GPS"],
    contacts:["READ_CONTACTS","WRITE_CONTACTS"],clipboard:["READ_CLIPBOARD"],usage:["GET_USAGE_STATS"],
    phone:["READ_PHONE_STATE","READ_PHONE_NUMBERS"]
  };
  const features=new Set(scan.signals.map(s=>s.id));
  const history=scan.comparison.history;
  const topics=new Set([...Object.keys(groups),...features,...history.map(h=>h.topic),
    ...scan.comparison.sharedTopics,...scan.comparison.localOnly]);
  const evidence=[];
  for(const id of topics){
    const ops=live.events.filter(e=>groups[id]?.includes(e.op));
    const references=features.has(id)||scan.comparison.sharedTopics.includes(id)||scan.comparison.localOnly.includes(id);
    const publications=history.filter(h=>h.topic===id);
    if(!references&&!ops.length&&!publications.length)continue;
    const sensitive=Object.hasOwn(groups,id)||["inventory","vpn","clients","identifiers","adid","visibility"].includes(id);
    evidence.push({id,references,operations:ops,publications,
      attention:sensitive&&(references||ops.some(e=>e.kind!=="rejection"))?"review":"context",
      levels:[...(references?["static"]:[]),...(ops.length?["appops"]:[]),...new Set(publications.map(p=>p.kind))]});
  }
  return {topics:evidence,registryBuildVerified:false,transmissionVerified:false};
}
function compareObservations(before,after){
  for(const key of ["package","serial","user","generation","device"])
    if(before[key]!==after[key])throw Error("Observation scope mismatch");
  const keys=r=>new Set(r.events.map(e=>e.op+"/"+e.kind));
  const difference=(a,b)=>[...a].filter(v=>!b.has(v));
  const rates=r=>{
    const ms=r.timeline.at(-1)?.sampleMs;
    return !ms||!r.traffic?null:Object.fromEntries(["rxBytes","txBytes"].map(key=>[key,Math.round(r.traffic[key]*1000/ms)]));
  };
  const left=keys(before),right=keys(after);
  return {package:before.package,language:before.language,before,after,comparison:{
    versionChanged:before.versionCode==null||after.versionCode==null?null:before.versionCode!==after.versionCode,
    uidChanged:before.uid!==after.uid,onlyBefore:difference(left,right),onlyAfter:difference(right,left),
    bytesPerSecond:[rates(before),rates(after)],
    incomplete:[before,after].some(r=>!r.traffic||r.unparsed||r.appOpsSamples!==r.timeline.length)}};
}
function trafficChart(r){
  const t=regText,series=r.timeline.slice(1);
  if(!series.length)return "";
  const max=Math.max(1,...series.flatMap(x=>[x.traffic?.rxBytes||0,x.traffic?.txBytes||0]));
  const title=t("Трафик за интервал, байт","Traffic per interval, bytes","每个区间的流量（字节）");
  const bars=series.map(({traffic},i)=>{
    if(!traffic)return '<rect x="'+(i*10)+'" width="9" height="100" fill="currentColor" opacity=".3"/>';
    return ["rxBytes","txBytes"].map((k,j)=>{
      const h=traffic[k]?Math.max(1,traffic[k]*100/max):0;
      return '<rect x="'+(i*10+j*4)+'" y="'+(100-h)+'" width="4" height="'+h+'" fill="'+(j?"#d48920":"#3187db")+'"/>';
    }).join("");
  }).join("");
  return '<figure class="trafficChart"><figcaption>'+title+' · max '+esc(max)+' · '+
    t("↓ синий · ↑ оранжевый · серый — нет данных","↓ blue · ↑ orange · grey means unavailable","↓ 蓝色 · ↑ 橙色 · 灰色表示无数据")+
    '</figcaption><svg role="img" aria-label="'+esc(title)+'" viewBox="0 0 '+(series.length*10)+' 100" preserveAspectRatio="none">'+bars+'</svg></figure>';
}
function sessionLabel(r){
  const t=regText;
  return [r.startedAt?new Date(r.startedAt).toLocaleString():"",{
    idle:t("Покой","Idle","空闲"),active:t("Использование","Active use","使用中"),update:t("После обновления","After update","更新后")
  }[r.scenario],r.versionCode!=null?"v"+r.versionCode:"",r.seconds+" s"].filter(Boolean).join(" · ");
}
function observationHistory(r){
  const t=regText;
  if(!r.sessions.length)return '<p>'+t("Сохранённых сеансов пока нет. Включите сохранение перед наблюдением.","No saved sessions. Enable saving before observing.","暂无保存的会话。请在观察前启用保存。")+'</p>';
  const entries=r.sessions.map(x=>[x.session,sessionLabel(x)]);
  const one=t("Первый сеанс","First session","第一场"),two=t("Второй сеанс","Second session","第二场");
  return '<h3>'+esc(r.package)+'</h3><div class="row"><label>'+one+select("watchOne",entries,entries[0][0],one)+'</label>'+
    '<button data-session="show">'+t("Открыть","Open","打开")+'</button></div>'+
    (entries.length>1?'<div class="row"><label>'+two+select("watchTwo",entries,entries[1][0],two)+'</label><button data-session="compare">'+
      t("Сравнить","Compare","比较")+'</button></div>':"");
}
function watchPanel(r,source){
  const t=regText;
  if(r.sessions)return observationHistory(r);
  if(r.before){
    const c=r.comparison;
    const speed=v=>v?"↓ "+esc(v.rxBytes)+" · ↑ "+esc(v.txBytes):"—";
    return '<h3>'+t("Сравнение наблюдений","Observation comparison","观察比较")+'</h3>'+
      '<table><thead><tr><th>'+t("Сеанс","Session","会话")+'</th><th>B/s</th><th>'+t("Только в этом сеансе","Only in this session","仅在本次会话中")+
      '</th></tr></thead><tbody>'+[r.before,r.after].map((x,i)=>'<tr><td>'+esc(sessionLabel(x))+'</td><td>'+speed(c.bytesPerSecond[i])+'</td><td>'+
        esc((i?c.onlyAfter:c.onlyBefore).join(", ")||"—")+'</td></tr>').join("")+'</tbody></table>'+
      (c.incomplete?'<p class="warn">'+t("Есть пропуски в данных","Incomplete measurements","数据不完整")+'</p>':"")+
      (c.uidChanged?'<p class="warn">'+t("UID изменился","UID changed","UID 已更改")+'</p>':"")+
      watchPanel(r.before,source)+watchPanel(r.after,source);
  }
  const header='<p>'+esc(sessionLabel(r))+'</p>'+(r.saveFailed?'<p role="alert">'+t("Не удалось сохранить сеанс","Session could not be saved","会话保存失败")+'</p>':"");
  const table=header+observationTable(r)+(r.additional||[]).map(observationTable).join("");
  if(!r.scan)return table+(r.scanError?'<p role="alert">'+t("APK недоступен","APK unavailable","APK 不可用")+" · "+esc(r.scanError)+'</p>':"");
  const c=r.scan.comparison;
  return '<h2>'+esc(r.package)+'</h2><p>'+t("Версия на устройстве","Installed version","已安装版本")+" "+esc(r.versionCode??r.scan.versionCode??"—")+" · "+
    t("Версия из исследования","Reviewed version","研究版本")+" "+esc(c.reviewedVersion??"—")+'</p>'+
    '<p>'+t("Проверяйте назначение функции. Доступ к камере может быть ожидаемым. Версия исследования не подтверждена.",
    "Check the app’s purpose. Camera access may be expected. The study build is unverified.","请结合应用用途判断。相机访问可能符合预期。未验证研究版本。")+'</p>'+
    r.evidence.topics.map(x=>'<article><b>'+esc(privacyLabels[x.id]?t(...privacyLabels[x.id]):regLabel(x.id))+'</b> · '+
      (x.attention==="review"?t("Проверить назначение","Review purpose","检查用途"):t("Для сведения","Context","背景"))+
      '<p>'+x.levels.map(k=>k==="appops"?"AppOps":esc(regLabel(k))).join(" · ")+'</p>'+
      x.operations.map(e=>esc(e.op+" · "+e.label)).join(" · ")+'</article>').join("")+
    table+localPrivacyPanel(r.scan,source);
}
function connectionPanel(c){
  if(!c)return "";
  const t=regText;
  return '<h4>'+t("Адреса соединений","Remote endpoints","远程端点")+' · '+esc(c.tablesRead)+' / '+esc(c.tablesExpected)+'</h4>'+
    '<p>'+t("Видны только соединения UID в момент замера. IP не определяет владельца, содержание или направление передачи. Короткие соединения можно пропустить.",
    "Only UID connections at sample time are visible. IPs cannot establish ownership, contents or direction of transfer. Brief connections may be missed.",
    "仅显示采样时该 UID 的连接。IP 无法确定所有者、内容或传输方向，短连接可能遗漏。")+'</p>'+
    (c.tablesRead!==c.tablesExpected||c.truncated?'<p class="warn">'+t("Данные неполные","Incomplete measurements","数据不完整")+'</p>':"")+
    (c.peers.length?c.peers.map(p=>'<p><code>'+esc(p.protocol+" "+p.remote)+'</code> · '+esc(p.firstSampleMs)+"–"+esc(p.lastSampleMs)+' ms</p>').join(""):
      '<p>'+t("Адресов в замерах нет","No addresses observed","未观察到地址")+'</p>');
}
