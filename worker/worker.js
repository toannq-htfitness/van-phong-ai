#!/usr/bin/env node
"use strict";
// Worker Văn phòng AI — chạy trên PC của anh. Nhận việc từ Supabase, gọi Claude Code chạy skill từng phòng,
// nhắc anh qua Telegram.
//   node worker.js              chạy
//   node worker.js --kiem-tra   kiểm tra cấu hình, Supabase, Telegram, Claude
//   node worker.js --tim-chat-id  in chat id Telegram (nhắn 1 tin cho bot trước)
const { loadConfig, loadRooms } = require("./lib/config");
const { createStore } = require("./lib/store");
const LuuLuong = require("./lib/luu-luong");
const { createTelegram } = require("./lib/telegram");
const { findClaude, runClaude, checkConnectors, probeUsage } = require("./lib/claude");
const { createEngine } = require("./lib/engine");
const { createCalendarSync } = require("./lib/calendar");
const { createCustomerRefresh } = require("./lib/customer-feed");
const { createDonKho } = require("./lib/don-kho");

const args = process.argv.slice(2);
const stamp = () => new Date().toLocaleTimeString("vi-VN", { hour12: false });
const log = (m) => console.log(`[${stamp()}] ${m}`);

async function main() {
  const cfg = loadConfig();
  if (!cfg) { console.error("Chưa có worker/config.json. Chép config.example.json thành config.json rồi điền."); process.exit(1); }
  const tg = createTelegram({ token: cfg.telegramToken, chatId: cfg.telegramChatId, log });

  if (args.includes("--tim-chat-id")) {
    if (!cfg.telegramToken) { console.error("Điền telegramToken trước."); process.exit(1); }
    const ups = await tg.api("getUpdates", {});
    const chats = new Map();
    for (const u of ups) { const c = (u.message || {}).chat; if (c) chats.set(c.id, c.first_name || c.title || ""); }
    if (!chats.size) console.log("Chưa thấy tin nào. Mở Telegram, nhắn bất kỳ cho bot của anh, rồi chạy lại lệnh này.");
    for (const [id, name] of chats) console.log(`chat id: ${id}   (${name})  → điền vào telegramChatId`);
    return;
  }

  const meta = loadRooms();
  // Đếm lưu lượng tải từ Supabase theo chu kỳ tính phí; chạm ngưỡng thì báo Telegram một lần và chạy tiết kiệm.
  const ll = cfg.luuLuong || {};
  const tgSay = (m) => { if (tg.enabled && cfg.telegramChatId) tg.send(m).catch(() => {}); };
  const meter = ll.tat ? null : LuuLuong.createMeter({ file: require("path").join(cfg.outputRoot, ".luu-luong.json"), cycleDay: ll.ngayChuKy || 1, warnGb: ll.canhBaoGb ?? 3.5, stopGb: ll.dungGb ?? 4.8,
    onWarn: (s) => tgSay(`⚠️ Lưu lượng Supabase của worker đã ${s.text}. Văn phòng chuyển sang chạy tiết kiệm (quét thưa hơn) tới hết chu kỳ để không vượt 5,5 GB của gói Free.`),
    onStop: (s) => tgSay(`🛑 Lưu lượng Supabase của worker đã chạm trần (${s.text}). Văn phòng chuyển sang chạy tối thiểu: 5 phút mới nhận việc một lần, chat Tony 3 phút, tới hết chu kỳ.`) });
  // Supabase từ chối cả tài khoản (402 vượt hạn mức, khóa sai…): worker ngừng gọi một thời gian, báo Telegram một lần.
  const store = createStore({ url: cfg.supabaseUrl, key: cfg.supabaseServiceKey, meter,
    onPause: (p) => { log(`Supabase ${p.why}: ngừng gọi ${p.minutes} phút`); if (p.first) tgSay(`⛔ Supabase đang từ chối worker (${p.why}). Worker ngừng gọi, ${p.minutes} phút thử lại một lần (chờ dài dần tới 3 giờ), gọi được thì tự chạy tiếp. Việc trên app tạm không cập nhật.`); },
    onResume: () => { log("Supabase gọi được trở lại"); tgSay("✅ Supabase đã nhận lệnh trở lại, văn phòng chạy tiếp bình thường."); } });
  const bin = findClaude(cfg.claudeBin);

  if (args.includes("--kiem-tra")) {
    let ok = true;
    try { await store.list({ limit: 1 }); console.log("✓ Supabase: kết nối được, bảng tasks có sẵn"); }
    catch (e) { ok = false; console.log(`✗ Supabase: ${e.message}`); }
    if (tg.enabled && cfg.telegramChatId) {
      try { await tg.send("Toon's Office: worker kết nối Telegram thành công."); console.log("✓ Telegram: đã gửi tin thử"); }
      catch (e) { ok = false; console.log(`✗ Telegram: ${e.message}`); }
    } else console.log("– Telegram: chưa cấu hình (không bắt buộc, nhưng sẽ không có nhắc việc)");
    if (!bin) { ok = false; console.log("✗ Claude Code: không tìm thấy lệnh claude"); }
    else {
      const os = require("os"), fs = require("fs"), path = require("path");
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vp-kiem-tra-"));
      const r = await runClaude({ bin, prompt: "Trả lời đúng một chữ: OK", cwd: dir, timeoutMin: 3, model: cfg.model });
      if (r.ok) console.log(`✓ Claude Code: chạy được (${bin})`);
      else { ok = false; console.log(`✗ Claude Code (${bin}): ${r.error}`); }
      const g = await checkConnectors(bin);
      if (g.ok) console.log(`✓ Google (claude.ai): ${g.checked.join(", ")} đều Connected`);
      else if (g.ok === null) console.log("– Google (claude.ai): không chạy được 'claude mcp list' để kiểm tra");
      else { ok = false; console.log(`✗ Google (claude.ai): ${g.bad.join("; ")}`); }
    }
    process.exit(ok ? 0 : 1);
  }

  // Chỉ một worker trên máy: hai worker cùng đọc Telegram sẽ giành tin nhắn của nhau.
  const fs = require("fs"), path = require("path");
  const lock = path.join(__dirname, ".dang-chay.lock");
  // PID trong lock có thể đã bị Windows cấp lại cho tiến trình khác (sau khi tắt máy / worker chết không kịp xóa lock),
  // nên chỉ coi là đang chạy khi PID đó đúng là node.exe đang chạy worker.js.
  const isWorker = (pid) => {
    try {
      const out = require("child_process").execFileSync("powershell.exe", ["-NoProfile", "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: "utf8", windowsHide: true, timeout: 15000 });
      return /node(\.exe)?["']?\s.*worker\.js/i.test(out);
    } catch { return false; }
  };
  let other = 0;
  try { other = +fs.readFileSync(lock, "utf8"); } catch { /* chưa có lock */ }
  if (other && other !== process.pid) {
    if (isWorker(other)) { console.error(`Worker đã chạy ở cửa sổ khác (PID ${other}). Đóng cửa sổ này.`); process.exit(1); }
    console.log(`Lock cũ (PID ${other}) không còn là worker — bỏ qua và chạy tiếp.`);
  }
  fs.writeFileSync(lock, String(process.pid));
  const unlock = () => { try { if (+fs.readFileSync(lock, "utf8") === process.pid) fs.unlinkSync(lock); } catch { /* đã xóa */ } };
  process.on("exit", unlock);

  if (!bin) { console.error("Không tìm thấy lệnh claude. Cài Claude Code CLI hoặc điền claudeBin trong config.json."); process.exit(1); }
  const runner = (o) => runClaude({ bin, ...o });
  // Mở Google Drive khi ổ G: chưa có: chạy thẳng GoogleDriveFS.exe, không mở cửa sổ cmd nào; Drive đang chạy thì không mở thêm.
  const launchDrive = () => {
    const fs = require("fs"), path = require("path"), cp = require("child_process");
    const running = cp.spawnSync("tasklist", ["/FI", "IMAGENAME eq GoogleDriveFS.exe", "/NH"], { encoding: "utf8", windowsHide: true });
    if (/GoogleDriveFS\.exe/i.test(running.stdout || "")) return true;
    const dir = cfg.driveLauncher ? path.dirname(cfg.driveLauncher) : "";
    const vers = dir && fs.existsSync(dir) ? fs.readdirSync(dir).map((d) => path.join(dir, d, "GoogleDriveFS.exe")).filter((f) => fs.existsSync(f)) : [];
    const exe = vers.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (!exe) return false;
    cp.spawn(exe, [], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    return true;
  };
  const engine = createEngine({ store, tg, runner, cfg, meta, log, launchDrive, probeUsage: cfg.hanMuc?.tat ? null : () => probeUsage(bin) });
  // Thử đo hạn mức 5 giờ một lần lúc bật (lệnh /usage, không tốn hạn mức) để biết bản Claude Code này có cho số không.
  engine.quota.refresh(true).then((m) => log(m ? `Hạn mức 5 giờ: đã dùng ${Math.round(m.pct)}% (đo từ tài khoản, gồm cả Duet)` : "Hạn mức 5 giờ: Claude Code này chưa cho số đo, văn phòng ước từ sổ hạn mức (chưa tính Duet)")).catch(() => {});

  log(`Toon's Office — worker chạy. Claude: ${bin}`);
  log(`Phòng tự động: ${Object.entries(meta.rooms).filter(([k, r]) => r.enabled && !r.human).map(([, r]) => r.name).join(", ")}`);
  log(`Kết quả lưu ở: ${cfg.outputRoot}`);
  if (!tg.enabled) log("(chưa cấu hình Telegram: sẽ không có nhắc việc)");

  let stopped = false;
  process.on("SIGINT", () => { log("Dừng worker…"); stopped = true; if (meter) meter.save(); setTimeout(() => process.exit(0), 500); });

  // Lỗi "đang tạm ngừng gọi Supabase" thì không in lại mỗi vòng (đã báo một lần lúc ngừng).
  const safe = (name, fn) => async () => { try { await fn(); } catch (e) { if (!e.paused) log(`[${name}] ${e.message}`); } };
  // Giãn nhịp theo mức lưu lượng: bình thường chạy mỗi lượt, tiết kiệm 1/`a` lượt, tối thiểu 1/`b` lượt.
  const every = (a, b) => { let n = 0; return () => { const lv = store.level(); n++; return lv === 2 ? n % b === 0 : lv === 1 ? n % a === 0 : true; }; };
  await safe("khôi phục", () => engine.recoverStale(0))();
  const loop = safe("hàng việc", async () => { while (await engine.tick()) { /* nhận tiếp nếu còn chỗ */ } });
  await loop();
  // Chế độ tiết kiệm lưu lượng: hàng việc 20 giây → 1 phút; tối thiểu (chạm trần) → 5 phút.
  const loopTurn = every(3, Math.max(1, Math.round(300 / (cfg.pollSeconds || 20))));
  setInterval(() => { if (loopTurn()) void loop(); }, cfg.pollSeconds * 1000);
  if (meter) { log(`Lưu lượng Supabase (worker): ${meter.state().text}`); setInterval(() => meter.save(), 10 * 60000); }
  setInterval(safe("khôi phục", engine.recoverStale), 10 * 60000);
  const calendar = createCalendarSync({ cfg, store, meta, log });
  if (calendar) {
    const sync = safe("calendar", calendar);
    void sync();
    setInterval(sync, 5 * 60000);
  }
  const insights = createCustomerRefresh({ cfg, meta, log });
  if (insights) { const refresh = safe("insight", insights); void refresh(); setInterval(refresh, 3600000); }
  // Skill tự xây chưa có trên thư mục Drive chung thì đẩy bản đầu tiên (một lần khi khởi động, sau 1 phút).
  setTimeout(safe("skill drive", () => {
    const SkillDrive = require("./lib/skill-drive"), dest = SkillDrive.skillDriveDir(cfg);
    const skillsRoot = cfg.skillsRoot || require("path").join(require("os").homedir(), ".claude", "skills");
    const r = SkillDrive.pushMissing({ skillsRoot, dest, names: cfg.skillDongBo });
    if (r.done.length) log(`skill → ${dest}: ${r.done.map((x) => x.ten).join(", ")}`);
  }), 60000);
  // Dọn bản skill trùng tên (giữ bản mới nhất) ở thư mục vp và thư mục toannq: khi khởi động và 6 giờ một lần.
  const donSkill = safe("dọn skill trùng", () => {
    const SkillDrive = require("./lib/skill-drive");
    for (const d of [cfg.skillVpDir, SkillDrive.skillDriveDir(cfg)]) { const x = [...SkillDrive.dedupe(d), ...SkillDrive.pruneRetired(d)]; if (x.length) log(`đã xóa bản skill cũ: ${x.join(", ")}`); }
  });
  setTimeout(donSkill, 90000); setInterval(donSkill, 6 * 3600e3);
  // Dọn kho Supabase 6 giờ một lần (lần đầu sau 2 phút để worker khởi động xong).
  const donKho = createDonKho({ store, cfg, log });
  if (donKho) { const run = safe("dọn kho", donKho); setTimeout(run, 2 * 60000); setInterval(run, 6 * 3600e3); }
  // Dọn dung lượng PC: việc (và các việc tách từ nó) đã xong thì xóa thư mục dựng + thành phẩm, 30 phút một lần.
  if (engine.donDuAn) { const run = safe("dọn PC", engine.donDuAn); setTimeout(run, 3 * 60000); setInterval(run, 30 * 60000); }
  // Dọn một lần video preview cũ trên Supabase (bản 22/12/2026), sau khi worker chạy ổn 5 phút.
  if (engine.donVideoApp) setTimeout(safe("dọn video app", engine.donVideoApp), 5 * 60000);
  // Mã file Drive của video chính (để app nhúng trình phát Drive): 5 phút một lần, chỉ việc còn thiếu mã.
  // Chép bù lên Drive video của việc còn mở dựng trước khi có tính năng chép Drive (22/12/2026): 15 phút một lần.
  if (engine.driveBackfill) { const run = safe("chép bù Drive", engine.driveBackfill); setTimeout(run, 150000); setInterval(run, 15 * 60000); }
  if (cfg.driveIdLookup !== false && engine.driveIds) { const run = safe("mã Drive", engine.driveIds); setTimeout(run, 4 * 60000); setInterval(run, 5 * 60000); }
  const rec = safe("việc định kỳ", engine.recurring);
  await rec();
  const recTurn = every(3, 10);
  setInterval(() => { if (recTurn()) void rec(); }, 60000);
  const tk = safe("thư ký", engine.secretary);
  await tk();
  setInterval(tk, 5 * 60000);
  // Khung chat Tony trong app: đang trò chuyện (có tin trong 5 phút gần nhất) thì quét 4 giây một lần, còn lại 20 giây
  // (trước đây luôn 4 giây ≈ 900 lần/giờ). Chưa tạo bảng tony_chat thì báo một lần, thử lại sau 10 phút.
  let chatOffUntil = 0, chatLast = 0, chatNext = 0, chatBusy = false;
  setInterval(async () => {
    const t = Date.now();
    if (chatBusy || t < chatOffUntil || t < chatNext) return;
    chatBusy = true;
    try { if (await engine.appChat()) chatLast = Date.now(); }
    catch (e) { if (e.paused) { chatOffUntil = store.pausedUntil(); return; } chatOffUntil = Date.now() + 10 * 60000; log(`[chat Tony] ${/tony_chat|PGRST205|404/.test(e.message) ? "chưa có bảng tony_chat: chạy supabase/tony-chat.sql trong Supabase" : e.message}`); }
    finally { chatBusy = false; const lv = store.level(); chatNext = Date.now() + (lv === 2 ? 176000 : Date.now() - chatLast < 5 * 60000 ? 0 : lv ? 56000 : 16000); }
  }, 4000);
  // Kết nối Google (claude.ai) của các phòng: kiểm tra lúc mở và mỗi 3 giờ. Hỏng → báo Sếp MỘT lần kèm cách sửa; có lại → báo.
  let gBad = false;
  const gCheck = safe("kết nối Google", async () => {
    const g = await checkConnectors(bin);
    if (g.ok === null) return;
    if (!g.ok && !gBad) {
      gBad = true;
      log(`⚠ Kết nối Google hỏng: ${g.bad.join("; ")}`);
      if (tg.enabled) await tg.send(`⚠️ Kết nối Google của các phòng đang hỏng:
- ${g.bad.join("\n- ")}
Cách sửa: mở claude.ai → Cài đặt → Connectors → Google Drive / Docs / Sheets → Connect lại (đúng tài khoản Google giữ kho Marketing). Em tự kiểm tra lại mỗi 3 giờ.`).catch(() => {});
    } else if (g.ok && gBad) {
      gBad = false;
      log("✓ Kết nối Google đã có lại");
      if (tg.enabled) await tg.send("✅ Kết nối Google Drive / Docs / Sheets đã có lại. Việc nào báo lỗi Drive trước đó anh bấm Giao lại.").catch(() => {});
    } else if (g.ok) log(`✓ Kết nối Google: ${g.checked.join(", ")}`);
  });
  gCheck();
  setInterval(gCheck, 3 * 3600e3);
  const rem = safe("nhắc việc", engine.remind);
  await rem();
  const remTurn = every(3, 10);
  setInterval(() => { if (remTurn()) void rem(); }, 60000);
  if (tg.enabled && cfg.telegramChatId) {
    // Menu lệnh của Tony trong Telegram
    tg.api("setMyCommands", { commands: [
      { command: "tony", description: "Bản tin của Tony: việc chờ anh, các phòng, nhịp làm việc" },
      { command: "ds", description: "Việc đang chờ anh, gấp nhất ở trên" },
      { command: "hang", description: "Hàng chờ các phòng: ưu tiên, chạy ngay, tạm dừng, hủy" },
      { command: "token", description: "Hạn mức Claude và đề xuất tiết kiệm" },
      { command: "insight", description: "Số khách hàng: lead, phễu, lý do lost, inbox (/insight HFA)" },
      { command: "danhgia", description: "Đánh giá nội dung: win / flop" },
    ] }).catch(() => {});
    tg.poll(engine.onTelegram, () => stopped);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
