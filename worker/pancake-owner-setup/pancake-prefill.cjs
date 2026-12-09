"use strict";
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { execFileSync } = require("node:child_process");
const { createInterface } = require("node:readline/promises");
const pages = [
  ["HT Fitness Active", "htfitness.mbs", "HFA", "HFA-TONG"],
  ["The Legend Gym", "thelegendgym1", "TLG", "TLG-TONG"],
  ["HT Private Fitness Bình Tây", "hpfbinhtay", "HFP", "HFP-BINH-TAY"],
  ["HT Private Fitness TP.HCM", "hpf.tphcm", "HFP", "HFP-HCM"],
  ["HT Private Fitness Lê Văn Lương", "hpflevanluong", "HFP", "HFP-LVL"],
  ["HT Private Fitness Ngoại Giao Đoàn", "hpfngd", "HFP", "HFP-NGD"],
  ["HT Active Fitness Phú Nhuận", "haf261nguyentrongtuyen", "HFA", "HFA-NTT"],
  ["HT Fitness Vietnam", "htfitnessvietnam", "HT-CHUNG", "HT-VIETNAM"],
  ["HT Fitness Private", "htfitness.hlv", "HFP", "HFP-TONG"],
  ["The Next Gen Gym", "thenextgengym", "TLG", "TNGG"],
  ["HT Private Fitness Times City", "hpftimescity", "HFP", "HFP-TIMES"],
  ["HT Private Fitness Phố Huế", "hpfphohue", "HFP", "HFP-PHO-HUE"],
  ["HT Active Fitness 23 Lê Văn Lương", "htexclusivefitness", "HFA", "HFA-LVL"],
];
const read=(f)=>JSON.parse(fs.readFileSync(f,"utf8").replace(/^\uFEFF/,""));
const exists=fs.existsSync;
function save(f,data){
  const tmp=f+".tmp-"+process.pid;
  fs.writeFileSync(tmp,JSON.stringify(data,null,2)+"\n",{mode:0o600});
  try {fs.renameSync(tmp,f);}finally{fs.rmSync(tmp,{force:true});}
}
function pageID(raw){
  const s=raw.trim();
  if(/^\d{5,25}$/.test(s))return s;
  try{
    const u=new URL(s);
    if(!["pages.fm","pancake.vn","www.facebook.com","facebook.com"].includes(u.hostname))return null;
    for(const i of [u.searchParams.get("page_id"),u.searchParams.get("id"),...u.pathname.split("/")]){
      if(/^\d{5,25}$/.test(i||""))return i;
    }
  }catch{}
  return null;
}
function approvedIDs(rows){
  const result=new Map();
  if(!Array.isArray(rows))return result;
  const norm=s=>typeof s==='string'?s.normalize('NFC').trim().toLowerCase():'';
  for(const [name,handle,brand,key] of pages){
    const matching=rows.filter(r=>norm(r?.handle).replace(/^@/,'')===handle);
    if(matching.length!==1)continue;
    const row=matching[0];
    if(norm(row.name)!==norm(name)||row.brand!==brand||(row.key!==undefined && row.key!==key))continue;
    if(typeof row.id!=='string'||!/^\d{5,25}$/.test(row.id)||row.id==='103622998691045')continue;
    if(rows.filter(r=>String(r?.id).trim()===row.id).length!==1)continue;
    result.set(handle,row.id);
  }
  return result;
}
function clip(){
  return execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command","Get-Clipboard -Raw"],{encoding:"utf8",stdio:["ignore","pipe","ignore"],timeout:5000,windowsHide:true}).trim();
}
async function check(id,token){
  const url=new URL("https://pages.fm/api/public_api/v2/pages/"+id+"/conversations");
  url.search=new URLSearchParams({page_access_token:token,type:"INBOX",since:String(Math.floor(Date.now()/1000)-60),fields:"id,page_id,type"});
  try {
    const res=await fetch(url,{method:"GET",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(12000)});
    if(!res.ok)return "Pancake trả HTTP "+res.status;
    const d=await res.json();
    if(d?.success===false||!Array.isArray(d?.conversations)||d.conversations.some(r=>r.page_id&&String(r.page_id)!==id))return "Pancake chưa xác nhận quyền đọc đúng Page";
    return "";
  }catch{return "Không kết nối được Pancake; không lưu token";}
}
function origin(root){
  try{return execFileSync("git",["-C",root,"remote","get-url","origin"],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();}
  catch{return "";}
}
async function main(){
  const rl=createInterface({input:process.stdin,output:process.stdout});
  try{
    console.log("TOON'S OFFICE | 13 PAGE PANCAKE, KHÔNG GỒM 2 PAGE HFI");
    console.log("Chỉ đọc. Không gửi tin, không đánh dấu đã đọc, không tạo/xóa token.");
    const def=path.join(os.homedir(),"Videos","VIDEO CLAUDE","van-phong-ai");
    const root=path.resolve((await rl.question("Thư mục repo [Enter = "+def+"]: ")).trim().replace(/^"|"$/g,"")||def);
    const config=path.join(root,"worker","config.json");
    if(!exists(config)||!/(?:github\.com[/:])toannq-htfitness\/van-phong-ai(?:\.git)?$/i.test(origin(root))){
      console.log("Không xác minh được thư mục repo, chưa thay đổi gì.");return;
    }
    const workerAPI=path.join(root,"worker","lib","pancake-feed.js");
    if(!exists(workerAPI)){
      if((await rl.question("Worker chưa có API mới. Kéo main từ GitHub bằng fast-forward? [y/N]: ")).trim().toLowerCase()!=="y")return;
      try{execFileSync("git",["-C",root,"pull","--ff-only","origin","main"],{stdio:"inherit",timeout:60000});}
      catch{console.log("Git chưa cập nhật được. Chưa lưu cấu hình hay token.");return;}
      if(!exists(workerAPI)){console.log("Chưa thấy API mới trong checkout, dừng.");return;}
    }
    const privateDir=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),"AppData","Local"),"ToonsOffice");
    const f=path.join(privateDir,"pancake-tokens.json");
    const cfg=read(config), opt=cfg.customerInsights||{}, p=opt.pancake||{};
    if(p.mode==="api"&&p.tokenFile&&path.resolve(p.tokenFile)!==path.resolve(f)){
      console.log("Worker đã dùng một tệp token khác. Dừng để không thay cấu hình đang chạy.");return;
    }
    const current=exists(f)?read(f):{}, saved={...current};
    const mapping=Object.fromEntries(Object.entries(p.pages||{}).filter(([,v])=>v?.brand!=="HFI"));
    let ids=new Map();
    try {ids=approvedIDs(read(path.join(privateDir,"pancake-approved-page-ids.json")));}catch{}
    let added=0;
    pageLoop: for(const [name,handle,brand,key] of pages){
      if(Object.entries(mapping).some(([id,v])=>v.key===key&&typeof current[id]==="string")){console.log("Đã cấu hình: "+name);continue;}
      for(;;){
        console.log("\n"+name+" (@"+handle+")");
        const listed=ids.get(handle);
        if(listed)console.log("Page ID tu danh sach: "+listed);
        else console.log("Thieu ID khop duy nhat. Nhap Page ID/URL hoac Enter de bo qua.");
        const response=listed || await rl.question("Dán Page ID hoặc URL có Page ID kiểu số. Bỏ qua: Enter. Hoàn tất sớm: q. ");
        if(response.trim().toLowerCase()==="q"){break pageLoop;}
        if(!response.trim()){break;}
        const id=pageID(response);
        if(!id||id==="103622998691045"){console.log("Chưa thấy ID số hợp lệ, hoặc đây là Page HFI.");continue;}
        if([...ids].some(([h,v])=>h!==handle && v===id) || (mapping[id]&&mapping[id].key!==key)){ids.delete(handle);console.log("ID đang thuộc Page khác trong cấu hình.");continue;}
        const proceed=await rl.question("Trong đúng Page này bấm Sao chép token, quay lại đây rồi nhấn Enter. Gõ s để bỏ qua. ");
        if(proceed.trim().toLowerCase()==="q")break pageLoop;
        if(proceed.trim().toLowerCase()==="s")break;
        let token;
        try{token=clip();}catch{console.log("Không đọc được clipboard Windows.");continue;}
        if(!/^[A-Za-z0-9._~+/-]{20,4096}={0,2}$/.test(token)){console.log("Clipboard không phải token đầy đủ. Không lưu.");continue;}
        const err=await check(id,token);
        if(err){console.log(err+". Kiểm tra lại cùng Page, không tạo lại token.");continue;}
        saved[id]=token;
        mapping[id]={brand,key};
        added++;
        console.log("Đã xác minh quyền đọc cho "+name+".");
        break;
      }
      // Mỗi Page có thể bỏ qua; lưu những Page đã xác minh khi đi hết danh sách.
    }
    if(!added){console.log("Không có Page mới đã xác minh. Không đổi cấu hình.");return;}
    if((await rl.question("Lưu "+added+" Page đã xác minh vào worker? [y/N]: ")).trim().toLowerCase()!=="y"){console.log("Chưa lưu gì.");return;}
    fs.mkdirSync(privateDir,{recursive:true});
    cfg.customerInsights={...opt,enabled:true,cacheFile:opt.cacheFile||path.join(privateDir,"customer-cache.json"),bundleFile:opt.bundleFile||path.join(privateDir,"customer-bundle.json"),pancake:{...p,mode:"api",tokenFile:f,pages:mapping}};
    fs.writeFileSync(path.join(privateDir,"worker-config-before-pancake.json"),JSON.stringify(read(config),null,2),{mode:0o600,flag:"w"});
    save(f,saved); save(config,cfg);
    console.log("Đã lưu "+added+" Page. Token không gửi lên chat hay GitHub. Hãy khởi động lại worker khi không có việc đang chạy.");
  } finally {rl.close();}
}
if(require.main===module)main().catch(()=>{console.log("Thiết lập không hoàn tất. Không in token hay dữ liệu khách; kiểm tra quyền ghi file và JSON.");process.exitCode=1;});
module.exports={pageID,pages,approvedIDs};
