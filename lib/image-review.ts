// 看圖審核的判定規則（純邏輯，不含模型與網路）。
// 模型是開源的動漫圖片標籤器 WD ViT Tagger v3：對一張圖輸出四個分級分數
// （general／sensitive／questionable／explicit）與上萬個內容標籤的機率。
// 實際跑模型的是 scripts/review-images.ts；這裡只負責把分數換成本站的三級分級。
// 品名的訊號（兒童角色、R18 字樣）在 lib/rerate.ts。
import type { ContentRating } from "./matching";

// 看圖結果比三級分級多一種：blocked＝兒童外觀的成人圖，不收錄（自動隱藏）。
// 只會出現在 listings.image_rating，content_rating 永遠是三級之一
export type ImageRating = ContentRating | "blocked";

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
// 出現就至少是性感系的標籤：內衣、泳裝
export const CLOTHING_TAGS = ["underwear", "panties", "bra", "lingerie", "swimsuit", "bikini"];

// 存進資料庫的標籤：判定用的＋供日後調整規則的。改了這份清單就要把 SCORES_VERSION 加一，
// 既有商品才會排進佇列用新標籤重看一次（selectImageReviewQueue）
export const SCORES_VERSION = 2;
export const KEPT_TAGS = [
  ...ADULT_TAGS, ...CLOTHING_TAGS, "nude", "topless", "censored",
  // 版本 2（2026-12-30）：男女、年齡外觀、遮蔽方式
  "1boy", "1girl", "male_focus", "topless_male", "pectorals", "muscular_male", "breasts",
  "loli", "child", "shota", "aged_down", "flat_chest", "petite", "oppai_loli",
  "pantyshot", "upskirt", "covered_nipples", "see-through", "mosaic_censoring", "bar_censor", "tentacles",
];

// 門檻是拿 984 件已知分級的商品實測後定的（2026-12）：
// - 公開的一般商品 97% 的「questionable＋explicit」低於 0.06
// - 0.07 以上的實際看圖幾乎都是內衣、泳裝、半裸等級
// 寧可把普通商品多放幾件進性感系專區（訪客仍看得到），也不要讓裸露圖留在一般區
export const SUGGESTIVE_RISK = 0.07;
export const ADULT_EXPLICIT = 0.3;
export const ADULT_TAG = 0.5;
export const CLOTHING_TAG = 0.5;
// 已經到性感系的圖，再符合任一項就是 18+（店家自己打碼的裸體、近全裸）。
// 只在風險夠高時才算：一般區的 censored 幾乎都是誤認（耿鬼、大空翼、NBA 畫框）
export const ADULT_EXPLICIT_WHEN_RISKY = 0.15;

// 男性角色裸上身（浩克、索隆）也會有 nipples 標籤，那不是 18+
const MALE = 0.8;
const NOT_FEMALE = 0.3;
// 但整體風險高的（情色向的男性商品）仍照 18+ 處理
export const MALE_EXEMPT_RISK = 0.3;

// 兒童外觀。標籤本身就很少出現，所以門檻比其他標籤低
export const CHILDLIKE_LOLI = 0.25;
export const CHILDLIKE_CHILD = 0.3;
// 兒童外觀的圖用更嚴的線：這些分數在一般商品上不算什麼，在兒童角色上就是性感造型
export const CHILDLIKE_RISK = 0.05;
export const CHILDLIKE_TAG = 0.25;
export const CHILDLIKE_SEE_THROUGH = 0.15;
export const CHILDLIKE_BLOCK_RISK = 0.3;
// 模型認為「普通圖」的分數到這裡、風險又不高，就是正常的兒童公仔（波妞、小梅、可莉的裙襬常被標成內衣），不受影響。
// 實測正常的都在 0.14 以上，性感造型的都在 0.09 以下
export const CHILDLIKE_NORMAL = 0.12;

// 四捨五入到存檔的精度：0.059＋0.011 用浮點數加會是 0.0699999，剛好在門檻上的會被漏掉
const riskOf = (scores: ImageScores) => Math.round((scores.questionable + scores.explicit) * 1000) / 1000;

function isMaleTorso(scores: ImageScores): boolean {
  const { tags } = scores;
  if (riskOf(scores) >= MALE_EXEMPT_RISK) return false;
  const male = Math.max(tags["male_focus"] ?? 0, tags["1boy"] ?? 0);
  return male >= MALE && (tags["1girl"] ?? 0) < NOT_FEMALE && (tags["breasts"] ?? 0) < NOT_FEMALE;
}

