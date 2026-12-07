"use strict";
const { test }=require("node:test");
const a=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {vnDate,classify,summarize,inboxRecords,readBundle}=require("../lib/customer-insights");
const {loadCrm}=require("../lib/customer-feed");
const now=vnDate("07/12/2026 12:00");
const opts={spreadsheetId:"test-crm-sheet-id-123456",pages:{"HFA Page":"HFA"},branches:{"Nguyễn Trọng Tuyển":{key:"NTT"}},services:{"Thẻ hội viên":"member"},courseBrand:"HFI"};
test("ngày CRM Việt Nam và ngày Pancake không có múi giờ được hiểu là giờ Việt Nam",()=>{
  a.equal(new Date(now).toISOString(),"2026-12-07T05:00:00.000Z");
  a.equal(vnDate("2026-12-07T12:00:00"),now);
  a.ok(isNaN(vnDate("31/02/2026")));
});
test("thống kê riêng deal vào và đóng, lọc theo brand, không giữ tên/ghi chú thô",()=>{
  const deals=Array.from({length:7},(_,id)=>classify({id:String(id+1),branch:"Nguyễn Trọng Tuyển",page:"HFA Page",status:"Lost",service:"Thẻ hội viên",created:id<5?"03/12/2026":"12/10/2026",updated:"04/12/2026",closed:"04/12/2026",note:"Người mẫu thử 0987654321 hỏi gói ngắn"},opts,"salt"));
  a.equal(deals.length,7);a.equal(deals[0].branch,"NTT");
  const b=summarize(deals,null,"HFA",now);
  a.equal(b.crm_ky_nay.tao_trong_ky,5);a.equal(b.crm_ky_nay.dong_trong_ky,7);
  a.deepEqual(b.crm_ky_nay.dong_theo_nhom[0].chu_de,[["goi_ngan_tap_thu",7]]);
  a.doesNotMatch(JSON.stringify([deals,b]),/0987654321|Người mẫu/);
  a.equal(summarize(deals,null,"HFP",now).crm_ky_nay.tao_trong_ky,null);
});
test("Pancake khử trùng theo Page+hội thoại, lấy bản mới, không lẫn Page ngoài map",()=>{
  const base={page_id:"P1",conversation_id:"A",first_customer_at:"2026-12-03T08:00:00",updated_at:"2026-12-03T09:00:00",customer_text:"hỏi giá"};
  const list=inboxRecords([base,{...base,updated_at:"2026-12-03T10:00:00",first_human_reply_at:"2026-12-03T08:04:00"},{...base,page_id:"P9"}],{P1:{key:"NTT",brand:"HFA"}},"salt");
  a.equal(list.length,1);a.equal(list[0].minutes,4);a.doesNotMatch(JSON.stringify(list),/hỏi giá|conversation_id/);
});
test("bundle gửi model chỉ cho phép trường tổng hợp đúng brand, từ chối bản quá hạn",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"toon-insight-"));
  try{
    const file=path.join(dir,"facts.json");
    const bundle={...summarize([],null,"HFA",now),mode:"aggregated-only",raw:"khách A 0987654321"};
    fs.writeFileSync(file,JSON.stringify({HFA:bundle}));
    const cfg={customerInsights:{bundleFile:file}};
    a.doesNotMatch(JSON.stringify(readBundle(cfg,"HFA",now)),/0987654321/);
    a.equal(readBundle(cfg,"HFP",now),null);
    a.equal(readBundle(cfg,"HFA",now+8*86400000),null);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test("CRM giới hạn cột, đọc chi tiết đúng dòng trong kỳ, cập nhật trạng thái ghi đè đúng Deal ID",async()=>{
  let got=[],status="Active";
  const headers=["ID","Trạng thái","Ngày tạo","Cập nhật cuối","Ngày đóng","[MKT] Ghi chú về lead","Dịch vụ quan tâm","Cơ sở","Page quảng cáo","Nhu cầu/ mục tiêu hội viên","SĐT"];
  const client={values:async (_,r)=>{
    got.push(...r);if(r[0]==="Deals!A1:AZ1")return [[headers]];
    if(r[0]==="Deals!C2:C")return [[["03/12/2026"],["01/01/2025"]],[["04/12/2026"],["01/01/2025"]],[[status==="Lost"?"04/12/2026":""]]];
    return ["xyz",status,"03/12/2026","04/12/2026",status==="Lost"?"04/12/2026":"","hỏi giá","Thẻ hội viên","Nguyễn Trọng Tuyển","HFA Page",""].map(v=>[[v]]);
  }};
  let state=await loadCrm(client,opts,null,"salt",now);
  a.equal(state.selected,1);
  a.equal(Object.values(state.records)[0].status,"active");
  status="Lost";
  state=await loadCrm(client,opts,state,"salt",now+86400000);
  a.equal(Object.keys(state.records).length,1); a.equal(Object.values(state.records)[0].status,"lost");
  a.ok(!got.some(x=>x.startsWith("Deals!K")));
  a.ok(!got.some(x=>/3:.*3$/.test(x)));
});
