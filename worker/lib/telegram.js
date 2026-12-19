"use strict";
// Bot Telegram: nhắc Sếp duyệt / trả lời, nhận nút bấm và tin trả lời. Chỉ nghe đúng chat của Sếp.
const fs = require("fs");
const path = require("path");

const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function createTelegram({ token, chatId, log = console.log }) {
  if (!token) return { enabled: false, async send() {}, async edit() {}, async sendPhotos() {}, async sendVideo() {}, async poll() {}, async api() {} };
  const base = `https://api.telegram.org/bot${token}/`;

  async function api(method, body) {
    const res = await fetch(base + method, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description || res.status}`);
    return j.result;
  }

  async function send(text, buttons, opts = {}) {
    if (!chatId) return;
    const body = { chat_id: chatId, text: text.slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true, ...opts };
    if (buttons && buttons.length) body.reply_markup = { inline_keyboard: buttons };
    return api("sendMessage", body);
  }

  // Sửa tin đã gửi (bảng việc trong ngày cập nhật tại chỗ, không gửi tin mới).
  async function edit(messageId, text, buttons) {
    if (!chatId) return;
    return api("editMessageText", { chat_id: chatId, message_id: messageId, text: text.slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: buttons || [] } });
  }

  // Gửi tối đa 10 ảnh (gộp album) để duyệt ngay trên điện thoại.
  async function sendPhotos(files, opts = {}) {
    if (!chatId || !files.length) return;
    const list = files.filter((f) => fs.existsSync(f) && fs.statSync(f).size < 10 * 1024 * 1024).slice(0, 10);
    if (!list.length) return;
    const form = new FormData();
    form.append("chat_id", String(chatId));
    if (opts.disable_notification) form.append("disable_notification", "true");
    if (list.length === 1) {
      form.append("photo", new Blob([fs.readFileSync(list[0])]), path.basename(list[0]));
      await fetch(base + "sendPhoto", { method: "POST", body: form });
      return;
    }
    form.append("media", JSON.stringify(list.map((f, i) => ({ type: "photo", media: `attach://p${i}` }))));
    list.forEach((f, i) => form.append(`p${i}`, new Blob([fs.readFileSync(f)]), path.basename(f)));
    await fetch(base + "sendMediaGroup", { method: "POST", body: form });
  }

  // Gửi video xem trước (Telegram bot nhận tối đa 50 MB).
  async function sendVideo(file, caption, opts = {}) {
    if (!chatId || !fs.existsSync(file) || fs.statSync(file).size >= 49 * 1024 * 1024) return false;
    const form = new FormData();
    form.append("chat_id", String(chatId));
    if (caption) form.append("caption", caption.slice(0, 1000));
    form.append("supports_streaming", "true");
    if (opts.disable_notification) form.append("disable_notification", "true");
    form.append("video", new Blob([fs.readFileSync(file)]), path.basename(file));
    const res = await fetch(base + "sendVideo", { method: "POST", body: form });
    return res.ok;
  }

  // Vòng nghe tin (long polling). handler({ kind: "callback"|"message", ... })
  async function poll(handler, isStopped = () => false) {
    let offset = 0;
    while (!isStopped()) {
      let ups = [];
      try { ups = await api("getUpdates", { offset, timeout: 25, allowed_updates: ["message", "callback_query"] }); }
      catch (e) { log(`[telegram] ${e.message}`); await new Promise((r) => setTimeout(r, 5000)); continue; }
      for (const u of ups) {
        offset = u.update_id + 1;
        const chat = (u.message && u.message.chat) || (u.callback_query && u.callback_query.message && u.callback_query.message.chat);
        if (!chat || String(chat.id) !== String(chatId)) continue; // người lạ: bỏ qua
        try {
          if (u.callback_query) {
            await handler({ kind: "callback", data: u.callback_query.data || "", messageId: u.callback_query.message.message_id });
            await api("answerCallbackQuery", { callback_query_id: u.callback_query.id }).catch(() => {});
          } else if (u.message && u.message.text) {
            const rep = u.message.reply_to_message;
            await handler({ kind: "message", text: u.message.text, replyTo: rep ? rep.text || rep.caption || "" : "" });
          }
        } catch (e) { log(`[telegram] xử lý lỗi: ${e.message}`); await send(`Lỗi: ${esc(e.message)}`).catch(() => {}); }
      }
    }
  }

  return { enabled: true, api, send, edit, sendPhotos, sendVideo, poll };
}

module.exports = { createTelegram, esc };
