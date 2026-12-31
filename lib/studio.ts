import { detectSeries } from "./matching";
import { displayName } from "./display-name";
import { STUDIO_ALIASES, STUDIO_NAMES } from "./studio-names";
import { WORK_TITLES } from "./work-titles";

// 工作室信譽制：GK 商品名幾乎都帶工作室，而工作室的內容風格高度一致。
// 把「人工看過的結果」累積成工作室層級的判斷，之後同工作室的新商品就能自動放行，
// 讓人工審核量不隨商品數線性成長（全量回填會有數萬件）。

// 行銷結尾詞：出現在工作室名之後，比對前要先剝掉
const TRAILING_NOISE = /(?:[\s·(]*(?:正版授權商品|正版授權|正版|授權|限定|限量|現貨|預購|含運)[\s)]*)+$/;

// 開頭字詞若是這些（物流、付款等賣場用語），不是工作室
const NOT_STUDIO = new Set([
  "海外發貨", "國內發貨", "補款", "尾款", "訂金", "運費", "加購", "贈品", "現貨區", "預購區",
  // 2026-12-20：《預購》、〘 預購 〙 這類括號沒被剝掉時，「預購」「正版授權」曾被當成工作室（擋住約 3,800 件）
  "預購", "現貨", "代購", "正版授權", "正版", "授權", "限量預購", "gk預購", "pvc預購",
  // 作品名後面直接接的描述詞
  "雕像", "公仔", "手辦", "模型", "裝飾畫", "可動", "私人訂製", "私人定制",
]);

// 開頭的賣場狀態用語（不二、吉Toys 不一定用括號包起來）
const LEADING_STATUS =
  /^\s*(?:\*|\([^)]{0,10}\)|【[^】]*】|〘[^〙]*〙|(?:受鑿|售鑿|代購請聊聊|先行優惠)|(?:代購商品|代購|全新現貨|全新未拆|海外現貨|在台現貨|現貨|預購|完售|售完|結單|正版授權|拆檢無損)(?=[\s|(*〘【]))\s*/;

// 工作室名後面的通稱：「星空 工作室」「H2 Studio」的這一段也屬於工作室名
const SUFFIX = /^[\s·・-]*(?:工作室|工作社|studios?(?![a-z]))/i;
// 沒收在名單裡的英文名：遇到這些結尾詞就連同前面的字一起算（GOOD SMILE COMPANY、miracle workshop）
const LATIN_SUFFIX =
  /^[a-z0-9.&'’!-]+(?: [a-z0-9.&'’!-]+){0,2}? (?:studios?|workshop|company|toys|collectibles|creations?|design|factory|club|society|atelier|statue|arts?)(?![a-z])/i;
// 聯名的連接符號：×、&、+，或前後有空白的 x。「LX」這種字母裡的 x 不算
const JOINER = /^\s*(?:[×✕✖&+、]|x(?=\s|[^\x00-\x7f])|聯名)\s*/i;

const isCjk = (ch: string | undefined) => ch !== undefined && /[\u3040-\u30ff\u3400-\u9fff]/.test(ch);
const isLatin = (ch: string | undefined) => ch !== undefined && /[a-z0-9]/i.test(ch);

// 依第一個字分桶、由長到短：每件商品只需比對同字開頭的幾十個
const NAMES_BY_HEAD: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const name of [...STUDIO_NAMES].sort((a, b) => b.length - a.length)) {
    const bucket = map.get(name[0]);
    if (bucket) bucket.push(name);
    else map.set(name[0], [name]);
  }
  return map;
})();

const ALIASES: Map<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const [a, b] of STUDIO_ALIASES) {
    map.set(a, [...(map.get(a) ?? []), b]);
    map.set(b, [...(map.get(b) ?? []), a]);
  }
  return map;
})();

// 名單裡最長的一個開頭符合者；後面必須斷得開（「星空」不能吃掉「星空列車」的前兩字）
function knownNameAt(text: string): string | null {
  const lower = text.toLowerCase();
  for (const name of NAMES_BY_HEAD.get(lower[0]) ?? []) {
    if (!lower.startsWith(name)) continue;
    const last = name[name.length - 1];
    const rest = text.slice(name.length);
    if (isLatin(last) && isLatin(rest[0])) continue;
    if (isCjk(last) && isCjk(rest[0]) && !SUFFIX.test(rest)) continue;
    return name;
  }
  return null;
}

function workTitleAt(text: string): string | null {
  const lower = text.toLowerCase();
  const title = WORK_TITLES.find((t) => lower.startsWith(t));
  if (!title) return null;
  const rest = text.slice(title.length);
  // 「eva工作室」是工作室，不是《EVA》
  if (SUFFIX.test(rest) || (isLatin(title[title.length - 1]) && isLatin(rest[0]))) return null;
  return title;
}

