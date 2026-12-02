// Việc định kỳ: tính lần chạy tới theo giờ Việt Nam (UTC+7, không đổi giờ). App và worker dùng chung file này.
//   lap = { kieu: "ngay" | "tuan" | "thang", gio: "HH:MM", thu: [1..7] (1 = Thứ 2 … 7 = Chủ nhật), ngay: [1..31] }
//   Tháng không có ngày 29–31 thì chạy vào ngày cuối tháng.
(function (root) {
  const VN = 7 * 3600e3;
  const THU = ["", "T2", "T3", "T4", "T5", "T6", "T7", "CN"];

  function hm(gio) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(gio || ""));
    return m && +m[1] < 24 && +m[2] < 60 ? [+m[1], +m[2]] : null;
  }

  function valid(lap) {
    if (!lap || !hm(lap.gio)) return false;
    if (lap.kieu === "ngay") return true;
    if (lap.kieu === "tuan") return Array.isArray(lap.thu) && lap.thu.length > 0 && lap.thu.every((x) => x >= 1 && x <= 7);
    if (lap.kieu === "thang") return Array.isArray(lap.ngay) && lap.ngay.length > 0 && lap.ngay.every((x) => x >= 1 && x <= 31);
    return false;
  }

  // Lần chạy đầu tiên SAU mốc `after` (ms). Trả về ms, hoặc null nếu lịch sai.
  function nextRun(lap, after) {
    if (!valid(lap)) return null;
    const [h, m] = hm(lap.gio);
    const base = new Date(after + VN);
    for (let i = 0; i < 64; i++) {
      const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + i));
      const y = d.getUTCFullYear(), mo = d.getUTCMonth(), day = d.getUTCDate();
      const dow = d.getUTCDay() || 7; // 1 = T2 … 7 = CN
      const last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      const ok = lap.kieu === "ngay"
        || (lap.kieu === "tuan" && lap.thu.includes(dow))
        || (lap.kieu === "thang" && (lap.ngay.includes(day) || (day === last && lap.ngay.some((x) => x > last))));
      if (!ok) continue;
      const at = Date.UTC(y, mo, day, h, m) - VN;
      if (at > after) return at;
    }
    return null;
  }

  function describe(lap) {
    if (!valid(lap)) return "Lịch chưa hợp lệ";
    const g = lap.gio.padStart(5, "0");
    if (lap.kieu === "ngay") return `Hằng ngày lúc ${g}`;
    if (lap.kieu === "tuan") return `Hằng tuần ${[...lap.thu].sort((a, b) => a - b).map((x) => THU[x]).join(", ")} lúc ${g}`;
    return `Hằng tháng ngày ${[...lap.ngay].sort((a, b) => a - b).join(", ")} lúc ${g}`;
  }

  const api = { nextRun, describe, valid };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LapLich = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
