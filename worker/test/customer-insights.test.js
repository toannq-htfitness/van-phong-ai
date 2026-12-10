"use strict";
const { test }=require("node:test");
const a=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {vnDate,classify,summarize,inboxRecords,readBundle,insightText}=require("../lib/customer-insights");
const {loadCrm,lookup}=require("../lib/customer-feed");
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
    got.push(...r);if(r[0]==="Deals!A1:CZ1")return [[headers]];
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

test("chân dung + phễu + lý do lost: theo Pipeline, chỉ nhóm ≥5, không lọt SĐT/tên/link",()=>{
  const o={...opts,pipelines:{"Tư vấn Thẻ tập":"member","Tư vấn Khoá học":"course"}};
  const row=(i,extra)=>classify({id:String(i),branch:"Nguyễn Trọng Tuyển",page:"HFA Page",service:"",pipeline:"Tư vấn Thẻ tập",created:"03/12/2026",updated:"04/12/2026",closed:"04/12/2026",source:"Facebook",age:"25-34",gender:"Nữ",interest:"Cao",note:"muốn giảm mỡ",...extra},o,"salt");
  const deals=[
    ...Array.from({length:6},(_,i)=>row(i+1,{status:"Lost",stage:"Đã Liên Hệ",lostId:"12",lostNote:"Khách không nghe máy, gọi 0912345678"})),
    ...Array.from({length:5},(_,i)=>row(i+10,{status:"Won",stage:"Thanh toán",source:"Walk in"})),
    row(20,{status:"Lost",stage:"Meeting",source:"https://fb.com/nguyenvana"}),
  ];
  a.equal(deals[0].service,"member"); a.equal(deals[11].source,"khac");
  const c=summarize(deals,null,"HFA",now).crm_ky_nay;
  const f=c.pheu_theo_dich_vu.find(x=>x.dich_vu==="member");
  a.equal(f.n,12); a.equal(f.won,5); a.equal(f.lost,7); a.equal(f.active,null);
  a.deepEqual(f.lost_dung_o_giai_doan,[["Đã Liên Hệ",6]]);
  a.deepEqual(c.chan_dung_deal_tao.nguon,[["Facebook",6],["Walk in",5]]);
  a.deepEqual(c.ly_do_lost_trong_ky.theo_ghi_chu,[["khong_lien_lac_duoc",6]]);
  a.deepEqual(c.ly_do_lost_trong_ky.theo_ma_base,[["12",6]]);
  a.deepEqual(c.chan_dung_deal_tao.nhu_cau,[["giam_mo_giam_can",12]]);
  a.doesNotMatch(JSON.stringify([deals,c]),/0912345678|nguyenvana|không nghe máy/);
  const qn=c.chat_luong_lead.theo_nguon;
  a.deepEqual(qn.find(x=>x.nguon==="Facebook"),{nguon:"Facebook",n:6,toi_hen:0,won:0,lost_som:6,dang_mo:0,khong_lien_lac:6,lead_rac:0});
  a.deepEqual(qn.find(x=>x.nguon==="Walk in"),{nguon:"Walk in",n:5,toi_hen:5,won:5,lost_som:0,dang_mo:0,khong_lien_lac:0,lead_rac:0});
  a.equal(c.chat_luong_lead.theo_co_so[0].co_so,"NTT"); a.equal(c.chat_luong_lead.theo_co_so[0].n,12);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"toon-insight-"));
  try{
    const file=path.join(dir,"facts.json");
    fs.writeFileSync(file,JSON.stringify({HFA:{...summarize(deals,null,"HFA",now),mode:"aggregated-only",crm_chot_den:new Date(now).toISOString()}}));
    const b=readBundle({customerInsights:{bundleFile:file}},"HFA",now);
    a.deepEqual(b.crm_ky_nay.pheu_theo_dich_vu[0].lost_dung_o_giai_doan,[["Đã Liên Hệ",6]]);
    const txt=insightText(b);
    a.match(txt,/Phễu thẻ tập: 12 deal tạo → won 5, lost 7, đang mở <5; lost dừng ở: Đã Liên Hệ 6/);
    a.match(txt,/không liên lạc được 6/); a.match(txt,/Nguồn: Facebook 6, Walk in 5/);
    a.match(txt,/Chất lượng lead theo nguồn: Facebook: 6 deal → tới hẹn 0 \(0%\), won 0 \(0%\), rơi sớm 6 \(100%\), không liên lạc 6 \(100%\)/);
    a.match(txt,/Walk in: 5 deal → tới hẹn 5 \(100%\), won 5 \(100%\)/);
    a.match(txt,/theo cơ sở: NTT: 12 deal → tới hẹn 6 \(50%\), won 5 \(42%\)/);
    a.ok(txt.length<1500);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test("cột tùy chọn: có thì dùng, thiếu không làm hỏng; không bao giờ lấy cột tên/SĐT/bệnh lý",()=>{
  const base=["ID","Trạng thái","Ngày tạo","Cập nhật cuối","Ngày đóng","[MKT] Ghi chú về lead","Dịch vụ quan tâm","Cơ sở","Page quảng cáo","Nhu cầu/ mục tiêu hội viên"];
  a.equal(lookup(base).pipeline,undefined);
  const full=lookup([...base,"Tên deal","SĐT","Pipeline","Giai đoạn","Nguồn","Vấn đề bệnh lý, sức khoẻ (nếu có)","Lý do lost (ID)"]);
  a.equal(full.pipeline,"M"); a.equal(full.lostId,"Q");
  a.ok(!Object.values(full).includes("K") && !Object.values(full).includes("L") && !Object.values(full).includes("P"));
});
test("CRM rải rác theo pipeline: đọc nguyên cột trong 1 yêu cầu, chỉ giữ dòng trong kỳ",async()=>{
  const headers=["ID","Trạng thái","Ngày tạo","Cập nhật cuối","Ngày đóng","[MKT] Ghi chú về lead","Dịch vụ quan tâm","Cơ sở","Page quảng cáo","Nhu cầu/ mục tiêu hội viên"];
  const N=60, inKy=(i)=>i%3===0; // dòng trong kỳ xen kẽ → 20 cụm
  const dates=Array.from({length:N},(_,i)=>[inKy(i)?"03/12/2026":"01/01/2025"]);
  let calls=0;
  const client={values:async (_,r)=>{
    if(r[0]==="Deals!A1:CZ1")return [[headers]];
    if(r[0]==="Deals!C2:C")return [dates,dates,dates.map(()=>[""])];
    calls++;
    const col=(k)=>Array.from({length:N},(_,i)=>[({A:String(i+1),B:"Active",C:dates[i][0],D:dates[i][0],E:"",F:"",G:"Thẻ hội viên",H:"Nguyễn Trọng Tuyển",I:"HFA Page",J:""})[k]]);
    return r.map(x=>col(/!([A-Z]+)/.exec(x)[1]));
  }};
  const st=await loadCrm(client,opts,null,"salt",now);
  a.equal(calls,1,"một yêu cầu đọc chi tiết"); a.equal(st.selected,20); a.equal(Object.keys(st.records).length,20);
});
test("Google Sheets 429: chờ rồi thử lại, không bỏ lượt",async()=>{
  const {clientFor}=require("../lib/calendar");
  const crypto=require("node:crypto");
  const {privateKey}=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
  const cred={type:"service_account",client_email:"x@y.iam.gserviceaccount.com",private_key:privateKey.export({type:"pkcs8",format:"pem"})};
  let n=0;
  const fetcher=async (url)=>{
    if(String(url).includes("oauth2"))return {ok:true,status:200,json:async()=>({access_token:"t",expires_in:3600})};
    n++; if(n<3)return {ok:false,status:429};
    return {ok:true,status:200,json:async()=>({valueRanges:[{values:[["a"]]}]})};
  };
  const c=clientFor(()=>cred,fetcher,Date.now,"s",async()=>{});
  a.deepEqual(await c.values("id",["A1"]),[[["a"]]]); a.equal(n,3);
});
