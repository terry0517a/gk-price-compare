// 同款判定：兩家店的兩個商品名，說的是不是同一件東西。
// 做法是先把商品名拆開——工作室、作品名、第幾彈、比例、畫名各自一欄，剩下的才是「品名本體」——
// 該相同的欄位有衝突就直接否決，再看品名本體「各自多出來、對方沒有」的字有多少。
// 只比整串字的相似度行不通：同一件商品各店的前後綴不同（海賊王／航海王、日期碼、比例、行銷詞），
// 而同系列的兩件不同商品又往往只差兩三個字（第十彈布留／第十一彈倫巴）。
import { productKind, type ProductKind } from "./product-kind";
import { splitStudio, studioIds, withStudioAliases } from "./studio";
import { WORK_GROUPS, WORK_TITLES } from "./work-titles";

export interface ProductKey {
  kind: ProductKind;
  // 工作室識別字；空的代表品名裡沒寫
  studios: string[];
  // 含中英文別名，和另一件的 studios 有交集就是同一家
  studioAliases: Set<string>;
  // 整串品名（收斂寫法後、去空白），用來在「一邊沒寫工作室」時找另一邊的工作室名
  text: string;
  // 品名本體：每段是一串中文或一個英數字詞
  segments: string[];
  // 第幾彈／系列幾號
  orders: Set<string>;
  // 「耿鬼2.0」的 2.0
  versions: Set<string>;
  scales: Set<string>;
  // 「人造人17號」的 17
  numbers: Set<string>;
  // 《畫名》
  title: string | null;
  // 寫到的作品（WORK_GROUPS 的行號）
  works: Set<number>;
  // 框畫周邊的品項：裝飾畫、卡片、冰箱貼、毯墊
  decorTypes: Set<string>;
  // 品名本體裡有「A & B」「A 與 B」「A vs B」
  joined: boolean;
  // 單賣的配件（地台、替換頭雕…），不是公仔本體
  accessory: boolean;
}

// 各店用字不同但意思一樣的寫法
const SPELLINGS: [RegExp, string][] = [
  [/蕾潔|雷塞|蕾賽|蕾澤|reze/g, "蕾塞"],
  [/芙麗蓮|芙利蓮/g, "芙莉蓮"],
  [/安妮亞|阿尼雅|阿妮亞/g, "阿尼亞"],
  [/米卡莎/g, "三笠"],
  [/瑪琪瑪|真紀真/g, "瑪奇瑪"],
  [/路飛/g, "魯夫"],
  [/佐羅(?!力)/g, "索隆"],
  [/綾波麗/g, "綾波零"],
  [/費倫/g, "菲倫"],
  [/卓洛/g, "索隆"],
  [/超級塞亞人|超級賽亞人|超賽/g, "超賽"],
  [/[兩両]面宿[儺傩]/g, "宿儺"],
  [/波雅[·・.\s]*漢考克|漢考克/g, "女帝"],
  [/羅羅諾亞|羅羅亞/g, ""],
  [/型態/g, "形態"],
  [/周年/g, "週年"],
  [/[茵因]{1,2}[犬狗]/g, "茵茵狗"],
  [/家居/g, "居家"],
  [/無限城[編篇]/g, "無限城篇"],
];
const CHAR_MAP: Record<string, string> = {
  沢: "澤", 殭: "僵", 鑒: "鑑", 乾: "干", 祢: "禰", 髮: "發", 採: "采", 両: "兩", 啓: "啟", 殻: "殼", 臺: "台", 鍊: "鏈", 煉: "鏈", 麽: "麼", 爲: "為", 僞: "偽", 裏: "裡", 綫: "線", 衆: "眾",
  龙: "龍", 发: "發", 财: "財", 蓝: "藍", 红: "紅", 战: "戰", 灵: "靈", 猫: "貓", 梦: "夢", 国: "國", 樱: "櫻", 剑: "劍",
  劍: "劍", 剣: "劍", 双: "雙", 队: "隊", 长: "長", 马: "馬", 鸟: "鳥", 凤: "鳳", 盗: "盜", 着: "著", 彫: "雕", 鵰: "雕",
  淩: "凌", 銹: "鏽", 冲: "沖", 衝: "沖", 恒: "恆", 彦: "彥", 静: "靜", 荆: "荊", 髪: "發", 妳: "你", 祕: "秘", 喫: "吃",
  迴: "回", 溼: "濕", 涌: "湧", 姐: "姊", 穀: "谷", 係: "系", 菸: "煙", 份: "分", 訂: "定", 佈: "布", 制: "製", 麵: "面",
};

