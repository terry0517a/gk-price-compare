// 看圖審核的判定規則（純邏輯，不含模型與網路）。
// 模型是開源的動漫圖片標籤器 WD ViT Tagger v3：對一張圖輸出四個分級分數
// （general／sensitive／questionable／explicit）與上萬個內容標籤的機率。
// 實際跑模型的是 scripts/review-images.ts；這裡只負責把分數換成本站的三級分級。
import type { ContentRating } from "./matching";

export interface ImageScores {
  general: number;
  sensitive: number;
  questionable: number;
  explicit: number;
  // 內容標籤機率（只需要帶下面用得到的那些）
  tags: Record<string, number>;
}

// 出現就算 18+ 的標籤：露點、性器官、性行為
export const ADULT_TAGS = ["nipples", "pussy", "penis", "completely_nude", "sex", "anus", "pubic_hair", "cum"];

// 門檻是拿 984 件已知分級的商品實測後定的（2026-12）：
// - 公開的一般商品 97% 的「questionable＋explicit」低於 0.06
// - 0.07 以上的實際看圖幾乎都是內衣、泳裝、半裸等級
// 寧可把普通商品多放幾件進性感系專區（訪客仍看得到），也不要讓裸露圖留在一般區
export const SUGGESTIVE_RISK = 0.07;
export const ADULT_EXPLICIT = 0.3;
export const ADULT_TAG = 0.5;

export function rateImage(scores: ImageScores): ContentRating {
  const risk = scores.questionable + scores.explicit;
  const adultTag = Math.max(0, ...ADULT_TAGS.map((t) => scores.tags[t] ?? 0));
  if (scores.explicit >= ADULT_EXPLICIT || adultTag >= ADULT_TAG) return "adult";
  if (risk >= 0.9 && (scores.tags.nude ?? 0) >= 0.5) return "adult";
  if (risk >= SUGGESTIVE_RISK) return "suggestive";
  return "general";
}

const RANK: Record<ContentRating, number> = { general: 0, suggestive: 1, adult: 2 };

// 名稱關鍵字與看圖結果取較嚴格的那個：圖片乾淨不會讓名稱寫明 R18 的商品降級
export function stricterRating(a: ContentRating, b: ContentRating | null | undefined): ContentRating {
  return b && RANK[b] > RANK[a] ? b : a;
}

// 同一件事的 SQL 版本（a、b 是欄位或參數的 SQL 片段；b 可為 NULL）
export function stricterRatingSql(a: string, b: string): string {
  return `CASE WHEN 'adult' IN (${a}, ${b}) THEN 'adult'
               WHEN 'suggestive' IN (${a}, ${b}) THEN 'suggestive'
               ELSE ${a} END`;
}
