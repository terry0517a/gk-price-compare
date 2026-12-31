// 一件商品最後該放哪一區：把「品名關鍵字」「看圖分數」「人工分級」「同款在別家的分級」合起來判定。
// 純邏輯，不碰資料庫；讀寫在 lib/db/client.ts，看圖的規則在 lib/image-review.ts。
import { detectRating, type ContentRating } from "./matching";
import { productKind } from "./product-kind";
import { parseScores, rateImage, stricterRating, type ImageRating, type ImageScores } from "./image-review";

// 兒童外觀的角色。看圖模型對公仔照片常認不出年齡（實測伊莉雅、蜜莉姆多半沒有 loli／child 標籤），
// 所以品名也算一個訊號。只有圖片同時達到性感系以上才會起作用，普通的阿尼亞、禰豆子公仔不受影響。
const CHILD_CHARACTERS =
  /伊莉雅|伊利亞|伊利雅|美遊|克洛伊·馮|米利姆|蜜莉姆|米莉姆|娜娜奇|法普塔|法僕塔|洛琪希|康娜|忍野忍|納西妲|草神|(?<!可)可莉|早柚|迪奧娜|七七|瑤瑤|派蒙|白露|藿藿|德莉傻|德麗莎|禰豆子|彌豆子|阿尼亞|安妮亞|灰原哀|芙蘭朵|蕾米莉亞|木之本櫻|百變小櫻|惠惠|小奈|幼年|幼女|幼兒|幼童|小女孩|兒童|(?<!暴走)蘿莉(?!控)/;
// 上面排除的「蘿莉控」是工作室名、「暴走蘿莉」是英雄聯盟的吉茵珂絲、「可可莉克」是無期迷途的成年角色；灰原哀恢復成大人的模樣（宮野志保／雪莉）也不算
const GROWN_UP = /宮野志保|雪莉/;

export function isChildCharacter(name: string): boolean {
  return CHILD_CHARACTERS.test(name) && !GROWN_UP.test(name);
}

// 店家自己寫明是 R18／可脫的。只取沒有歧義的寫法：「裸足」這類會被 detectRating 判 18+，但不足以當成不收錄的理由
const EXPLICIT_NAME = /r-?18|18\+|18禁|十八禁|色色|可月?[脫脱兌]/i;

/**
 * 品名本身就寫明是「兒童角色的成人向商品」。有圖的話 rateImage 一定判不收錄；
 * 這個函式讓沒有圖、或還沒輪到看圖的商品也照同一條規則處理（寫入時與每晚整理都會檢查）
 */
export function isExplicitChildName(name: string): boolean {
  return isChildCharacter(name) && EXPLICIT_NAME.test(name);
}

/** 看圖結果＋品名裡的兒童角色訊號。存進 image_rating 的就是這個值 */
export function rateListingImage(name: string, scores: ImageScores): ImageRating {
  return rateImage(scores, { childCharacter: isChildCharacter(name), explicitName: EXPLICIT_NAME.test(name) });
}

// 配對分數到這裡才當成「同一件商品」來共用分級
export const SAME_ITEM_SCORE = 0.85;

// 框畫類：同一家工作室、同一個角色的不同畫作，品名只差《》裡的標題，配對分數一樣很高（《泳池明日香》和《碎片明日香》）。
// 標題不同就不是同一張圖，不能共用分級
function sharesRating(a: string, b: string): boolean {
  if (productKind(a) !== "decor" && productKind(b) !== "decor") return true;
  const title = (name: string) => /《([^》]+)》/.exec(name)?.[1].replace(/\s+/g, "").toLowerCase();
  const [x, y] = [title(a), title(b)];
  return !x || !y || x === y;
}

export interface RerateRow {
  id: number;
  name: string;
  contentRating: ContentRating;
  ratingSource: string;
  reviewStatus: string;
  imageRating: ImageRating | null;
  imageScores: string | null;
}

export interface RatingPair {
  a: number;
  b: number;
}

export interface RerateChange {
  id: number;
  previousRating: ContentRating;
  previousImageRating: ImageRating | null;
  rating: ContentRating;
  imageRating: ImageRating | null;
  // 要從公開（或待審）改成隱藏
  hide: boolean;
}

