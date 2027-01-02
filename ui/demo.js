"use strict";
// Replay only synthetic states. No file, device, bridge or preference operations.
function demoLesson({steps=[]}={}){
  if(!Array.isArray(steps)||steps.length>32)throw Error("Invalid demo steps");
  const help={
    apps:T("Выберите учебное приложение. Системная роль защищена от изменений.","Choose a sample app. The system role is protected against changes."),
    risk:T("Проверьте назначение приложения и зависимости. Если вы пользуетесь функцией, оставьте приложение включённым.","Check what the app does and what depends on it. Keep it enabled if you use the feature."),
    backup:T("Копия APK не содержит личных данных. При удалении можно потерять настройки и документы.","APK backups exclude personal data. Removal may erase settings and documents."),
    disabled:T("Приложение отключено. Проверьте работу телефона перед удалением или верните приложение.","The app is disabled. Check your phone before removal or restore the app."),
    confirm:T("Подтвердите удаление только для учебного профиля. Это отдельное решение.","Confirm removal for the sample profile only. This is a separate decision."),
    removed:T("Пакет удалён для учебного профиля. Возврат приложения не восстанавливает его личные данные.","Removed for the sample profile. Restoring an app does not restore its personal data."),
    restored:T("Приложение снова включено. Проверьте его работу.","The app is enabled again. Check that it works."),
    privacy:T("Разрешение видеть приложения не доказывает чтение списка или его отправку. Сопоставьте источник, версию и наблюдения.","Permission to see apps does not prove a list was read or sent. Compare sources, versions and observations."),
    protected:T("Оставьте системный интерфейс включённым. От него зависят навигация и уведомления.","Keep the system interface enabled. Navigation and notifications depend on it.")
  };
  const labels={
    game:T("Мини-игра","Mini-game"),system:T("Системный интерфейс","System interface"),privacy:regTitle(),
    backup:T("Проверить копию","Verify backup"),disable:T("Отключить","Disable"),remove:T("Удалить","Remove"),
    confirm:T("Подтвердить","Confirm"),cancel:T("Отмена","Cancel"),restore:T("Вернуть","Restore"),reset:T("Сначала","Start over")
  };
  const moves={
    apps:{game:"risk",system:"protected",privacy:"privacy"},risk:{backup:"backup"},backup:{disable:"disabled"},
    disabled:{restore:"restored",remove:"confirm"},confirm:{cancel:"disabled",confirm:"removed"},
    removed:{restore:"restored"},restored:{},protected:{},privacy:{}
  };
  let stage="apps";
  for(const key of steps){
    if(key==="reset"){stage="apps";continue}
    if(typeof key!=="string"||!Object.hasOwn(moves[stage],key))throw Error("Invalid demo step");
    stage=moves[stage][key];
  }
  const state=["disabled","confirm"].includes(stage)?"Disabled":stage==="removed"?"Uninstalled":"Enabled";
  const actions=Object.keys(moves[stage]);
  if(stage!=="apps")actions.push("reset");
  return {mode:"demo",synthetic:true,deviceChanges:false,stage,state,steps:[...steps],help:help[stage],
    packages:[{package:"example.demo.game",state},{package:"example.demo.system",state:"Enabled",protected:true}],
    actions:actions.map(id=>({id,label:labels[id]}))};
}
function openDemo(){
  const dialog=$("dialog"),body=dialog.querySelector("section");
  if(busy||dialog.open||dialog.onclose)return;
  const previous=document.activeElement, title=T("Демонстрация","Demo");
  const steps=[];
  function draw(){
    const scene=demoLesson({steps});
    body.innerHTML='<h2 tabindex="-1">'+esc(title)+'</h2><p>'+esc(T("Учебный профиль. Изменения не затрагивают телефон.","Sample profile. Changes do not affect your phone."))+'</p>'+
      '<p role="status">'+esc(scene.help)+'</p><p><code>example.demo.game</code> · '+esc(stateName(scene.state))+'</p>'+
      '<div class="row">'+scene.actions.map(a=>'<button type="button" class="'+(a.id==="confirm"?"danger":"outline")+'" data-demo="'+a.id+'">'+esc(a.label)+'</button>').join("")+'</div>';
    const heading=body.querySelector("h2");
    heading.setAttribute("aria-describedby","demoHelp");
    body.querySelector('[role="status"]').id="demoHelp";
    heading.focus();
  }
  body.setAttribute("aria-label",title);
  $("#actions").innerHTML=btn("no",T("Закрыть","Close"),"outline");
  body.onclick=e=>{
    const button=e.target.closest("[data-demo]");
    if(!button)return;
    const id=button.dataset.demo;
    if(id==="reset"||steps.length>=31)steps.length=0;
    else steps.push(id);
    draw();
  };
  dialog.onclose=()=>{
    body.onclick=dialog.onclose=null;body.innerHTML="";
    previous?.focus();
  };
  dialog.showModal();
  draw();
}