function rateByContent(scores: ImageScores): ContentRating {
  const { tags, explicit } = scores;
  const has = (names: string[], min: number) => names.some((t) => (tags[t] ?? 0) >= min);
  const risk = riskOf(scores);
  // 舊版分數沒有男女標籤，isMaleTorso 一定是 false：重看之前維持原本較嚴的判定
  const adultTags = isMaleTorso(scores) ? ADULT_TAGS.filter((t) => t !== "nipples") : ADULT_TAGS;

  if (explicit >= ADULT_EXPLICIT || has(adultTags, ADULT_TAG)) return "adult";
  if (risk >= SUGGESTIVE_RISK) {
    return explicit >= ADULT_EXPLICIT_WHEN_RISKY || has(["nude", "censored"], ADULT_TAG) ? "adult" : "suggestive";
  }
  return has([...CLOTHING_TAGS, "nude"], CLOTHING_TAG) ? "suggestive" : "general";
}

export function looksChildlike(tags: Record<string, number>): boolean {
  return Math.max(tags["loli"] ?? 0, tags["oppai_loli"] ?? 0, tags["shota"] ?? 0) >= CHILDLIKE_LOLI ||
    (tags["child"] ?? 0) >= CHILDLIKE_CHILD;
}

/**
 * childCharacter：品名是兒童角色（模型常認不出公仔的年齡）。
 * explicitName：品名寫明 R18／可脫——圖片再乾淨，商品本身也是成人向。
 */
export function rateImage(
  scores: ImageScores,
  name: { childCharacter?: boolean; explicitName?: boolean } = {},
): ImageRating {
  const rating = rateByContent(scores);
  if (!name.childCharacter && !looksChildlike(scores.tags)) return rating;

  const risk = riskOf(scores);
  if (rating === "adult" || name.explicitName || risk >= CHILDLIKE_BLOCK_RISK) return "blocked";
  if (scores.general >= CHILDLIKE_NORMAL && risk < SUGGESTIVE_RISK) return "general";
  const revealing =
    (scores.tags["see-through"] ?? 0) >= CHILDLIKE_SEE_THROUGH ||
    ["underwear", "panties", "bra", "lingerie", "topless", "nude", "covered_nipples"]
      .some((t) => (scores.tags[t] ?? 0) >= CHILDLIKE_TAG);
  return rating === "suggestive" || risk >= CHILDLIKE_RISK || revealing ? "adult" : "general";
}

// ── 存進 listings.image_scores 的格式 ──────────────────────────────
// {"v":2,"r":[general,sensitive,questionable,explicit],"t":{標籤:分數}}；沒有 v 的是版本 1。
// 看圖失敗時會多出 fail／failUrl（markImageReviewFailed）

export function serializeScores(scores: ImageScores): string {
  const tags = Object.fromEntries(
    Object.entries(scores.tags).filter(([, v]) => v >= 0.1).map(([t, v]) => [t, Number(v.toFixed(2))]),
  );
  const r = [scores.general, scores.sensitive, scores.questionable, scores.explicit].map((v) => Number(v.toFixed(3)));
  return JSON.stringify({ v: SCORES_VERSION, r, t: tags });
}

export function parseScores(json: string | null): { version: number; scores: ImageScores } | null {
  if (!json) return null;
  try {
    const { v, r, t } = JSON.parse(json) as { v?: number; r?: number[]; t?: Record<string, number> };
    if (!Array.isArray(r) || r.length < 4) return null;
    const [general, sensitive, questionable, explicit] = r;
    return { version: v ?? 1, scores: { general, sensitive, questionable, explicit, tags: t ?? {} } };
  } catch {
    return null;
  }
}

const RANK: Record<ContentRating, number> = { general: 0, suggestive: 1, adult: 2 };

// 名稱關鍵字與看圖結果取較嚴格的那個：圖片乾淨不會讓名稱寫明 R18 的商品降級。
// blocked 的商品本來就隱藏；萬一是站長人工放行的，至少要在 18+
export function stricterRating(a: ContentRating, b: ImageRating | null | undefined): ContentRating {
  const other = b === "blocked" ? "adult" : b;
  return other && RANK[other] > RANK[a] ? other : a;
}

// 同一件事的 SQL 版本（a、b 是欄位或參數的 SQL 片段；b 可為 NULL 或 blocked）
export function stricterRatingSql(a: string, b: string): string {
  return `CASE WHEN 'adult' IN (${a}, ${b}) OR 'blocked' IN (${b}) THEN 'adult'
               WHEN 'suggestive' IN (${a}, ${b}) THEN 'suggestive'
               ELSE ${a} END`;
}
