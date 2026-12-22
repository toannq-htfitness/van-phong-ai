"use strict";
// API chính thức Pancake; chỉ hai GET. Không gửi tin, đánh dấu đã đọc, dùng cookie hay mở file đính kèm.
const fs = require("node:fs");
const { setTimeout: sleep } = require("node:timers/promises");
const { inboxRecords } = require("./customer-insights");
const DAY = 86400000;
const BASE = "https://pages.fm/api/public_api/";
const REFRESH_GAP = 45 * 60000;
const idOf = (id) => typeof id === "string" && /^[\w-]{1,150}$/.test(id) ? id : "";
function utc(x) {
  if (typeof x !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?$/i.test(x)) return NaN;
  return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(x) ? x : x + "Z");
}
const authError = (s) => s === 401 || s === 403;
const httpError = (s) => new Error(authError(s) ? "Token chưa có quyền đọc Page (HTTP " + s + ")" : "API Pancake HTTP " + s);
function createPancakeClient({ fetcher = fetch, wait = sleep } = {}) {
  async function get(version, page, token, subpath, params) {
    const url = new URL(version + "/pages/" + page + subpath, BASE);
    url.search = new URLSearchParams({ ...params, page_access_token: token });
    for (let tries=0;tries<3;tries++) {
      // Chừa khoảng cách cho các tích hợp khác trên cùng Page (Pancake: tối đa 5 request/s/Page).
      await wait(300);
      let r;
      try { r = await fetcher(url, { method:"GET", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(30000) }); }
      catch { // mạng chập chờn/quá giờ: thử lại trước khi báo lỗi; không in URL, token hoặc response body
        if (tries < 2) { await wait(2000 * 2 ** tries); continue; }
        throw new Error("Không kết nối được API Pancake (đã thử 3 lần)");
      }
      if ((r.status === 429 || r.status >= 500) && tries < 2) {
        const retry = Number(r.headers?.get("retry-after"));
        if (Number.isFinite(retry) && retry > 8) throw httpError(r.status); // để vòng worker sau thử lại
        await wait(Math.max(1000 * 2 ** tries, Number.isFinite(retry) ? retry * 1000 : 0)); continue;
      }
      if (!r.ok) throw httpError(r.status);
      let d;
      try { d = await r.json(); } catch { throw new Error("Pancake trả phản hồi không hợp lệ"); }
      if (d?.success === false) throw new Error("Pancake từ chối yêu cầu; kiểm tra token/quyền của Page");
      return d;
    }
    throw new Error("Pancake chưa trả dữ liệu");
  }
  return {
    async list(page,token,window,cursor) {
      const d=await get("v2",page,token,"/conversations",{since:Math.floor(window.from/1000),until:Math.floor(window.to/1000),type:"INBOX",order_by:"updated_at",fields:"id,page_id,type,inserted_at,updated_at,message_count",...(cursor?{last_conversation_id:cursor}:{})});
      if (!Array.isArray(d?.conversations) || d.conversations.length>60) throw new Error("Pancake trả thiếu danh sách hội thoại");
      return d.conversations;
    },
    async messages(page,token,id,offset) {
      const d=await get("v1",page,token,"/conversations/"+id+"/messages",offset===undefined?{}:{current_count:offset});
      if (!Array.isArray(d?.messages) || (d.conversation_id && d.conversation_id!==id)) throw new Error("Pancake trả hội thoại không khớp");
      // Không yêu cầu hồ sơ khách riêng. API messages có trả kèm hồ sơ; bỏ phần đó ngay.
      return { owner:idOf(d.conv_from?.id), rows:d.messages.map(m=>({id:idOf(m.id), at:utc(m.inserted_at), page:m.page_id, from:idOf(m.from?.id), human:!!(m.from?.uid||m.from?.admin_id)&&m.from?.is_automated!==true&&m.from?.ai_generated!==true, automated:m.from?.is_automated===true||m.from?.ai_generated===true, removed:m.is_removed===true, words:String(m.original_message||m.message||"").slice(0,500) })) };
    }
  };
}
function gather(page, cv, batches, mapping, salt) {
  const stamp=utc(cv.updated_at), orig=utc(cv.inserted_at), id=idOf(cv.id);
  if (!Number.isFinite(stamp)||!Number.isFinite(orig)||stamp<orig||!id)return null;
  const all=new Map(), owner= batches.map(b=>b.owner).find(x=>x&&x!==page)||id;
  for(const b of batches)for(const m of b.rows)if(m.id&&Number.isFinite(m.at)&&(!m.page||m.page===page)&&!m.removed) all.set(m.id,m);
  const rows=[...all.values()].sort((a,b)=>a.at-b.at);
  const customer=rows.filter(m=>m.from===owner&&m.from!==page&&!m.automated&&!m.human);
  if(!customer.length)return null;
  // Nếu chỉ có một đoạn lịch sử, gắn ngày tạo hội thoại theo API; không đo SLA từ mẩu cắt.
  const full=Number.isInteger(cv.message_count)&&cv.message_count>0&&all.size===cv.message_count;
  const earliest=customer[0].at;
  const reply=full&&rows.find(m=>m.at>=earliest&&m.human&&m.from!==owner);
  return inboxRecords([{page_id:page,conversation_id:id,first_customer_at:new Date(full?earliest:orig).toISOString(),updated_at:new Date(stamp).toISOString(),first_human_reply_at:reply?new Date(reply.at).toISOString():null,customer_text:customer.slice(-12).map(m=>m.words).join(" ").slice(0,2500)}],{[page]:mapping},salt)[0]||null;
}
function makePancakePull(opt, {client=createPancakeClient(),readTokens=(file)=>JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""))}={}) {
  if(opt?.mode!=="api" || !opt.tokenFile) return null;
  const horizon=Math.min(95,Math.max(32,Math.round(Number(opt.lookbackDays)||62)))*DAY;
  const cap=Math.min(300,Math.max(10,Math.round(Number(opt.requestsPerPagePerRun)||120)));
  return async function pull(prior={}, salt, now, onError=()=>{}) {
    let tokens;
    try { tokens=readTokens(opt.tokenFile); } catch { throw new Error("Chưa đọc được tệp token Pancake trên máy worker"); }
    const pages=Object.entries(opt.pages||{}).filter(([id,p])=>idOf(id)&&p?.brand&&p?.key);
    const output={};
    for(const [page,mapping] of pages) {
      let current=prior[page]||{};
      const token=Object.hasOwn(tokens||{},page) && tokens[page];
      if(typeof token!=="string"||!token.trim()) {onError(page,"Chưa có Page Access Token"); output[page]=current; continue;}
      if(!current.pending&&now-(current.checkedThrough||0)<REFRESH_GAP){output[page]=current;continue;}
      const pending=current.pending||{from:Math.max(now-horizon,(current.checkedThrough||0)-2*DAY),to:now,cursor:null,batch:null,index:0,staged:{},cursors:[]};
      let remaining=cap;
      let pageDone=false;
      const all=current.records||{};
      try {
        while(remaining>0){
          if(!pending.batch){
            remaining--;
            const found=await client.list(page,token,pending,pending.cursor);
            pending.batch=found.map(c=>({id:idOf(c.id),page_id:c.page_id,type:c.type,inserted_at:c.inserted_at,updated_at:c.updated_at,message_count:c.message_count}));
            pending.index=0;
          }
          while(pending.index<pending.batch.length && remaining>=2){
            const c=pending.batch[pending.index], at=utc(c.updated_at);
            const id=c.id;
            if(!id || (c.page_id&&c.page_id!==page) || !c.type || !Number.isFinite(at)) throw new Error("Schema hội thoại của Page chưa xác thực; không chốt mốc");
            if(c.type==="INBOX"&&at>=pending.from&&at<=pending.to){
              // Chỉ đọc tin khi phiên bản hội thoại đổi. TTL đọc chồng không làm lặp nội dung.
              const marker=inboxRecords([{page_id:page,conversation_id:id,first_customer_at:new Date(at).toISOString(),updated_at:new Date(at).toISOString()}],{[page]:mapping},salt)[0];
              if(!marker)throw new Error("Page/brand chưa ánh xạ hợp lệ");
              const old=pending.staged[marker.key]||all[marker.key];
              if(!old||old.updated<at){
                remaining--;
                const first=await client.messages(page,token,id);
                let batches=[first];
                // Một trang cũ nhất bổ sung khi thread dài. Không quét toàn bộ transcript.
                if(Number.isInteger(c.message_count)&&c.message_count>first.rows.length&&first.rows.length>0){
                  const pos=Math.min(30,c.message_count-first.rows.length);
                  remaining--;
                  batches.push(await client.messages(page,token,id,pos));
                }
                const row=gather(page,c,batches,mapping,salt);
                pending.staged[marker.key]=row||{key:marker.key,updated:at,skipped:true};
              }
            }
            pending.index++;
          }
          if(pending.index<pending.batch.length)break;
          if(pending.batch.length<60){pageDone=true;break;}
          const last=pending.batch.at(-1)?.id;
          if(!last||pending.cursors.includes(last))throw new Error("Cursor Pancake bị lặp; không chốt mốc");
          pending.cursors=[...pending.cursors,last].slice(-1024);pending.cursor=last;pending.batch=null;
        }
      }catch(err){onError(page,err.message);}
      if(pageDone){
        const records=Object.fromEntries(Object.entries({...all,...pending.staged}).filter(([,r])=>r.updated>=now-horizon));
        output[page]={records,checkedThrough:pending.to,coverageFrom:current.coverageFrom||pending.from};
      }else{
        // Chỉ lưu ID hội thoại đang phân trang trên máy worker; cache bản ghi/chủ đề là mã băm và số liệu.
        output[page]={...current,pending};
      }
    }
    return output;
  };
}
module.exports={utc,createPancakeClient,gather,makePancakePull};