const LEVEL: Record<ImageRating, number> = { general: 0, suggestive: 1, adult: 2, blocked: 3 };

function strictest(a: ImageRating, b: ImageRating | null): ImageRating {
  return b !== null && LEVEL[b] > LEVEL[a] ? b : a;
}

const isManual = (row: RerateRow) => row.ratingSource === "manual";
// 人工下架的（manual 而且不是公開中）：分級與狀態都不動
const isTakenDown = (row: RerateRow) => isManual(row) && row.reviewStatus !== "approved";

// 這張圖自己的結果，從分數重算；沒有分數（圖片不存在、還沒看）就是 null
function ownImageRating(row: RerateRow): ImageRating | null {
  const parsed = parseScores(row.imageScores);
  if (parsed) return rateListingImage(row.name, parsed.scores);
  // 沒有圖可看時，品名寫明的一樣不收錄
  return isExplicitChildName(row.name) ? "blocked" : null;
}

// 這件商品「自己」該有的等級，不含同款帶來的影響——這樣一層一層往外傳才不會沒完沒了。
// 人工分級的以人工為底；但如果那個分級其實是上次由同款帶高的（image_rating 比自己的圖還嚴），就不能再往外傳
function ownLevel(row: RerateRow, image: ImageRating | null): ImageRating {
  if (!isManual(row)) return strictest(detectRating(row.name), image);
  const raised = image !== null && row.imageRating !== null && LEVEL[row.imageRating] > LEVEL[image];
  return strictest(raised ? "general" : row.contentRating, image);
}

/**
 * 重算分級，只回傳有變動的。
 * 同款（pairs）取最嚴格者：只傳一層、不遞移；人工分級的只會升、不會降，也不會被自動隱藏。
 * 同款帶來的分級也寫進 image_rating：每晚整理與重抓都是用「品名＋image_rating」重算，不記下來隔天就被還原。
 * 原始的看圖結果永遠可以從 image_scores 重算回來。
 * raiseOnly：每晚用，只處理要變嚴的（輸入只有部分商品時，不能據以放寬）。
 */
export function computeRerates(
  rows: RerateRow[],
  pairs: RatingPair[],
  options: { raiseOnly?: boolean } = {},
): RerateChange[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const image = new Map(rows.map((row) => [row.id, ownImageRating(row)]));
  const own = new Map(rows.map((row) => [row.id, ownLevel(row, image.get(row.id)!)]));

  const fromSame = new Map<number, ImageRating>();
  const raise = (id: number, level: ImageRating) => fromSame.set(id, strictest(fromSame.get(id) ?? "general", level));
  for (const { a, b } of pairs) {
    const [x, y] = [byId.get(a), byId.get(b)];
    if (!x || !y || !sharesRating(x.name, y.name)) continue;
    raise(a, own.get(b)!);
    raise(b, own.get(a)!);
  }

  const changes: RerateChange[] = [];
  for (const row of rows) {
    if (isTakenDown(row)) continue;
    const mine = own.get(row.id)!;
    const shared = fromSame.get(row.id) ?? "general";
    // 沒有分數可重算的，保留原本記的結果
    let imageRating = image.get(row.id) ?? row.imageRating;
    if (LEVEL[shared] > LEVEL[mine]) imageRating = strictest(imageRating ?? "general", shared);
    const base = isManual(row) ? row.contentRating : detectRating(row.name);
    let rating = stricterRating(base, imageRating);
    if (options.raiseOnly) {
      rating = stricterRating(row.contentRating, rating);
      imageRating = row.imageRating === null ? imageRating : strictest(row.imageRating, imageRating);
    }
    const hide = imageRating === "blocked" && !isManual(row) && row.reviewStatus !== "hidden";
    if (rating === row.contentRating && imageRating === row.imageRating && !hide) continue;
    changes.push({
      id: row.id,
      previousRating: row.contentRating,
      previousImageRating: row.imageRating,
      rating,
      imageRating,
      hide,
    });
  }
  return changes;
}