const CJK_DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function toNumber(raw: string): string {
  if (/^\d+$/.test(raw)) return String(Number(raw));
  let total = 0;
  let digit = 0;
  for (const ch of raw) {
    if (ch === "百") [total, digit] = [total + (digit || 1) * 100, 0];
    else if (ch === "十") [total, digit] = [total + (digit || 1) * 10, 0];
    else digit = CJK_DIGITS[ch] ?? 0;
  }
  return String(total + digit);
}

// 收斂寫法：全形轉半形、小寫、異體字與常見譯名
export function foldName(name: string): string {
  let s = name.normalize("NFKC").toLowerCase();
  s = s.replace(/[\u3400-\u9fff]/g, (ch) => CHAR_MAP[ch] ?? ch);
  for (const [pattern, to] of SPELLINGS) s = s.replace(pattern, to);
  return s;
}

// 不影響「是不是同一件」的描述詞：店家有寫沒寫都可能是同一件商品
const FILLER = new RegExp(
  foldName([
    "gk猩球", "蒐藏(?:級)?雕像", "收藏(?:級)?雕像", "收藏級", "典藏級", "蒐藏", "雕像", "公仔周邊", "公仔", "手辦", "擺件", "雕塑", "模型",
    "正版授權商品", "正版授權", "官方授權", "正版", "授權", "原創作品", "原創", "vtuber", "預訂", "預購", "現貨", "首批到貨", "再版", "補款", "限時優惠中?", "限時", "優惠價?",
    "[雙多兩三四五六單](?:種)?(?:版本|配色|比例|款式|色版|頭雕|形態|表情)", "[兩三四五六]款(?:一套|可選)?", "普通版|豪華版|標準版|基礎版|典藏版",
    "全球限量\\d*體?", "真實限量\\d*體?", "限量\\d*體?", "\\d+體", "海外", "可動人偶", "可動", "可脫", "可亮燈", "帶燈", "發光", "不含人物", "含運",
    "動漫周邊", "動漫藝術", "動漫", "二次元", "遊戲", "同人", "周邊", "週邊", "裝飾畫", "立體畫", "掛畫", "框畫", "版畫", "冰箱貼", "壓克力", "亞克力", "鐳射", "卡磚", "透明卡", "燈帶畫", "創意畫", "超大", "高清", "超清", "壁畫",
    "共鳴", "系列", "人物", "主題", "作品", "工作室", "夢幻聯動", "場景", "桌面", "桌擺件?", "圖鑑", "比例", "主角團", "補全計畫?", "補全",
    "ver\\.?\\d*", "studios?", "wcf", "pop up parade", "popmax", "pop", "gk", "pvc", "figma", "statue", "scale", "regular price", "\\d+k(?![a-z])", "sd(?![a-z])", "vol\\.?", "no\\.?(?![a-z])",
  ].join("|")),
  "g",
);
const ACCESSORY = /地台|地臺|替換|替換頭|頭雕配件|配件包|補件|展示盒|防塵罩|展示櫃|支架|底座(?!款)|武器配件|手型/;

const WORK_OF: Map<string, number> = new Map(WORK_GROUPS.flatMap((g, i) => g.map((t) => [foldName(t), i] as [string, number])));
const WORK_RE = new RegExp(
  WORK_TITLES.map(foldName).map((t) => {
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 英文作品名要是完整的字（dc 不能吃掉 dcx）
    return `${/^[a-z0-9]/.test(t) ? "(?<![a-z0-9])" : ""}${escaped}${/[a-z0-9]$/.test(t) ? "(?![a-z0-9])" : ""}`;
  }).join("|"),
  "g",
);

const NUM = "(\\d{1,3}|[零〇一二三四五六七八九十百]{1,4})";
const ORDER_RE = new RegExp(`第?\\s*${NUM}\\s*(?:[-~&+和、至]|到)?\\s*(?:第?\\s*${NUM})?\\s*[彈弾]|第\\s*${NUM}\\s*[款號作集波章件]|(?:no\\.?|vol\\.?|#|系列|共鳴|ep\\.?)\\s*(\\d{1,3})(?![\\d.])`, "g");

