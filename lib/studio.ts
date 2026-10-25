// 工作室信譽制：GK 商品名幾乎都帶工作室，而工作室的內容風格高度一致。
// 把「人工看過的結果」累積成工作室層級的判斷，之後同工作室的新商品就能自動放行，
// 讓人工審核量不隨商品數線性成長（全量回填會有數萬件）。

// 商品名常見兩種工作室寫法：
//   「…真希 [BBA Studio]」    — 方括號（無人島/玩驛慣用）
//   「…宇智波佐助 X 忍工作室」 — 結尾 X + 名稱
export function extractStudio(name: string): string | null {
  const bracket = name.match(/\[([^\]]{2,20})\]/);
  if (bracket) return bracket[1].trim().replace(/\s+/g, " ");

  const trailing = name.match(/\s[Xx×]\s*([^\s[\]]{2,20})\s*$/);
  if (trailing) return trailing[1].trim().replace(/\s+/g, " ");

  return null;
}

// 同一家工作室常被寫成不同大小寫／空白；比對與歸戶一律用這個鍵
export function studioKey(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface StudioStat {
  studio: string;
  approvedGeneral: number; // 人工看過、判定一般分級的件數
  risky: number; // 曾被判為性感系或 18+ 的件數
}

export type StudioRating = "trusted" | "flagged" | "unknown";

// 需要幾件乾淨紀錄才願意信任一家工作室
const TRUST_THRESHOLD = 3;

export function studioReputation(
  stats: StudioStat[],
  studio: string | null,
): StudioRating {
  if (!studio) return "unknown";
  const key = studioKey(studio);
  const stat = stats.find((s) => studioKey(s.studio) === key);
  if (!stat) return "unknown";
  // 只要出過一件擦邊/成人品，這家就永遠需要人工看圖
  if (stat.risky > 0) return "flagged";
  return stat.approvedGeneral >= TRUST_THRESHOLD ? "trusted" : "unknown";
}