// 從開頭吃掉整段工作室（含通稱、括號簡稱與聯名的其他家），回傳吃掉的長度；認不得就回傳 0
// （firstLength：第一家不在名單裡、已由別的規則認出來時，直接指定它的長度）
function studioPrefixLength(text: string, firstLength = knownNameAt(text)?.length ?? 0): number {
  if (firstLength === 0) return 0;
  let end = firstLength;
  for (let i = 0; i < 4; i++) {
    let rest = text.slice(end);
    end += SUFFIX.exec(rest)?.[0].length ?? 0;
    rest = text.slice(end);
    // 括號裡的簡稱或別名：Zoldyck（ZDK）、哈基米（ハキミ）
    const paren = /^\s*\(([^)]{1,14})\)/.exec(rest);
    if (paren && (/^[a-z0-9 .]{1,6}$/i.test(paren[1]) || STUDIO_ALIASES.some((p) => p.includes(paren[1].toLowerCase())))) {
      end += paren[0].length;
      rest = text.slice(end);
    }
    const joiner = JOINER.exec(rest);
    if (joiner) {
      const after = rest.slice(joiner[0].length);
      const next = knownNameAt(after) ?? /^[^\s_|《》()×&+-]{1,12}(?:[ -]?(?:studios?|工作室))?(?=[\s_|《]|$)/i.exec(after)?.[0];
      if (!next) break;
      end += joiner[0].length + next.length;
      continue;
    }
    // 中英文名並列：「喵喵島 MMLAND」「Raven 渡鴉」
    const twin = /^\s*([\u3400-\u9fff]+|[a-z0-9]+(?: [a-z]+)??)(?=[\s_|《]|工作室|$)/i.exec(rest);
    const eaten = text.slice(0, end).toLowerCase();
    if (!twin || !(ALIASES.get(twin[1].toLowerCase()) ?? []).some((alias) => eaten.includes(alias))) break;
    end += twin[0].length;
  }
  return end;
}

export interface SplitName {
  studio: string | null;
  // 拿掉工作室之後的品名（同款比對用）
  product: string;
}

// 各店寫工作室的位置不同（依可靠度排序）：
//   1「…真希 [BBA Studio]」                 方括號（無人島）
//   2「《預購》AX_七海建人｜咒術迴戰椅系列」  底線或長橫線前（吉Toys）
//   3「…佐助 X 忍工作室 正版授權」           結尾的 X 形式（玩具站）
//   4「〘 預購 〙海賊王 TZT｜第四彈喬巴」     直線前（不二）
//   5「【預購】Showhand 魯夫 …」             開頭（其他各店）
export function splitStudio(name: string): SplitName {
  // 吉Toys 用全形長橫線隔開工作室；NFKC 會把它變成普通連字號（Pop-Up 裡的那種），先換掉
  const raw = name.replace(/－/g, "—").normalize("NFKC").replace(/[～]/g, "~");
  // 方括號裡偶爾是型號（[DAH-136]、[TMS110]），不是工作室
  const bracket = raw.match(/\[(?![a-z]{2,5}-?\d{2,}[a-z]?\])([^\]]{2,40})\]/i);
  // displayName 先剝掉各家開頭的狀態括號（【…】〘…〙《預購》）與結尾日期碼
  let body = displayName(raw.replace(/^\s+/, ""));
  for (let next = body.replace(LEADING_STATUS, ""); next !== body && next; next = body.replace(LEADING_STATUS, "")) {
    body = next;
  }
  if (bracket) return { studio: clean(bracket[1]), product: clean(body.replace(bracket[0], " ")) };
  body = body.replace(/【[^】]*】/g, " ").replace(TRAILING_NOISE, "").trim();
  if (!body) return { studio: null, product: "" };

  const found = (studio: string, product: string): SplitName => ({
    studio: clean(studio.replace(TRAILING_NOISE, "")) || null,
    product: clean(product.replace(/^[\s_|:－–—-]+/, "")),
  });

  const underscore = /^([^_|《》]{1,40}?)\s*_/.exec(body) ?? (/^\s*《[^》]*預購/.test(raw) ? /^([^_|《》]{1,30}?)\s*[－–—]/.exec(body) : null);
  if (underscore && !workTitleAt(body)) return found(underscore[1], body.slice(underscore[0].length));

  // X 前可能緊接書名號或括號（『素塵』X ACY-Studio），但不可是字母（MAX系列）。
  // Hunter x Hunter、SPY x FAMILY 的 x 是作品名的一部分
  const masked = body.replace(/hunter x hunter|spy ?[x×] ?family/gi, (m) => m.replace(/[x×]/gi, "*"));
  const xForm = /^(.*(?:[\s』》」)\]]))[x×✕]\s+(\S.*)$/i.exec(masked);
  if (xForm) {
    const tail = body.slice(body.length - xForm[2].length);
    const known = studioPrefixLength(tail);
    // 結尾整段都是英文字（後面可接中文名）：X Bibi Buttons、X Mechanical Rabbit機械兔子
    const latinName = tail.length <= 32 && !knownNameAt(body) && /^[a-z0-9.&'’!-]+(?: [a-z0-9.&'’!-]+){1,2}[\u3400-\u9fff]{0,6}$/i.test(tail);
    const oneName = latinName || /^\S{2,20}$/.test(tail) || SUFFIX.test(tail.replace(/^\S+(?: \S+){0,2}?(?=[\s-]*(?:工作室|studio))/i, ""));
    if (known === tail.length || oneName) return found(tail, xForm[1]);
    // 「X 工作室」後面還接了說明文字；開頭就是工作室的（騎士聯盟 X ZanyJoke 五條悟）留給下面處理
    if (known > 0 && !knownNameAt(body)) return found(tail.slice(0, known), `${xForm[1]} ${tail.slice(known)}`);
  }

  const bar = body.indexOf("|");
  if (/^\s*〘/.test(raw) && bar > 0) {
    const left = stripLeadingWorks(body.slice(0, bar));
    if (left && left.length <= 30) return found(left, `${body.slice(0, bar).replace(left, " ")} ${body.slice(bar + 1)}`);
    if (!left) return splitLeading(body.slice(bar + 1), found);
  }
  return splitLeading(body, found);
}