export function parseProduct(name: string): ProductKey {
  const kind = productKind(name);
  const { studio, product } = splitStudio(name);
  const studios = studio ? studioIds(studio) : [];
  let s = ` ${foldName(product).replace(/[・·•]/g, " ")} `;
  const orders = new Set<string>();
  const versions = new Set<string>();
  const scales = new Set<string>();
  const numbers = new Set<string>();

  const loose = new Set<string>();
  // 黑白畫映的英文名 B&W 和貨號（MNSC-008A、BWMN-078）只有部分店家會寫
  s = s.replace(/(?<![a-z])b\s*&\s*w(?![a-z])/g, " ");
  if (kind === "decor") s = s.replace(/(?<![a-z])[a-z]{3,5}-\d{3}[a-z]?(?![a-z\d])/g, " ");
  // 日期碼（260820、2026/03/10截單）先拿掉，免得被當成編號
  s = s.replace(/(?<!\d)2[4-7][01]\d[0-3]\d(?!\d)/g, " ").replace(/20\d\d\/\d+\/\d+\S*/g, " ");
  s = s.replace(/\d+(?:\.\d+)?\s*(?:cm|mm|公分|英寸|英吋|寸|吋)/g, " ");
  const title = /《([^》]{1,40})》/.exec(s)?.[1] ?? null;
  s = s.replace(/(?<!\d)1\s*[/:比]\s*(\d{1,2})(?!\d)/g, (_, n) => (scales.add(n), " "));
  s = s.replace(/(?<![\d.])(\d{1,2}\.\d)(?![\d.])/g, (_, n) => (versions.add(n), " "));
  s = s.replace(/(?<![a-z])ver\.?\s*(\d)(?![\d.])/g, (_, n) => (versions.add(`${n}.0`), " "));
  s = s.replace(ORDER_RE, (_, a, b, c, d) => {
    for (const n of [a, b, c, d]) if (n) orders.add(toNumber(n));
    return " ";
  });
  s = s.replace(/(\d{1,3}|[十]?[一二三四五六七八九十])號/g, (_, n) => (numbers.add(toNumber(n)), " 號"));
  const accessory = ACCESSORY.test(s);
  const joined = /[&+、×]|與|和(?!服|泉|風|之)|(?<![a-z])(?:vs|cp)(?![a-z])/.test(s.replace(/\([^)]*\)/g, " "));
  const works = new Set<number>();
  const withoutWorks = s.replace(WORK_RE, (t) => (works.add(WORK_OF.get(t)!), " "));
  // 整個品名就是作品名（「天空之城」「美少女戰士」）時不能拿掉，否則什麼都不剩
  const hasBody = /[a-z0-9\u3040-\u30ff\u3400-\u9fff]{1,}/.test(withoutWorks.replace(FILLER, " ").replace(/\d+/g, " "));
  s = (hasBody ? withoutWorks : s).replace(FILLER, " ").replace(/[與和的之](?=[^\u3400-\u9fff]|$)|(?<=[\u3400-\u9fff])[與和](?!服|泉|風|之)(?=[\u3400-\u9fff])/g, " ");
  // 剩下的獨立短數字多半也是系列編號（「典藏系列01」「抽象 002」）
  s = s.replace(/(?<![\da-z.])0*(\d{1,3})(?![\da-z.%\u3040-\u30ff\u3400-\u9fff])/g, (_, n) => (orders.size === 0 ? loose.add(n) : 0, " "));
  for (const n of loose) orders.add(n);

  const segments = s.match(/[a-z0-9][a-z0-9.'’-]*|[\u3040-\u30ff\u3400-\u9fff々]+/g) ?? [];
  return {
    kind,
    studios,
    studioAliases: new Set([...withStudioAliases(studios), ...studioSpans(studio, product)]),
    text: foldName(name).replace(/[\s.·-]+/g, ""),
    // C.C. 與 CC、JK.Scene 與 JKScene 是同一個詞
    segments: segments.map((x) => x.replace(/[.'’]|^-+|-+$/g, "")).filter(Boolean),
    orders,
    versions,
    scales,
    numbers,
    title: title === null ? null : foldName(title).replace(WORK_RE, " ").replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]/g, "") || null,
    accessory,
    works,
    decorTypes: decorTypesOf(name),
    joined,
  };
}

// 「Silver Fox 小童磨」只認出 Silver、「Fix cast FC」整串當成一家：英文工作室名從哪裡斷，各店寫法不同。
// 把往後多接一兩個英文字、往前少一個字的說法也列為別名，另一家寫的若剛好是其中之一就是同一家
const GENERIC_WORD = /^(?:creations?|company|collectibles|toys|arts?|st|society|workshop|design)$/;

function studioSpans(studio: string | null, product: string): string[] {
  const words = studio ? foldName(studio).replace(/studios?/g, " ").trim() : "";
  if (!/^[a-z0-9][a-z0-9.'\- ]*$/.test(words)) return [];
  const own = words.split(/[\s.-]+/).filter(Boolean);
  const next = /^\s*((?:[a-z][a-z0-9]*[\s-]*){1,2})(?=[^a-z0-9]|$)/.exec(foldName(product))?.[1].split(/[\s-]+/).filter(Boolean) ?? [];
  const spans: string[] = [];
  for (let n = 1; n < own.length; n++) spans.push(own.slice(0, n).join(""), own.slice(n).join(""));
  if (own.length > 1 && GENERIC_WORD.test(own[own.length - 1])) spans.push(own.slice(0, -1).join(""));
  for (let n = 1; n <= next.length; n++) spans.push([...own, ...next.slice(0, n)].join(""));
  return spans.filter((x) => x.length >= 5 && !GENERIC_WORD.test(x));
}

const DECOR_TYPES: [string, RegExp][] = [
  ["painting", /裝飾畫|掛畫|框畫(?!預購|工作室)|立體畫|版畫|燈帶畫|透明畫|壁畫|裱畫/],
  ["card", /卡磚|透明卡|鐳射卡|收藏卡/],
  ["magnet", /冰箱貼/],
  ["mat", /地毯|午睡毯|滑鼠墊|掛毯/],
];

function decorTypesOf(name: string): Set<string> {
  return new Set(DECOR_TYPES.filter(([, re]) => re.test(name)).map(([type]) => type));
}

// 英數字詞一個字母不如一個中文字有份量
const isLatin = (seg: string) => /^[a-z0-9]/.test(seg);
const weight = (seg: string) => (isLatin(seg) ? Math.min(3, Math.max(1, seg.length / 2)) : seg.length);
const total = (segs: string[]) => segs.reduce((n, x) => n + weight(x), 0);

export interface Overlap {
  // 兩邊共有的片段
  shared: string[];
  sharedWeight: number;
  // 各自多出來、對方沒有的
  extraA: string[];
  extraB: string[];
}

// 反覆找出最長的共同片段（至少兩個字）拿掉；最後剩下的單字若兩邊剛好一樣也算
export function overlap(a: string[], b: string[]): Overlap {
  let restA = [...a];
  let restB = [...b];
  const shared: string[] = [];
  const cut = (segs: string[], index: number, start: number, length: number): string[] => {
    const seg = segs[index];
    return [...segs.slice(0, index), seg.slice(0, start), seg.slice(start + length), ...segs.slice(index + 1)].filter(Boolean);
  };
  for (;;) {
    let best: { i: number; j: number; si: number; sj: number; len: number } | null = null;
    for (let i = 0; i < restA.length; i++) {
      for (let j = 0; j < restB.length; j++) {
        const x = restA[i];
        const y = restB[j];
        if (x === y) {
          if (!best || x.length > best.len) best = { i, j, si: 0, sj: 0, len: x.length };
          continue;
        }
        if (isLatin(x) || isLatin(y)) continue;
        for (let si = 0; si < x.length; si++) {
          for (let sj = 0; sj < y.length; sj++) {
            let len = 0;
            while (si + len < x.length && sj + len < y.length && x[si + len] === y[sj + len]) len++;
            if (len >= 2 && (!best || len > best.len)) best = { i, j, si, sj, len };
          }
        }
      }
    }
    if (!best) break;
    shared.push(restA[best.i].slice(best.si, best.si + best.len));
    restA = cut(restA, best.i, best.si, best.len);
    restB = cut(restB, best.j, best.sj, best.len);
  }
  return { shared, sharedWeight: total(shared), extraA: restA, extraB: restB };
}

const bare = (seg: string) => seg.replace(/[.'’-]/g, "");

// 比品名本體。兩種「多出來的字」不算數：留在品名裡的工作室名（或它的一部分），
// 以及同一個詞在自己品名裡寫了兩次（「海邊濕身蕾塞 鏈鋸人 蕾塞」）
export function compareProducts(a: ProductKey, b: ProductKey): Overlap {
  const without = (own: ProductKey, other: ProductKey) => {
    const rest = own.segments.filter((seg) => {
      const s = bare(seg);
      // 單一個字的工作室（夯、發）只在另一件明確標成工作室時才拿掉
      if (s.length < 2) return own.studios.length > 0 || !other.studios.includes(s);
      return !(isLatin(seg) ? [...own.studios, ...other.studios].some((id) => isLatin(id) && id.includes(s)) : other.studioAliases.has(s));
    });
    return rest.length ? rest : own.segments;
  };
  const o = overlap(without(a, b), without(b, a));
  const repeated = (seg: string) => seg.length >= 2 && o.shared.some((x) => (isLatin(seg) ? x === seg : x.includes(seg)));
  return { ...o, extraA: o.extraA.filter((x) => !repeated(x)), extraB: o.extraB.filter((x) => !repeated(x)) };
}

export type StudioRelation = "same" | "unknown" | "different";

export function studioRelation(a: ProductKey, b: ProductKey): StudioRelation {
  if (a.studios.length && b.studios.length) {
    return a.studios.some((s) => b.studioAliases.has(s)) || b.studios.some((s) => a.studioAliases.has(s)) ? "same" : "different";
  }
  // 一邊沒寫（或抽不出來）：另一邊的工作室名出現在這邊的品名裡也算同一家
  const mentions = (known: ProductKey, other: ProductKey) =>
    known.studios.some((s) => (s.length >= (isLatin(s) ? 4 : 2) && other.text.includes(s)) || (s.length === 1 && other.segments.includes(s)));
  return mentions(a, b) || mentions(b, a) ? "same" : "unknown";
}

const disjoint = (a: Set<string>, b: Set<string>) => a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x));

// 只要有一項成立就一定不是同一件，不必再看品名像不像
export function conflicts(a: ProductKey, b: ProductKey): boolean {
  if (a.kind !== b.kind || a.accessory !== b.accessory) return true;
  if (disjoint(a.orders, b.orders) || disjoint(a.scales, b.scales) || disjoint(a.numbers, b.numbers)) return true;
  // 「耿鬼」和「耿鬼2.0」是兩件，只有一邊寫也算衝突；1.0 等於沒寫
  const v = (k: ProductKey) => [...k.versions].filter((x) => x !== "1.0").sort().join();
  if (v(a) !== v(b)) return true;
  if (a.kind === "decor" && a.decorTypes.size && b.decorTypes.size && ![...a.decorTypes].some((t) => b.decorTypes.has(t))) return true;
  return a.title !== null && b.title !== null && a.title !== b.title;
}

export const SAME_PRODUCT_SCORE = 0.85;

export interface PairEvidence {
  studio: StudioRelation;
  // 全款價貴的除以便宜的；任一邊不知道全款為 null
  priceRatio: number | null;
  // 共有片段的罕見程度（見 matching.ts：越少商品用到的字越有份量）
  rarity: number;
  // 「比較短的那個品名」在同一家工作室裡只指得到一件商品
  unique: boolean;
  // 整串品名用字的重疊程度 0–1（matching.ts 的 similarity，含工作室與作品名）
  wording: () => number;
}

// 是不是同一件；門檻都是 2026-12 用全部 8.9 萬件商品分段抽樣、逐對看過後定的（docs 見 test/same-product.test.ts）
export function isSameProduct(a: ProductKey, b: ProductKey, o: Overlap, e: PairEvidence): boolean {
  if (e.studio === "different" || o.sharedWeight === 0) return false;
  // 中文已經對上時，多出來的英文多半只是譯名（「鬼王（Ghost King）」），份量打四折
  const translated = o.shared.some((x) => !isLatin(x) && x.length >= 3);
  const extra = (segs: string[]) => segs.reduce((n, x) => n + weight(x) * (translated && isLatin(x) ? 0.4 : 1), 0);
  const less = Math.min(extra(o.extraA), extra(o.extraB));
  const more = Math.max(extra(o.extraA), extra(o.extraB));
  const shared = o.sharedWeight;
  const exact = more === 0;
  const ratio = e.priceRatio ?? 1.2;
  // 作品對不上：公仔偶爾是店家寫錯作品，字全同又夠罕見就算；畫作則常是同一套圖換作品（死神／拳皇足球寶貝）
  if (disjointWorks(a, b) && !(exact && e.rarity >= 15 && a.kind !== "decor")) return false;

  if (e.studio === "unknown") {
    // 沒有工作室可對：品名本體要完全一樣、夠特別、價格也要貼近
    return exact && e.rarity >= 25 && shared >= 5 && ratio <= 1.12 && e.priceRatio !== null;
  }
  // 一家寫得比較完整，但整串用字幾乎一樣、價格也貼著：多出來的字是補充說明（含「& 小白」這種附屬角色）。
  // 框畫周邊同一家全是同樣價格，「不知火舞」和「春麗×不知火舞」是兩張，多一個角色就不算
  if (less === 0 && ratio <= 1.06 && e.priceRatio !== null && !(a.kind === "decor" && (joinMismatch(a, b, o) || !titleMentioned(a, b))) && e.wording() >= 0.85) {
    return true;
  }
  if (a.kind === "decor") {
    // 同一家畫社的畫價格都差不多，價格接近不算證據；主要看畫名
    if (a.title && b.title) return ratio <= 1.8;
    if (exact) return shared >= 2 && ratio <= 1.8;
    return less === 0 && shared >= 4 && more <= shared * 0.5 && !joinMismatch(a, b, o) && ratio <= 1.15 && e.unique;
  }
  if (exact) return ratio <= 1.12 ? shared >= 1 : ratio <= 1.3 ? e.rarity >= 10 : e.rarity >= 20 && ratio <= 1.8;
  if (joinMismatch(a, b, o)) return false;
  if (less === 0) {
    if (!e.unique) return false;
    if (ratio > 1.12) return shared >= 6 && more <= shared * 0.3;
    if (more <= shared * 0.5) return shared >= 2;
    if (more <= shared) return ratio <= 1.06 && e.rarity >= 14;
    return more <= shared * 2 && ratio <= 1.04 && shared >= 4 && e.rarity >= 20;
  }
  // 兩邊都有對方沒有的字：只容許長品名裡差一個字（佩羅娜／培羅娜），其餘多半是同系列的不同角色
  return less <= 1 && shared >= 7 && more <= Math.max(1, shared * 0.25) && ratio <= 1.12;
}

// 只有一邊寫《畫名》時，畫名要出現在另一邊的品名裡（《雨中露西》和沒寫哪一張的「露西」不能算同一張）
const titleMentioned = (a: ProductKey, b: ProductKey) =>
  (a.title === null || b.title !== null || b.text.includes(a.title)) && (b.title === null || a.title !== null || a.text.includes(b.title));

const disjointWorks = (a: ProductKey, b: ProductKey) =>
  a.works.size > 0 && b.works.size > 0 && ![...a.works].some((w) => b.works.has(w));

// 「夜神月 & L」和「夜神月」：多出來的是另一個角色，不是補充說明
function joinMismatch(a: ProductKey, b: ProductKey, o: Overlap): boolean {
  if (a.joined === b.joined) return false;
  return total(a.joined ? o.extraA : o.extraB) > 0;
}

// 同款配對的分數：0.85–1，品名越像、價格越近越高（分組時同一家店有兩件符合，挑分數高的）
export function pairScore(o: Overlap, priceRatio: number | null): number {
  const sum = 2 * o.sharedWeight + total(o.extraA) + total(o.extraB);
  const dice = sum === 0 ? 0 : (2 * o.sharedWeight) / sum;
  const closeness = priceRatio === null ? 0 : Math.max(0, 1 - (priceRatio - 1) * 2);
  return SAME_PRODUCT_SCORE + 0.1 * dice + 0.05 * closeness;
}

// 用來找候選與算罕見程度的單位：中文兩字一組、英數字整個詞
export function segmentTokens(segments: string[]): string[] {
  const units: string[] = [];
  for (const seg of segments) {
    if (isLatin(seg) || seg.length === 1) units.push(seg);
    else for (let i = 0; i < seg.length - 1; i++) units.push(seg.slice(i, i + 2));
  }
  return units;
}
