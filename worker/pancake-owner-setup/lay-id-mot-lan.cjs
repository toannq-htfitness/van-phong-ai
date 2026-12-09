'use strict';
const {pages}=require('./cau-hinh-pancake.cjs');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {once}=require('node:events');
const normalize=s=>typeof s==='string'?s.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase():'';
function matchApproved(body){
  if(!body || body.success===false) throw Error();
  const rows=Array.isArray(body.pages)?body.pages:body.pages?.activated;
  if(!Array.isArray(rows)) throw Error();
  const result=[];
  for(const [name,handle,brand] of pages){
    const hits=rows.filter(r=>{
      if(!r || typeof r.id!=='string'||!/^\d{5,25}$/.test(r.id)||r.id==='103622998691045')return false;
      const username=normalize(r.username).replace(/^@/,'');
      if(/\bhfi\b/i.test(normalize(r.name)) || /hfi/i.test(username))return false;
      return username?username===handle:normalize(r.name)===normalize(name);
    });
    if(hits.length===1 && rows.filter(r=>r?.id===hits[0].id).length===1)
      result.push({handle,name,brand,id:hits[0].id});
  }
  return result;
}
async function oneRequest(){
  const url=new URL('https://pages.fm/api/v1/pages');
  const token=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','Get-Clipboard -Raw'],{encoding:'utf8',timeout:5000,maxBuffer:16384,windowsHide:true,stdio:['ignore','pipe','ignore']}).trim();
  if(!/^[A-Za-z0-9._~+\/=-]{20,8192}$/.test(token)) throw Error();
  url.searchParams.set('access_token',token);
  url.searchParams.set('fields','activated{id,name,username}');
  const res=await fetch(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error();
  return matchApproved(await res.json());
}
async function main(){
  if(!process.stdin.isTTY)throw Error();
  const file=path.join(process.env.LOCALAPPDATA,'ToonsOffice','pancake-approved-page-ids.json');
  if(fs.existsSync(file)){console.log('Bang ID da ton tai: '+file);return;}
  console.log('Pancake > Account > Personal Settings > API Access Token. Sao chep token tren TOON. Chi nhan Enter tai day de lay ID mot lan.');
  // Raw keystrokes avoid echoing a credential if pasted into this prompt by mistake.
  process.stdin.setRawMode(true);
  process.stdin.resume();
  let key;
  try{[key]=await once(process.stdin,'data');}
  finally{process.stdin.setRawMode(false);process.stdin.pause();}
  if(key.length!==1 || key[0]!==13)return;
  const matches=await oneRequest();
  for(const [,handle] of pages){
    const found=matches.find(row=>row.handle===handle);
    console.log('@'+handle+'  '+(found?found.id:'Can doi chieu ID thu cong'));
  }
  if(matches.length){
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,JSON.stringify(matches,null,2),{flag:'wx',mode:0o600});
    console.log('Da luu '+matches.length+'/13 Page: '+file);
  }
}
module.exports={matchApproved};
if(require.main===module)main().catch(()=>{console.log('Khong hoan tat. Khong tu thu lai.');process.exitCode=1;});