function stripLeadingWorks(text: string): string {
  let rest = text.trim();
  for (let title = workTitleAt(rest); title; title = workTitleAt(rest)) {
    rest = rest.slice(title.length).replace(/^[\s×&+x·:系列-]+(?=\S)/i, "").trim();
  }
  return rest;
}

function splitLeading(text: string, found: (studio: string, product: string) => SplitName): SplitName {
  const body = text.trim();
  // 作品名開頭：後面緊接「某某工作室」才算有寫工作室（「海賊王 四檔魯夫」的海賊王不是工作室）
  if (workTitleAt(body)) {
    const rest = stripLeadingWorks(body);
    const known = studioPrefixLength(rest);
    if (known > 0 && /工作室|studio/i.test(rest.slice(0, known))) return found(rest.slice(0, known), rest.slice(known));
    return { studio: null, product: clean(body) };
  }
  const known = studioPrefixLength(body);
  if (known > 0) return found(body.slice(0, known), body.slice(known));

  const suffixed = LATIN_SUFFIX.exec(body);
  if (suffixed) return found(suffixed[0], body.slice(suffixed[0].length));

  // 工作室名後面可能直接接書名號（巴洛克《禮服露西》），需一併斷開
  const first = /^[^\s《》『』「」【】_|]+/.exec(body)?.[0];
  if (!first || first.length < 2 || first.length > 20) return { studio: null, product: clean(body) };
  // 作品名、賣場用語、純數字／比例／符號都不是工作室
  if (detectSeries(first) || NOT_STUDIO.has(first.toLowerCase()) || /^[\d/.．·、，,-]+$/.test(first)) {
    return { studio: null, product: clean(body) };
  }
  const end = studioPrefixLength(body, first.length);
  return found(body.slice(0, end), body.slice(end));
}

export function extractStudio(name: string): string | null {
  return splitStudio(name).studio;
}

function clean(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

// 工作室名拆成可互相比對的識別字：「ZH整活」→ zh、整活；「浮光×掠影 Studio」→ 浮光、掠影。
// 兩件商品只要有一個識別字相同（或互為名單裡的中英文名）就視為同一家
export function studioIds(studio: string): string[] {
  const ids = new Set<string>();
  const text = studio.normalize("NFKC").toLowerCase().replace(/殻/g, "殼").replace(/臺/g, "台").replace(/!/g, "").replace(/啓/g, "啟").replace(/淩/g, "凌");
  for (const part of text.split(/[×✕✖&+、/]|\s+x\s+|聯名|(?<=[\u3400-\u9fff])x(?=[a-z\u3400-\u9fff])/)) {
    // a+研究所 的加號是名字的一部分
    for (const piece of part.replace(/工作室|工作社|studios?|stuido/g, " ").match(/[\u3040-\u30ff\u3400-\u9fff]+|[a-z0-9∞][a-z0-9.'’!%·-]*(?: [a-z0-9][a-z0-9.'’!%-]*)*/g) ?? []) {
      const id = piece.replace(/^[\s.·-]+|[\s.·-]+$/g, "");
      if (id && !/^(?:正版授權|授權|原創|官方|模玩|社)$/.test(id)) ids.add(id.replace(/[\s.·-]+/g, ""));
    }
  }
  return [...ids];
}

export function withStudioAliases(ids: string[]): string[] {
  return [...new Set([...ids, ...ids.flatMap((id) => (ALIASES_BY_ID.get(id) ?? []))])];
}

const ALIASES_BY_ID: Map<string, string[]> = new Map(
  [...ALIASES].map(([name, others]) => [name.replace(/[\s.·-]+/g, ""), others.map((o) => o.replace(/[\s.·-]+/g, ""))]),
);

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
