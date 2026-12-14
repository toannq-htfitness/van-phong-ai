"use strict";
// Dọn kho Supabase (bucket ket-qua): ảnh, preview, tệp phiếu của việc đã Xong / Hủy quá N ngày (mặc định 14).
// Không sửa bảng tasks: sửa một dòng là đổi updated_at, việc cũ sẽ hiện lại trên app. App tự báo "đã dọn" khi
// không mở được ảnh. Bản trên PC và Drive giữ nguyên. Thư viện (bucket thu-vien) không bao giờ đụng tới.

// Thư mục gốc là mã việc. Chọn thư mục được dọn: việc đã xóa khỏi bảng, hoặc Xong / Hủy và không đổi từ trước `cutoff`.
function chonThuMuc(folders, states, cutoff) {
  const by = new Map(states.map((s) => [String(s.id), s]));
  return folders.filter((f) => {
    if (!/^\d{1,12}$/.test(f)) return false; // không phải thư mục của một việc: để yên
    const s = by.get(f);
    if (!s) return true;
    return ["xong", "huy"].includes(s.status) && Date.parse(s.updated_at) < cutoff;
  });
}

async function tatCaFile(store, prefix, depth = 0) {
  const { folders, files } = await store.listFolder(prefix);
  if (depth >= 6) return files;
  for (const f of folders) files.push(...await tatCaFile(store, f, depth + 1));
  return files;
}

function createDonKho({ store, cfg, log = console.log, now = () => Date.now() }) {
  const days = Number(cfg.storageKeepDays ?? 14);
  if (!(days > 0) || !store.listFolder || !store.taskStates) return null;
  return async function donKho() {
    const { folders } = await store.listFolder("");
    const ids = folders.filter((f) => /^\d{1,12}$/.test(f));
    if (!ids.length) return { folders: 0, files: 0 };
    const pick = chonThuMuc(ids, await store.taskStates(ids), now() - days * 864e5);
    let files = 0;
    for (const f of pick) {
      const list = await tatCaFile(store, f);
      for (let i = 0; i < list.length; i += 100) await store.remove(list.slice(i, i + 100));
      files += list.length;
    }
    if (files) log(`🧹 Dọn kho Supabase: ${files} file của ${pick.length} việc đã xong / hủy quá ${days} ngày`);
    return { folders: pick.length, files };
  };
}

module.exports = { createDonKho, chonThuMuc };
