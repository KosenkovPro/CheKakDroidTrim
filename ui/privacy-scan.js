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
  const label=words=>words[["ru","en","zh"].indexOf(language)];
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
    registryVersion:version, status:!raw.package?"standalone":record?.status??"unknown",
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
  if(!["ru","en","zh"].includes(language))throw Error("Invalid language");
  const watch=name==="privacy_watch", installed=watch||name==="privacy_scan";
  let raw;
  if(installed){
    const scan=d, profile=user, generation=profileGeneration(scan,a.user);
    if(stale||!a.serial||a.serial!==serial||scan?.serial!==serial||profile?.id!==a.user||
       !Number.isInteger(a.user)||profile.cached||generation===null||!a.package)
      throw Error("Sync profile first");
    const seconds=a.seconds??15;
    if(watch&&(!Number.isInteger(seconds)||seconds<5||seconds>60))throw Error("Expected 5–60 seconds");
    raw=await run(watch?"PrivacyWatch":"PrivacyScan",{package:a.package,user:a.user,generation,...(watch?{seconds}:{})});
    if(stale||scan!==d||profile!==user||serial!==a.serial||raw.package!==a.package)
      throw Error("Profile or package changed");
  }else{
    raw=await invoke("run",{id:++op,serial:"",job:{kind:"PrivacyFile"}});
  }
  if(stop)throw "cancelled";
  if(watch)return watchSummary({...raw,serial:a.serial},language);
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
  const t=(ru,en,zh)=>({ru,en,zh})[language];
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
function watchPanel(r){
  const t=regText, missing=t("Нет данных","Unavailable","不可用");
  const bytes=v=>v?("↓ "+esc(v.rxBytes)+" · ↑ "+esc(v.txBytes)):missing;
  return '<h3>'+t("Наблюдение","Observation","观察")+" · "+esc(r.package)+'</h3>'+
    '<p>UID '+esc(r.uid)+' · AppOps '+r.appOpsSamples+'/'+r.timeline.length+' · '+
    t("Не распознано","Unparsed","未解析")+" "+r.unparsed+'</p><p>'+
    t("Трафик за сеанс, байт","Session traffic, bytes","会话流量（字节）")+" "+bytes(r.traffic)+'</p>'+
    '<p>'+esc(r.limits)+'</p><h4>'+t("События Android","Android events","Android 事件")+'</h4>'+
    (r.events.length?r.events.map(e=>'<article><b>'+esc(e.op)+'</b> · '+esc(e.label)+' · '+esc(e.sampleMs)+' ms</article>').join(""):
      '<p>'+(r.appOpsSamples?t("События не обнаружены","No events detected","未检测到事件"):missing)+'</p>')+
    '<table><thead><tr><th>'+t("Замер, мс","Sample, ms","采样（毫秒）")+'</th><th>AppOps</th><th>'+
    t("За интервал, байт","Interval, bytes","区间流量（字节）")+'</th></tr></thead><tbody>'+
    r.timeline.map((v,i)=>'<tr><td>'+esc(v.sampleMs)+'</td><td>'+(v.appOpsAvailable?"✓":missing)+'</td><td>'+
      (i?bytes(v.traffic):v.networkAvailable?t("Начало","Baseline","基线"):missing)+'</td></tr>').join("")+'</tbody></table>';
}
