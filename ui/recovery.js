"use strict";
let recoverySummary=null;
function recoveryBadge(){
  const v=recoverySummary;
  if(!v||v.scan!==d||v.profile!==user||stale)return "";
  return " · "+(v.due?T("Пора проверить","Review due")+" "+v.due:v.count);
}
function recoveryRows(records,scan,profile,time){
  const generation=profileGeneration(scan,profile.id),build=buildInfo(scan).fingerprint;
  const seen=new Set();
  return records.map(row=>{
    const same=generation!==null&&generation===row.generation;
    const firmwareChanged=build&&row.build?build!==row.build:null;
    const {bootChanged}=bootEvidence({meta:{bootDigest:row.bootDigest}},scan);
    const packages=(row.archives||[]).map(x=>{
      const state=profile.rows[x.package]??null;
      const latest=same&&!seen.has(x.package);
      if(same&&row.applied)seen.add(x.package);
      return {...x,state,latest};
    });
    const compatible=same&&firmwareChanged===false&&row.applied===true;
    const pending=packages.filter(x=>x.latest&&x.state==="Disabled"&&row.to==="Disabled"&&row.reviewAfter).map(x=>x.package);
    const restore=compatible?packages.filter(x=>x.latest&&["Disabled","Uninstalled"].includes(x.state)).map(x=>x.package):[];
    return {...row,packages,sameProfile:same,firmwareChanged,bootChanged,restore,
      resume:compatible?pending:[],due:!!(pending.length&&row.reviewAfter<=time&&row.applied)};
  });
}
async function recoveryView(){
  const scan=d,profile=user;
  if(!scan||!profile||stale||profile.cached||profile.issues.length)throw Error("Sync profile first");
  const history=await file("recoveryHistory",JSON.stringify([serial,profile.id]));
  const operations=recoveryRows(history,scan,profile,Date.now());
  const changes=await batches(profile.id);
  if(scan!==d||profile!==user||stale)throw Error("Profile changed");
  return {serial,user:profile.id,includesAppData:false,operations,batches:changes,
    due:operations.filter(x=>x.due).length};
}
async function updateRecoveryBadge(){
  recoverySummary=null;
  if(!d||!user||user.cached||user.issues.length||stale)return;
  try{
    const list=await file("recoveryHistory",JSON.stringify([serial,user.id]));
    if(!Array.isArray(list))return;
    const data=recoveryRows(list,d,user,Date.now());
    recoverySummary={scan:d,profile:user,due:data.filter(x=>x.due).length,count:data.length};
  }catch{ /* History is optional during sync. */ }
}
async function recoveryHome(){
  const dialog=$("dialog"),body=dialog.querySelector("section"),scan=d,profile=user;
  if(busy||dialog.open||dialog.onclose)return;
  if(!scan||!profile||stale||profile.cached||profile.issues.length)return action("tab1");
  const state=await task(recoveryView);
  if(!state||dialog.open||busy||scan!==d||profile!==user)return;
  const ids=[...selected].filter(id=>filtered.some(r=>r.p===id)&&profile.rows[id]==="Enabled");
  if(!ids.length&&!selected.size&&profile.rows[focus]==="Enabled"&&filtered.some(r=>r.p===focus))ids.push(focus);
  const buttons=[];
  const button=(label,fn)=>{
    buttons.push(fn);
    return '<button class="outline" type="button" data-recovery="'+(buttons.length-1)+'">'+esc(label)+'</button>';
  };
  const show=T("Вернуть","Restore"),remove=T("Продолжить удаление","Continue removal");
  const title=T("Центр восстановления","Recovery center");
  const identity={serial,user:profile.id};
  const rollback=(b)=>task(async()=>{
    const args={...identity,batch:b.batch};
    const plan=await extra("rollback",{...args,action:"preview"});
    if(!plan||stop)return;
    const ok=await confirmPlan([show,b.batch,...b.verified.map(x=>x.package+" → "+x.from)].join("\n"));
    if(ok&&!stop){
      const result=await extra("rollback",{...args,action:"apply",expectedDigest:plan.digest});
      report=JSON.stringify(result,null,2);tab=5;
    }
  });
  let trialDays=3;
  const trial=ids.length&&(!selected.size||ids.length===selected.size)?
    '<p>'+esc(ids.join(", "))+'</p><div class="row"><label>'+T("Напомнить через (дней)","Remind after (days)")+' <input id="trialDays" type="number" min="1" max="30" value="3" required></label>'+
      button(T("Пробное отключение","Trial disable"),()=>startWizard(ids,null,"Disabled",{trialDays}))+'</div>':
    '<p>'+T("Выберите включённые приложения для пробного отключения.","Select enabled apps for a trial disable.")+'</p>';
  const items=state.operations.map(row=>{
    const flags=[row.due&&T("Пора проверить","Review due"),!row.sameProfile&&T("Профиль не подтверждён","Profile unverified"),
      row.firmwareChanged&&T("Сборка изменилась","Build changed"),row.bootChanged&&T("После перезагрузки","After reboot"),
      !row.applied&&T("Не завершено","Incomplete")].filter(Boolean);
    return '<article><b>'+esc(new Date(row.time).toLocaleString())+' · '+esc(row.to??"—")+'</b> '+esc(flags.join(" · "))+
      '<p>'+row.packages.map(x=>esc(x.package+" → "+(x.state??"—"))).join("<br>")+'</p>'+
      (row.resume.length?'<p>'+T("Проверка","Review")+" · "+esc(new Date(row.reviewAfter).toLocaleString())+'</p>':"")+
      '<div class="row">'+(row.restore.length&&access()!=="read"?button(show,()=>startWizard(row.restore,{serial,profile:profile.id,snapshot:row.snapshot})):"")+
      (row.resume.length?button(remove,()=>startWizard(row.resume,null,"Uninstalled",{resume:row.snapshot})):"")+'</div></article>';
  });
  body.innerHTML='<h2>'+title+' · #'+profile.id+'</h2><p>'+T("Снимок и APK не содержат личных данных. При удалении можно потерять настройки и документы. Напоминание появится при синхронизации, автоматического удаления нет.","Snapshots and APKs exclude personal data. Removal can erase settings and documents. Reminders appear on sync. Nothing is removed automatically.")+'</p>'+
    '<div class="row">'+button(T("Все отключённые и удалённые","All disabled and removed apps"),()=>action("tab1"))+
    (access()==="read"?button(T("Разрешить отключение и возврат на устройстве","Allow disabling and restoring on this device"),()=>action("x:policy:safe")):"")+
    button(T("Проверить Android","Check Android"),()=>task(async()=>{report=JSON.stringify(await extra("system_health",identity),null,2);tab=5}))+'</div>'+
    trial+'<h3>'+T("Последние операции","Recent operations")+'</h3>'+items.join("")+
    state.batches.map(b=>'<article>'+esc(b.batch)+" · "+esc(b.verified.map(x=>x.package).join(", "))+" "+(access()!=="read"?button(show,()=>rollback(b)):"")+'</article>').join("")+
    (!items.length&&!state.batches.length?T("Пока нет операций","No operations yet"):"");
  body.setAttribute("aria-label",title);
  $("#actions").innerHTML=btn("no",T("Закрыть","Close"),"outline");
  let next;
  body.onclick=e=>{const b=e.target.closest("[data-recovery]");if(b){
      const input=$("#trialDays");
      if(input){
        if(!input.reportValidity())return;
        trialDays=input.valueAsNumber;
      }
      next=buttons[b.dataset.recovery];dialog.close()
    }};
  dialog.onclose=()=>{
    body.onclick=dialog.onclose=null;body.innerHTML="";
    if(next&&scan===d&&profile===user&&!stale&&!busy)Promise.resolve(next()).catch(e=>toast(String(e)));
  };
  dialog.showModal();
}
