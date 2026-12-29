// 商品種類：公仔（預設列表）與「框畫・周邊」（裝飾畫、卡磚、冰箱貼等平面或小物）。
// 用品名判斷：各店都把種類寫在品名裡（【框畫預購】…裝飾畫、【公仔周邊…】）。
// 這個字串同時給 PostgreSQL 的 ~ 運算子用，所以只能放單純的字詞與 |
export const DECOR_PATTERN =
  "框畫|裝飾畫|卡磚|掛畫|燈帶畫|版畫|透明畫|立體畫|冰箱貼|公仔周邊|周邊商品|週邊商品|滑鼠墊|地毯|午睡毯|鑰匙圈|吊飾";

export type ProductKind = "figure" | "decor";

const DECOR_RE = new RegExp(DECOR_PATTERN);

export function productKind(name: string): ProductKind {
  return DECOR_RE.test(name) ? "decor" : "figure";
}
