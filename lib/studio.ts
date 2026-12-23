import { detectSeries } from "./matching";
import { displayName } from "./display-name";

// 工作室信譽制：GK 商品名幾乎都帶工作室，而工作室的內容風格高度一致。
// 把「人工看過的結果」累積成工作室層級的判斷，之後同工作室的新商品就能自動放行，
// 讓人工審核量不隨商品數線性成長（全量回填會有數萬件）。

// 行銷結尾詞：出現在工作室名之後，比對前要先剝掉
const TRAILING_NOISE = /\s*(正版授權|正版|授權|限定|限量|現貨|預購|含運)\s*$/g;

// 常見的西方工作室第二字：遇到就併成兩字詞（Queen Studios、Hot Toys…）
const WESTERN_SUFFIX = new Set(["studio", "studios", "toys", "collectibles", "art"]);

// 開頭字詞若是這些（物流、付款等賣場用語），不是工作室
const NOT_STUDIO = new Set([
  "海外發貨",
  "國內發貨",
  "補款",
  "尾款",
  "訂金",
  "運費",
  "加購",
  "贈品",
  "現貨區",
  "預購區",
  // 2026-12-20：《預購》、〘 預購 〙 這類括號沒被剝掉時，「預購」「正版授權」曾被當成工作室（擋住約 3,800 件）
  "預購",
  "現貨",
  "代購",
  "正版授權",
  "正版",
  "授權",
  "限量預購",
  "GK預購",
  "PVC預購",
]);

// 商品名四種寫法（依可靠度排序）：
//   1「…真希 [BBA Studio]」            方括號
//   2「…佐助 X 忍工作室 正版授權」      X 形式（後面可能跟行銷詞）
//   3「【預購】Showhand 魯夫 …」        開頭即工作室（玩具給庫慣例）
//   4「Queen Studios INART …」          開頭西方品牌（兩字一組）
export function extractStudio(name: string): string | null {
  const bracket = name.match(/\[([^\]]{2,20})\]/);
  if (bracket) return clean(bracket[1]);

  // 去掉【…】前綴、開頭的 (含運)(現貨) 等附註、結尾行銷詞後再找工作室
  // displayName 先剝掉各家開頭的狀態括號（【…】〘…〙《預購》）與結尾日期碼
  const body = displayName(name)
    .replace(/【[^】]*】/g, " ")
    .replace(TRAILING_NOISE, "")
    .replace(/^[\s]*(?:[(（][^)）]{0,10}[)）][\s]*)+/, "")
    .trim();

  // X 前可能緊接書名號或括號（『素塵』X ACY-Studio），但不可是字母（MAX系列）
  const xForm = body.match(/(?:^|[\s』》」）)\]])[Xx×✕]\s+([^\s[\]]{2,20})(?:\s|$)/);
  if (xForm) return clean(xForm[1]);

  // 開頭字詞：作品名不算工作室（「海賊王 四檔魯夫」的海賊王不是工作室）
  // 工作室名後面可能直接接書名號（巴洛克《禮服露西》），需一併斷開
  const tokens = body.split(/[\s《》『』「」【】]+/).filter(Boolean);
  const first = tokens[0];
  if (!first || first.length < 2 || first.length > 20) return null;
  if (detectSeries(first) || NOT_STUDIO.has(first)) return null;
  // 純數字、比例、純符號不算
  if (/^[\d/.．·、，,-]+$/.test(first)) return null;

  const second = tokens[1];
  if (second && WESTERN_SUFFIX.has(second.toLowerCase())) {
    return clean(`${first} ${second}`);
  }
  return clean(first);
}

function clean(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

// 同一家工作室常被寫成不同大小寫／空白；比對與歸戶一律用這個鍵
// 「星空」「星空工作室」「星空 Studio」是同一家：去掉結尾的 工作室／studio(s)／社 再比
export function studioKey(raw: string): string {
  const key = raw.trim().replace(/\s+/g, " ").toLowerCase();
  const base = key.replace(/[\s-]*(工作室|studios?|社)$/, "").trim();
  return base.length >= 2 ? base : key;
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
