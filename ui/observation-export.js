"use strict";
// Build a printable summary entirely offline. JSON retains exact sample values.
function observationLines(data){
  const t=(...words)=>regTranslate(data.language,...words);
  const rows=[];
  const add=(...parts)=>rows.push(parts.join("  ·  "));
  const volume=x=>x?"↓ "+x.rxBytes+" B   ↑ "+x.txBytes+" B":"—";
  function session(r){
    add("",r.package,"UID "+r.uid,"v"+(r.versionCode??"—"));
    add(r.startedAt?new Date(r.startedAt).toISOString():"",r.scenario??"",r.seconds+" s");
    add("AppOps "+r.appOpsSamples+"/"+(r.timeline?.length??r.samples),volume(r.traffic));
    for(const e of r.events)add(e.sampleMs+" ms",e.op,e.label||e.kind);
    if(r.connections){
      const c=r.connections;
      add("TCP / UDP",c.tablesRead+"/"+c.tablesExpected,c.truncated?"…":"");
      for(const peer of c.peers)add(peer.protocol,peer.remote,peer.firstSampleMs+"–"+peer.lastSampleMs+" ms");
    }
    if(r.limits)add(r.limits);
    if(r.timeline){
      add(t("Интервалы, мс","Intervals, ms","间隔（毫秒）"),"AppOps","↓ / ↑");
      for(const x of r.timeline.slice(1))add(x.sampleMs,x.appOpsAvailable?"OK":"—",volume(x.traffic));
    }
    if(r.scan){
      add("APK / DEX",r.scan.dexCount+" DEX");
      for(const item of r.scan.signals)add(item.label);
      for(const part of r.scan.parts)add(part.split||"base.apk","SHA-256 "+part.sha256);
      add("CheKakPrivacyRegistry "+r.scan.comparison.registryVersion);
      for(const h of r.scan.comparison.history)add(h.date||"",h.author,h.text,h.url);
      add(r.scan.limits);
    }
    if(r.scanError)add(t("APK недоступен","APK unavailable","APK 不可用"));
    for(const extra of r.additional||[])session(extra);
  }
  if(data.before){
    const c=data.comparison;
    add(t("Сравнение сеансов","Session comparison","会话比较"));
    for(let i=0;i<2;i++)add(i?"B":"A",volume(c.bytesPerSecond[i])+" / s", (i?c.onlyAfter:c.onlyBefore).join(", "));
    if(c.incomplete)add(t("Есть пропуски в данных","Incomplete measurements","数据不完整"));
    session(data.before);session(data.after);
  }else if(data.sessions) data.sessions.forEach(session);
  else session(data);
  return rows;
}

// WebView supplies local fonts, including CJK. Each A4 page is an embedded
// JPEG, so the PDF requires no network resources or external font pack.
function observationPdf(lines){
  const canvas=document.createElement("canvas");
  canvas.width=1190;canvas.height=1684;
  const ctx=canvas.getContext("2d",{alpha:false});
  const objects=[null,null],pages=[];
  let y=0;
  function begin(){
    ctx.fillStyle="#fff";ctx.fillRect(0,0,1190,1684);
    ctx.fillStyle="#164389";ctx.font="bold 34px sans-serif";
    ctx.fillText("CheKakDroidTrim   /   AppOps",65,82);
    ctx.font="20px sans-serif";ctx.fillText(String(pages.length+1),1080,82);
    ctx.fillRect(65,105,1060,3);ctx.font="21px sans-serif";ctx.fillStyle="#132238";y=150;
  }
  function finish(){
    const jpg=atob(canvas.toDataURL("image/jpeg",.84).split(",")[1]);
    const n=objects.length+1,paint="q 595 0 0 842 0 0 cm /P Do Q";
    pages.push(n+" 0 R");
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /P "+(n+1)+" 0 R >> >> /Contents "+(n+2)+" 0 R >>",
      "<< /Type /XObject /Subtype /Image /Width 1190 /Height 1684 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+jpg.length+" >>\nstream\n"+jpg+"\nendstream",
      "<< /Length "+paint.length+" >>\nstream\n"+paint+"\nendstream");
  }
  begin();
  for(const line of lines){
    const chars=Array.from(line.replace(/\s+/gu," "));
    for(let i=0;i<chars.length;){
      let n=Math.min(100,chars.length-i);
      while(n>1&&ctx.measureText(chars.slice(i,i+n).join("")).width>1050)n--;
      if(y>1610){finish();begin()}
      ctx.fillText(chars.slice(i,i+n).join(""),65,y);
      i+=n;y+=31;
    }
    y+=5;
  }
  finish();
  objects[0]="<< /Type /Catalog /Pages 2 0 R >>";
  objects[1]="<< /Type /Pages /Count "+pages.length+" /Kids ["+pages.join(" ")+"] >>";
  let pdf="%PDF-1.4\n",index="xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n";
  objects.forEach((value,i)=>{
    index+=String(pdf.length).padStart(10,"0")+" 00000 n \n";
    pdf+=(i+1)+" 0 obj\n"+value+"\nendobj\n";
  });
  return btoa(pdf+index+"trailer\n<< /Size "+(objects.length+1)+" /Root 1 0 R >>\nstartxref\n"+pdf.length+"\n%%EOF\n");
}
function observationExport(data,format){
  if(format==="json")return {format,encoding:"utf8",content:JSON.stringify(data,null,2)};
  const lines=observationLines(data);
  if(format==="pdf")return {format,encoding:"base64",content:observationPdf(lines)};
  if(format!=="html")throw Error("Invalid observation format");
  const content='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;"><title>CheKakDroidTrim</title><h1>CheKakDroidTrim · AppOps</h1>'+
    lines.map(line=>"<p>"+esc(line)+"</p>").join("");
  return {format,encoding:"utf8",content};
}
function exportButtons(){
  return '<div class="row"><strong>'+regText("Сохранить отчёт","Save report","保存报告")+'</strong>'+
    ["json","html","pdf"].map(f=>'<button class="outline" data-observation-export="'+f+'">'+f.toUpperCase()+'</button>').join("")+'</div>';
}
async function saveObservation(data,button){
  const format=button.dataset.observationExport;
  button.disabled=true;
  try{
    await file("observation_"+format,observationExport(data,format).content);
    toast(regText("Отчёт сохранён","Report saved","报告已保存"));
  }catch(e){if(String(e)!=="cancelled")toast(String(e))}
  finally{button.disabled=false}
}
