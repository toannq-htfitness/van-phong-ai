"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { clientFor } = require("./calendar");
const { makePancakePull } = require("./pancake-feed");
const { classify, summarize, vnDate, inboxRecords } = require("./customer-insights");
const DAY = 86400000;
const cols = { id: "ID", status: "Trạng thái", created: "Ngày tạo", updated: "Cập nhật cuối", closed: "Ngày đóng", note: "[MKT] Ghi chú về lead", service: "Dịch vụ quan tâm", branch: "Cơ sở", page: "Page quảng cáo", goal: "Nhu cầu/ mục tiêu hội viên" };
function colLetter(i) {
  let out = "";
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) out = String.fromCharCode(65 + (i - 1) % 26) + out;
  return out;
}
// Cột danh mục thêm cho chân dung / phễu. Thiếu thì bỏ qua (CRM cũ vẫn chạy); KHÔNG đọc tên, SĐT, link, cột bệnh lý.
const optionalCols = { pipeline: "Pipeline", stage: "Giai đoạn", source: "Nguồn", lostId: "Lý do lost (ID)", lostNote: "Ghi chú lost", age: "Độ tuổi", gender: "Giới tính", interest: "Mức độ quan tâm", audience: "Đối tượng hội viên", budget: "Ngân sách dự kiến", exp: "Kinh nghiệm tập luyện" };
function lookup(headers) {
  const find = (title) => headers.map((v, i) => String(v || "").trim() === title ? i : -1).filter((j) => j >= 0);
  const out = Object.fromEntries(Object.entries(cols).map(([key, title]) => {
    const all = find(title);
    if (all.length !== 1) throw new Error("Cột CRM thiếu hoặc trùng: " + title);
    return [key, colLetter(all[0])];
  }));
  for (const [key, title] of Object.entries(optionalCols)) { const all = find(title); if (all.length === 1) out[key] = colLetter(all[0]); }
  return out;
}
const chunk = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i*n, (i+1)*n));
function blocks(rowNums) {
  const out = [];
  for (const n of rowNums) {
    const last = out.at(-1);
    if (last && last[1] === n-1 && n-last[0] < 400) last[1]=n; else out.push([n,n]);
  }
  return out;
}
async function loadCrm(client, cfg, prior, salt, now) {
  const id = cfg.spreadsheetId;
  if (!/^[\w-]{20,100}$/.test(id || "")) throw new Error("Chưa cấu hình ID CRM hợp lệ");
  const [[header]] = await client.values(id, ["Deals!A1:CZ1"]);
  const columns = lookup(header || []);
  const fields = Object.keys(columns);
  const rng = (k,a,b) => "Deals!" + columns[k] + a + ":" + columns[k] + b;
  const dateFields = ["created","updated","closed"];
  // Sheets không có filter server-side theo ngày: đọc đúng ba cột ngày, không đọc toàn bộ hồ sơ.
  const index = await client.values(id,dateFields.map(k=>rng(k,2,"")));
  const indexSize = Math.max(...index.map(x=>x.length));
  const full = !prior?.checked || now - prior.reconciled >= 7*DAY;
  const floor = now - 95*DAY;
  const since = full ? floor : Math.max(floor, prior.checked - 7*DAY);
  const pick = [];
  for(let i=0;i<indexSize;i++){
    if (index.some(col=>{const at=vnDate(col[i]?.[0]);return Number.isFinite(at)&&at>=since&&at<=now+DAY;})) pick.push(i+2);
  }
  // Dữ liệu sắp theo ngày thường tạo các cụm liên tiếp; trộn thứ tự thì chỉ lấy đúng các dòng cần.
  const records = new Map(full ? [] : Object.entries(prior.records || {}).filter(([,r]) => [r.created,r.updated,r.closed].some(d=>Number.isFinite(d)&&d>=floor)));
  const seen = new Map();
  const unmapped = new Set();
  // CRM xếp theo pipeline nên dòng trong kỳ rải rác thành nhiều cụm. Nhiều cụm → đọc nguyên các cột cần trong MỘT
  // yêu cầu rồi lọc trên máy (tránh 429 hạn mức Sheets); ít cụm → chỉ đọc đúng các cụm.
  const want = new Set(pick);
  const spans = blocks(pick).length > 8 ? (pick.length ? [[2, indexSize + 1]] : []) : blocks(pick);
  for(const batch of chunk(spans,5)){
    const areas = batch.flatMap(([a,b])=>fields.map(k=>rng(k,a,b)));
    const values=await client.values(id,areas);
    batch.forEach(([a,b],i)=>{
      for(let row=a;row<=b;row++){
        if(!want.has(row))continue;
        const d=Object.fromEntries(fields.map((k,j)=>[k,values[i*fields.length+j]?.[row-a]?.[0]]));
        if(!d.id)continue;
        const candidate=classify(d,cfg,salt);
        const key = candidate?.key || crypto.createHmac("sha256",salt).update("deal:"+d.id).digest("hex");
        const updated = vnDate(d.updated);
        const prev=seen.get(key);
        if(prev!==undefined&&prev>(Number.isFinite(updated)?updated:0))continue;
        seen.set(key,Number.isFinite(updated)?updated:0);
        if(candidate){records.set(key,candidate);unmapped.delete(key);}else {records.delete(key);unmapped.add(key);}
      }
    });
  }
  return { checked: now,reconciled:full?now:prior.reconciled,records:Object.fromEntries(records), selected:pick.length, unmapped:unmapped.size };
}
function atomic(file,data) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+".tmp-"+process.pid;
  fs.writeFileSync(tmp,JSON.stringify(data),{mode:0o600});
  try{fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
}
const readJSON=(f)=>JSON.parse(fs.readFileSync(f,"utf8").replace(/^\uFEFF/,""));
function createCustomerRefresh({cfg,meta,log=console.log,now=Date.now,google,pancakeOptions}) {
  const opt=cfg.customerInsights;
  if(!opt?.enabled || !opt.bundleFile || !opt.cacheFile)return null;
  if(path.resolve(opt.bundleFile)===path.resolve(opt.cacheFile))throw new Error("CRM: tách file tổng hợp và cache");
  const client=google || (opt.crm?.credentialsFile ? clientFor(()=>readJSON(opt.crm.credentialsFile),fetch,now,"https://www.googleapis.com/auth/spreadsheets.readonly") : null);
  const pancake=makePancakePull(opt.pancake,pancakeOptions);
  let busy=false;
  return async function refresh(){
    if(busy)return;
    busy=true;
    try{
      let state={};
      try{state=readJSON(opt.cacheFile);}catch(e){if(e.code!=="ENOENT")throw e;}
      const stamp=now(), salt=state.salt || crypto.randomBytes(32).toString("hex");
      const stable=crypto.createHash("sha256").update(JSON.stringify(["v2-chan-dung",opt.crm?.spreadsheetId,opt.crm?.branches,opt.crm?.pages,opt.crm?.services,opt.crm?.pipelines,opt.crm?.courseBrand])).digest("hex");
      if(optsChanged(state,stable)){delete state.crm;}
      state.salt=salt; state.crmConfig=stable;
      let errors=[];
      if(client && opt.crm?.spreadsheetId && (!state.crm?.checked || stamp-state.crm.checked>=20*3600000)){
        try{state.crm=await loadCrm(client,opt.crm,state.crm,salt,stamp);}catch(e){errors.push("CRM"); log("[insight CRM] "+e.message);}
      }
      const mapKey=crypto.createHash("sha256").update(JSON.stringify([opt.pancake?.mode||"export",opt.pancake?.pages||{}])).digest("hex");
      if(state.inboxConfig!==mapKey) {delete state.inbox; delete state.inboxAsOf; delete state.pancakePages;}
      state.inboxConfig=mapKey;
      if(pancake){
        try {
          state.pancakePages=await pancake(state.pancakePages,salt,stamp,(page,msg)=>{if(!errors.includes("Pancake"))errors.push("Pancake");log("[insight Pancake] Page "+page+": "+msg);});
        } catch(e){errors.push("Pancake");log("[insight Pancake] "+e.message);}
      }else if(opt.pancake?.mode!=="api"&&opt.pancake?.deltaFile){
        try{
          const st=fs.statSync(opt.pancake.deltaFile);
          if(st.size>8*1024*1024)throw new Error("Hãy xuất phần tăng thêm, không nạp toàn bộ lịch sử");
          const data=readJSON(opt.pancake.deltaFile);
          const asOf=vnDate(data.as_of);
          if(!Number.isFinite(asOf)||asOf>stamp+60000||!Array.isArray(data.conversations))throw new Error("Thiếu ngày chốt hoặc danh sách hội thoại export");
          if(!state.inboxAsOf||asOf>=state.inboxAsOf){
            const prior=new Map(Object.entries(state.inbox||{}));
            for(const row of inboxRecords(data.conversations,opt.pancake.pages,salt)){
              if(row.updated<=asOf+60000 && (!prior.has(row.key)||row.updated>=prior.get(row.key).updated))prior.set(row.key,row);
            }
            state.inbox=Object.fromEntries([...prior].filter(([,r])=>r.at>=stamp-95*DAY));
            state.inboxAsOf=asOf;
          }
        }catch(e){errors.push("Pancake"); log("[insight Pancake] "+(e.code==="ENOENT"?"Chưa có tệp export":e.message));}
      }
      const freshCrm=state.crm?.checked>=stamp-7*DAY;
      const freshInbox=state.inboxAsOf>=stamp-7*DAY;
      const out={};
      for(const brand of Object.keys(meta.brands||{})){
        const configured=Object.entries(opt.pancake?.pages||{}).filter(([,p])=>p?.brand===brand);
        const apiReady=pancake?configured.filter(([id])=>state.pancakePages?.[id]?.checkedThrough>=stamp-7*DAY):[];
        if(!freshCrm&&!freshInbox&&!configured.length)continue;
        const crmRows=freshCrm?Object.values(state.crm.records).filter(r=>r.brand===brand):[];
        const hasPages=Object.values(opt.pancake?.pages||{}).some(p=>p?.brand===brand);
        const inboxRows=pancake
          ? apiReady.length ? apiReady.flatMap(([id])=>Object.values(state.pancakePages[id].records).filter(r=>!r.skipped)) : null
          : freshInbox&&hasPages ? Object.values(state.inbox).filter(r=>r.brand===brand) : null;
        const pageCutoff = apiReady.length ? Math.min(...apiReady.map(([id])=>state.pancakePages[id].checkedThrough)):null;
        const apiCoverage = pancake?{
          pages_configured:configured.length,pages_fresh:apiReady.length,
          pages_catching_up:configured.filter(([id])=>state.pancakePages?.[id]?.pending).length,
          from:apiReady.length?new Date(Math.max(...apiReady.map(([id])=>state.pancakePages[id].coverageFrom))).toISOString():null,
        }:null;
        const agg=summarize(crmRows,inboxRows,brand,stamp,pageCutoff||((freshInbox&&hasPages)?state.inboxAsOf:stamp));
        if(!crmRows.length){agg.crm_ky_nay=null;agg.crm_ky_truoc_cung_so_ngay=null;}
        out[brand]={...agg,mode:"aggregated-only",crm_chot_den:freshCrm?new Date(state.crm.checked).toISOString():null,crm_n_dong_lan_doc:freshCrm?state.crm.selected:null,crm_n_khong_ro_brand_lan_doc:freshCrm?state.crm.unmapped:null,pancake_chot_den:pancake?(pageCutoff?new Date(pageCutoff).toISOString():null):(freshInbox&&hasPages?new Date(state.inboxAsOf).toISOString():null),pancake_coverage:apiCoverage};
      }
      atomic(opt.cacheFile,state);atomic(opt.bundleFile,out);
      log("[insight] Đã làm mới bảng số tổng hợp"+(errors.length?" (thiếu hoặc lỗi "+errors.join(", ")+")":""));
    }finally{busy=false;}
  };
}
function optsChanged(state,stable){return state.crmConfig && state.crmConfig!==stable;}
module.exports = { createCustomerRefresh, loadCrm, lookup };
