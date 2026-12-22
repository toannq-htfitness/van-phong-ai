"use strict";
const {test}=require("node:test");
const a=require("node:assert/strict");
const {utc,createPancakeClient,gather,makePancakePull}=require("../lib/pancake-feed");
const now=Date.parse("2026-12-07T09:00:00Z"), stamp="2026-12-07T08:00:00", orig="2026-12-07T07:00:00";
const mapping={brand:"HFA",key:"NTT"}, options={mode:"api", tokenFile:"unused", pages:{Page1:mapping}, requestsPerPagePerRun:10};
const cv={id:"Client1",page_id:"Page1",type:"INBOX",inserted_at:orig,updated_at:stamp,message_count:3};
const normal={owner:"Client1",rows:[
  {id:"m1",page:"Page1",at:utc(orig),from:"Client1",words:"hỏi gói ngắn, số 0987123456",human:false},
  {id:"m2",page:"Page1",at:utc(orig)+60000,from:"Page1",words:"giá rẻ",automated:true,human:false},
  {id:"m3",page:"Page1",at:utc(orig)+4*60000,from:"Page1",words:"tăng cân",human:true},
]};
test("Pancake API dùng UTC, đúng endpoint, chỉ GET; redact token khi lỗi",async()=>{
  a.equal(utc(stamp),Date.parse(stamp+"Z"));
  const seen=[];
  const api=createPancakeClient({wait:async()=>{},fetcher:async(url,opts)=>{seen.push([url,opts]);return {status:200,ok:true,json:async()=>({conversations:[],messages:[]})};}});
  await api.list("Page1","secret",{from:now-1000,to:now},"C1");
  await api.messages("Page1","secret","Client1",10);
  a.deepEqual(seen.map(([u,o])=>[u.hostname,u.pathname,o.method,o.redirect]),[["pages.fm","/api/public_api/v2/pages/Page1/conversations","GET","error"],["pages.fm","/api/public_api/v1/pages/Page1/conversations/Client1/messages","GET","error"]]);
  a.equal(seen[0][0].searchParams.get("last_conversation_id"),"C1");
  a.equal(seen[0][0].searchParams.get("fields"),"id,page_id,type,inserted_at,updated_at,message_count");
  a.equal(seen[1][0].searchParams.get("current_count"),"10");
  const fail=createPancakeClient({wait:async()=>{},fetcher:async()=>{throw new Error("something secret");}});
  await a.rejects(fail.messages("Page1","secret","C1"),e=>!e.message.includes("secret"));
});
test("lỗi mạng/quá giờ lần đầu được thử lại, không bỏ cả Page",async()=>{
  let n=0;
  const api=createPancakeClient({wait:async()=>{},fetcher:async()=>{if(++n<3)throw new Error("timeout");return {status:200,ok:true,json:async()=>({conversations:[]})};}});
  a.deepEqual(await api.list("P",  "t",{from:0,to:1}),[]); a.equal(n,3);
});
test("chỉ từ khóa khách; bot không tính phản hồi và không tính SLA nếu lịch sử bị cắt",()=>{
  const first=gather("Page1",cv,[normal],mapping,"salt");
  a.equal(first.at,utc(orig));a.equal(first.minutes,4);
  a.deepEqual(first.themes,["goi_ngan_tap_thu"]);
  a.doesNotMatch(JSON.stringify(first),/Client1|0987123456|giá rẻ/);
  a.equal(gather("Page1",{...cv,message_count:100},[normal],mapping,"salt").minutes,undefined);
});
test("tiếp tục từ checkpoint khi chạm ngân sách, không đọc lại tin cũ khi đọc chồng",async()=>{
  const records=Array.from({length:12},(_,i)=>({...cv,id:"Client"+i}));
  let read=0, listCalls=0;
  const api={list:async()=>{listCalls++;return records;}, messages:async(_p,_t,id)=>{read++;return {...normal,owner:id,rows:normal.rows.map(m=>({...m,from:m.id==="m1"?id:m.from}))};}};
  const load=makePancakePull(options,{client:api,readTokens:()=>({Page1:"secret"})});
  let state=await load({}, "salt",now);
  a.equal(state.Page1.checkedThrough,undefined);a.ok(state.Page1.pending);
  state=await load(state,"salt",now+3600000);
  a.equal(state.Page1.checkedThrough,now);a.equal(read,12);a.equal(listCalls,1);
  state=await load(state,"salt",now+7200000);
  a.equal(state.Page1.checkedThrough,now+7200000);a.equal(read,12);a.equal(listCalls,2);
  a.doesNotMatch(JSON.stringify(state),/0987123456|secret/);
});
test("hỏng quyền một Page không làm mất mốc hoặc ngăn Page khác",async()=>{
  const errs=[];
  const load=makePancakePull({...options,pages:{Page1:mapping,Page2:{...mapping,key:"LVL"}}},{readTokens:()=>({Page2:"safe"}),client:{list:async()=>[]}});
  const state=await load({Page1:{checkedThrough:now-3600000}}, "salt",now,(page,e)=>errs.push([page,e]));
  a.deepEqual(errs.map(x=>x[0]),["Page1"]);a.equal(state.Page1.checkedThrough,now-3600000);a.equal(state.Page2.checkedThrough,now);
});
