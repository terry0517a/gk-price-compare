// 名稱辨識核心：商品名稱清洗、斷詞、作品辨識、成人判定、跨代理商相似度配對。
// 配對是「猜測」：UI 一律以「可能同款」呈現。

import { conflicts, isSameProduct, compareProducts, pairScore, parseProduct, segmentTokens, studioRelation } from "./same-product";

export interface MatchInput {
  id: number;
  distributor: string;
  name: string;
  // 全款價；未知（只標訂金）時為 null。價格貼近是判定同款的重要佐證
  fullPrice?: number | null;
}

export interface MatchPair {
  listingId: number;
  matchedListingId: number;
  score: number;
}

// 行銷噪音：斷詞前先從字串整段移除（中文黏寫也移得掉）
const NOISE_PATTERNS: RegExp[] = [
  /海外現貨|現貨秒發|正版授權|已結單|預購|現貨|含運|限量款?|雕像|系列|場景|聯動|聯名|工作室/g,
  /第[0-9一二三四五六七八九十]+彈/g,
];

// 拉丁／數字段的無資訊詞
const LATIN_STOPWORDS = new Set(["studio", "studios", "x", "gk", "ver"]);

// 作品字典：[正規名稱, 作品名, 代表性角色]。清單順序就是跨作品聯名時的優先順序。
// 作品名一定勝過角色名（「BLEACH 妮露」「黑神話悟空」不能被角色別名帶走）。
// 正規名稱是 null 的項目不是作品，只用來蓋掉裡面含的短別名（「城市獵人」不是《獵人》）
// 每一列：作品名、作品的各種叫法、代表角色、更多角色。
// 「更多角色」是 2026-12-31 補的：拿正式資料的品名數過，有兩千多件只寫角色、沒寫作品（「白鬍子」「布羅利」「蝴蝶忍」），
// 一直沒被歸到作品。這一欄只在前面三種都沒比中時才用，所以原本已經歸好的商品不會被改掉
const SERIES_TABLE: [string | null, string[], string[]?, string[]?][] = [
  ["海賊王", ["海賊王", "航海王", "one piece", "草帽海賊團"], ["魯夫", "卡塔庫栗", "索隆", "香吉士"], ["路飛", "尼卡", "山治", "喬巴", "娜美", "布魯克", "騙人布", "烏索普", "佛朗基", "弗蘭奇", "甚平", "吉貝爾", "艾斯", "薩波", "白鬍子", "白胡子", "黑鬍子", "黑胡子", "凱多", "大媽", "香克斯", "漢考克", "漢庫克", "明哥", "克洛克達爾", "巴基", "巴奇", "烏塔", "七武海", "四皇", "鬼島", "和之國", "頂上戰爭", "草帽團", "艾尼路"]],
  ["寶可夢", ["寶可夢", "pokemon", "pokémon", "神奇寶貝"], ["皮卡丘", "可達鴨", "耿鬼", "妙蛙種子", "酋雷姆", "萊希拉姆"], ["伊布", "噴火龍", "卡比獸", "小智", "精靈球", "超夢", "小火龍", "快龍", "水箭龜", "傑尼龜", "路卡利歐", "沙奈朵", "呆呆獸", "妙蛙花", "甲賀忍蛙"]],
  ["火影忍者", ["火影忍者", "疾風傳", "naruto"], ["宇智波", "卡卡西", "漩渦鳴人"], ["鳴人", "佐助", "綱手", "雛田", "佩恩", "培因", "波風水門", "波風湊", "我愛羅", "自來也", "千手柱間", "扉間", "鬼鮫", "曉組織", "尾獸", "迪達拉", "大蛇丸", "帶土"]],
  ["間諜家家酒", ["間諜家家酒", "間諜過家家", "間諜x家家", "間碟家家酒", "spy family", "spy×family", "spyxfamily"], ["阿尼亞", "安妮亞"], ["約爾", "約兒"]],
  ["七龍珠", ["七龍珠", "龍珠", "dragon ball", "dragonball"], ["悟空", "悟飯", "貝吉塔", "悟吉塔", "弗利沙", "弗利薩", "沙魯", "普烏", "娜美克"], ["布羅利", "布歐", "特蘭克斯", "特南克斯", "比克", "龜仙人", "悟天", "賽亞人", "賽魯"]],
  ["灌籃高手", ["灌籃高手", "slam dunk"], ["櫻木花道", "流川楓", "湘北"], ["三井壽", "仙道"]],
  ["咒術迴戰", ["咒術迴戰", "咒術回戰", "呪術廻戦"], ["五條悟", "咒術師", "兩面宿儺", "両面宿儺"], ["宿儺", "伏黑", "乙骨", "甚爾", "虎杖", "夏油"]],
  ["進擊的巨人", ["進擊的巨人"], ["米卡莎", "艾連", "阿爾敏"], ["兵長", "三笠", "利威爾", "里維"]],
  ["鏈鋸人", ["鏈鋸人", "電鋸人", "chainsaw man"], ["瑪奇瑪", "電次"], ["蕾塞", "蕾潔", "帕瓦", "波奇塔", "淀治"]],
  ["遊戲王", ["遊戲王", "游戲王"], ["青眼", "黑魔導"], ["真紅眼"]],
  ["數碼寶貝", ["數碼寶貝", "數碼", "digimon"], ["亞古獸"]],
  ["吉卜力", ["吉卜力", "神隱少女", "宮崎駿", "魔法公主", "霍爾的移動城堡"], ["龍貓", "無臉男", "霍爾"]],
  ["東京喰種", ["東京喰種"], ["金木研"]],
  ["獵人", ["全職獵人", "獵人", "hunter×hunter", "hunter x hunter"], ["奇犽", "尼特羅", "酷拉皮卡", "揍敵客"], ["西索"]],
  ["葬送的芙莉蓮", ["葬送的芙莉蓮"], ["芙莉蓮"]],
  ["銀魂", ["銀魂"]],
  ["Fate", ["fate", "fgo"], ["殺生院", "saber", "saberalter"]],
  ["原神", ["原神"], ["八重神子", "雷電將軍", "妮露"], ["申鶴", "甘雨", "芙寧娜"]],
  ["魔物獵人", ["魔物獵人", "怪物獵人", "monster hunter", "monsterhunter"], ["怨虎龍", "鎖刃龍"]],
  ["絕區零", ["絕區零", "zenless"]],
  ["崩壞星穹鐵道", ["崩壞星穹鐵道", "星穹鐵道", "崩鐵", "星鐵", "星穹鉄道", "星窮鐵道", "星芎鐵道"]],
  ["崩壞3rd", ["崩壞3", "崩壞三", "崩壞學園"], ["愛莉希雅"]],
  ["碧藍航線", ["碧藍航線", "azur lane"]],
  ["碧藍檔案", ["碧藍檔案", "蔚藍檔案", "blue archive"]],
  ["死神", ["死神", "bleach"], ["井上織姬", "黑崎一護", "十刃", "赫麗貝爾", "妮莉艾露"], ["藍染", "亂菊", "夜一", "朽木", "更木", "葛力姆喬", "卯之花", "市丸銀", "日番谷", "烏爾奇奧拉", "星十字", "千年血戰", "護廷十三隊"]],
  ["我的英雄學院", ["我的英雄學院"], ["綠谷出久", "爆豪勝己"]],
  ["鬼滅之刃", ["鬼滅之刃", "demon slayer"], ["炭治郎", "彌豆子"], ["禰豆子", "蝴蝶忍", "善逸", "義勇", "蜜璃", "杏壽郎", "伊之助", "鬼舞辻", "墮姬", "無一郎", "童磨", "猗窩座", "黑死牟", "宇髓", "伊黑", "不死川", "悲鳴嶼"]],
  ["我推的孩子", ["我推的孩子"], ["星野愛"]],
  ["Re:從零開始", ["從零開始的異世界", "re:從零", "從零開始異世界", "re0"], ["雷姆", "蕾姆", "愛蜜莉雅"]],
  ["偶像大師", ["偶像大師", "idolmaster"], ["樋口圓香"]],
  ["零之使魔", ["零之使魔"], ["露易絲"]],
  ["膽大黨", ["膽大黨", "dandadan"]],
  ["蠟筆小新", ["蠟筆小新"], ["小新"]],
  ["鳴潮", ["鳴潮", "wuthering"]],
  ["凡人修仙傳", ["凡人修仙傳", "凡人動畫"], ["韓立"]],
  ["刃牙", ["刃牙"], ["範馬勇次郎", "范馬勇次郎"]],
  ["超人力霸王", ["超人力霸王", "鹹蛋超人", "奧特曼"], ["奧特小q"]],
  ["賽博朋克", ["賽博朋克", "邊緣行者", "電馭叛客", "cyberpunk"]],
  ["名偵探柯南", ["名偵探柯南"], ["工藤新一", "柯南", "灰原哀"]],
  // 以下是 2026-12-30 依未標記品名的高頻詞補上的
  ["劍星", ["劍星", "星刃", "stellar blade", "星刃eva"]],
  ["新世紀福音戰士", ["福音戰士", "evangelion", "eva"], ["初號機", "綾波零", "綾波麗", "明日香"], ["真希波"]],
  ["漫威", ["漫威", "marvel", "復仇者聯盟"], ["蜘蛛人", "蜘蛛俠", "鋼鐵人", "鋼鐵俠", "美國隊長", "死侍", "金剛狼"], ["浩克", "猛毒", "毒液"]],
  ["DC", ["dc影業", "dc漫畫", "dc comics"], ["蝙蝠俠", "小丑女", "神力女超人", "dc"]],
  ["最終幻想", ["最終幻想", "final fantasy", "太空戰士"], ["蒂法", "薩菲羅斯"], ["克勞德"]],
  ["勝利女神：妮姬", ["妮姬", "nikke"]],
  ["戀上換裝娃娃", ["戀上換裝娃娃", "更衣人偶"], ["喜多川"]],
  ["家庭教師", ["家庭教師", "家教", "hitman reborn"], ["澤田綱吉", "彭格列"]],
  ["初音未來", ["初音未來", "初音", "hatsune miku"]],
  ["尼爾", ["尼爾", "nier"]],
  ["NBA", ["nba"], ["杜蘭特", "死神杜蘭特", "科比", "kobe"]],
  ["快打旋風", ["快打旋風", "街頭霸王", "街霸", "street fighter"], ["春麗"]],
  ["拳皇", ["拳皇", "kof"], ["不知火舞"]],
  ["英雄聯盟", ["英雄聯盟", "league of legends", "lol", "雙城之戰"]],
  ["明日方舟", ["明日方舟", "arknights"]],
  ["艾爾登法環", ["艾爾登法環", "艾爾登", "elden ring"]],
  ["薩爾達傳說", ["薩爾達", "塞爾達", "zelda"]],
  ["生化危機", ["生化危機", "惡靈古堡", "resident evil"], ["艾達王"]],
  ["我獨自升級", ["我獨自升級"], ["程肖宇", "成振宇"]],
  ["瑪利歐", ["瑪利歐", "馬力歐", "超級瑪利", "超級瑪麗", "mario"]],
  ["哥吉拉", ["哥吉拉", "哥斯拉", "godzilla"]],
  ["聖鬥士星矢", ["聖鬥士"]],
  ["怪博士與機器娃娃", ["怪博士與機器娃娃", "怪博士"], ["阿拉蕾"]],
  ["一拳超人", ["一拳超人"]],
  ["美少女戰士", ["美少女戰士", "sailor moon"], ["月野兔"]],
  ["庫洛魔法使", ["庫洛魔法使", "魔卡少女櫻", "百變小櫻"], ["木之本櫻"]],
  ["犬夜叉", ["犬夜叉"], ["殺生丸"]],
  ["無職轉生", ["無職轉生"], ["洛琪希"]],
  ["鋼之鍊金術師", ["鋼之鍊金術師", "鋼之煉金術師"]],
  ["死亡筆記本", ["死亡筆記", "death note"], ["夜神月"]],
  ["排球少年", ["排球少年"]],
  ["JOJO的奇妙冒險", ["jojo"]],
  ["劍風傳奇", ["劍風傳奇", "烙印勇士", "烙印戰士", "berserk"]],
  ["紫羅蘭永恆花園", ["紫羅蘭永恆花園"], ["薇爾莉特"]],
  ["約會大作戰", ["約會大作戰"], ["時崎狂三"]],
  ["刀劍神域", ["刀劍神域"], ["亞絲娜"]],
  ["妖精的尾巴", ["妖精的尾巴", "妖精尾巴", "fairy tail"], ["多拉格尼爾"]],
  ["楓之谷", ["楓之谷"]],
  ["魔獸世界", ["魔獸世界", "爐石戰記", "爐石傳說", "warcraft"]],
  ["空洞騎士", ["空洞騎士", "絲之歌", "hollow knight"]],
  ["星際大戰", ["星際大戰", "star wars"]],
  ["哈利波特", ["哈利波特"]],
  ["鋼彈", ["鋼彈", "高達", "gundam"]],
  ["假面騎士", ["假面騎士"]],
  ["哆啦A夢", ["哆啦a夢"]],
  ["海綿寶寶", ["海綿寶寶"]],
  ["通靈王", ["通靈王"]],
  ["OVERLORD", ["overlord", "不死者之王"], ["雅兒貝德"]],
  ["反叛的魯路修", ["魯路修", "code geass"]],
  ["黑色五葉草", ["黑色五葉草"]],
  ["孤獨搖滾", ["孤獨搖滾"], ["後藤一里"]],
  ["賽馬娘", ["賽馬娘"]],
  ["東京復仇者", ["東京復仇者", "東京卍"]],
  ["網球王子", ["網球王子"]],
  ["命運石之門", ["命運石之門"], ["牧瀨紅莉"]],
  ["黑神話：悟空", ["黑神話", "神話悟空"]],
  ["西遊記", ["西遊記", "大鬧天宮"], ["齊天大聖"]],
  ["鬥破蒼穹", ["鬥破蒼穹"]],
  ["完美世界", ["完美世界"]],
  ["吉伊卡哇", ["吉伊卡哇", "chiikawa"]],
  ["星光咖啡館與死神之蝶", ["星光咖啡館與死神之蝶", "星光咖啡館與死神蝶", "咖啡館與死神之蝶"]],
  ["死神少爺與黑女僕", ["死神少爺"]],
  ["城市獵人", ["城市獵人"]],
  [null, ["艾斯德斯", "艾斯卡諾", "艾斯塔羅薩", "艾斯特", "艾斯 諾特", "艾斯諾特", "麥克勞德", "惡魔獵人", "賞金獵人", "深海獵人", "弦月獵人", "循聲獵人", "吸血鬼獵人", "海賊獵人", "級獵人", "死神獸", "dc工作室", "dc魔核", "丹尼爾", "科尼爾", "索尼爾", "小新娘"]],
];

// 每部作品的各種叫法與角色（搜尋用，見 lib/search-normalize.ts）。不含最後那一列「不是作品」的排除名單
export const SERIES_VOCABULARY: { series: string; titles: string[]; characters: string[] }[] = SERIES_TABLE.flatMap(
  ([series, titles, characters = [], more = []]) =>
    series === null ? [] : [{ series, titles, characters: [...characters, ...more] }],
);

// 英數別名要整個詞才算（"dc"、"eva"、"fate" 會藏在別的字裡）；中文直接找子字串
const SERIES_MATCHERS = SERIES_TABLE.flatMap(([series, titles, characters = [], more = []], order) =>
  [titles, characters, more].flatMap((aliases, tier) =>
    aliases.map((alias) => ({
      series,
      tier,
      order,
      pattern: new RegExp(
        /^[\x20-\x7e]+$/.test(alias) ? `(?<![a-z])${alias}(?![a-z])` : alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "g",
      ),
    })),
  ),
);

export type ContentRating = "general" | "suggestive" | "adult";

// 首頁「熱門優先」排序用：越前面越熱門（台灣 GK 圈主流 IP），
// 不在清單上的作品與無法辨識作品者沉到最後
export const POPULAR_SERIES = [
  "海賊王", "火影忍者", "七龍珠", "灌籃高手", "寶可夢", "咒術迴戰",
  "鏈鋸人", "進擊的巨人", "間諜家家酒", "東京喰種", "獵人",
  "葬送的芙莉蓮", "數碼寶貝", "遊戲王", "吉卜力", "銀魂", "原神", "Fate",
];

const SERIES_RANK = new Map(POPULAR_SERIES.map((s, i) => [s, i]));

export function seriesRank(series: string | null): number {
  if (!series) return POPULAR_SERIES.length + 1;
  return SERIES_RANK.get(series) ?? POPULAR_SERIES.length;
}

// seriesRank 的 SQL 版：讓資料庫直接依熱門度排序分頁，結果必須與 JS 版一致
export function seriesRankSql(column = "series"): { sql: string; args: string[] } {
  const whens = POPULAR_SERIES.map((_, i) => `WHEN ? THEN ${i}`).join(" ");
  return {
    sql: `(CASE WHEN ${column} IS NULL THEN ${POPULAR_SERIES.length + 1} ELSE (CASE ${column} ${whens} ELSE ${POPULAR_SERIES.length} END) END)`,
    args: [...POPULAR_SERIES],
  };
}

const ADULT_KEYWORDS = [
  "色色", "r18", "r-18", "18+", "成人", "矽膠", "可脫", "脫衣",
  "裸", "夜襲", "性感私房", "觸手",
  // 同一個意思的其他寫法（2026-12-30：這些商品原本留在一般區）。店家會把「脫」拆成「月兌」避開平台的關鍵字
  "硅膠", "可月兌", "可月脫", "可脱", "18禁", "十八禁",
  // 真人成人片演員的公仔
  "女優", "三上悠亞", "深田詠美", "明日花綺羅",
  // 專出成人商品的工作室（2026-10-21/24 自動抓取漏網事件後加入）
  "spider-studio", "beast-studio",
];

// 擦邊（性感系）：不到 18+，但不適合直接出現在首頁
const SUGGESTIVE_KEYWORDS = [
  "泳裝", "性感", "兔女", "內衣", "比基尼", "出浴", "濕身",
  "誘惑", "魅惑", "黑絲", "hot girls", "女僕", "蕾絲", "吊帶襪",
  "透視", "死庫水", "洗澡", "沐浴", "泡湯", "睡衣", "浴巾", "懷孕",
  "素體", "爆衣",
];

export function normalizeName(name: string): string {
  return name
    .replace(/【[^】]*】/g, " ")
    .replace(/[（）()\[\]｜|,，!！?？~～·・&＆]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// 比對單元：拉丁／數字段整段一個單元（含 1/6 這類比例詞）；
// 中文（含日文假名）段展開成二字詞——這樣「龍貓卡西法」和「龍貓卡西法夢幻」、
// 「MMLAND喵喵島」和「喵喵島 MMLAND」這類黏寫／加長的同款名稱才比得起來
export function extractTokens(name: string): string[] {
  let s = normalizeName(name);
  for (const pattern of NOISE_PATTERNS) {
    s = s.replace(pattern, " ");
  }

  const runs = s.match(/[a-z0-9][a-z0-9./+'-]*|[぀-ヿ㐀-鿿]+/g) ?? [];
  const units = new Set<string>();
  for (const run of runs) {
    if (/^[a-z0-9]/.test(run)) {
      if (!LATIN_STOPWORDS.has(run)) units.add(run);
    } else if (run.length === 1) {
      units.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        units.add(run.slice(i, i + 2));
      }
    }
  }
  return [...units];
}

export function detectSeries(name: string): string | null {
  // 「黑神話：悟空」「Re：從零」這類中間的冒號、間隔號不影響比對
  const normalized = normalizeName(name)
    .replace(/：/g, ":")
    .replace(/(?<=黑神話|崩壞)[:\s]+/g, "");
  const hits: { series: string | null; tier: number; order: number; start: number; end: number }[] = [];
  for (const { series, tier, order, pattern } of SERIES_MATCHERS) {
    for (const m of normalized.matchAll(pattern)) {
      hits.push({ series, tier, order, start: m.index, end: m.index + m[0].length });
    }
  }
  // 被更長的別名整個包住的命中不算（「魔物獵人」裡的「獵人」、「酋雷姆」裡的「雷姆」）
  const best = hits
    .filter(
      (h) =>
        !hits.some((o) => o.start <= h.start && o.end >= h.end && o.end - o.start > h.end - h.start),
    )
    .filter((h) => h.series !== null)
    .sort((a, b) => a.tier - b.tier || a.order - b.order)[0];
  return best?.series ?? null;
}

export function detectRating(name: string): ContentRating {
  // normalizeName 會丟掉【】裡的字（配對用不到），但店家常把分級寫在那裡（【R18預購】），
  // 所以分級要連原始名稱一起看——2026-12-20 發現約 50 件因此被判成一般
  const normalized = `${normalizeName(name)} ${name.toLowerCase()}`;
  if (ADULT_KEYWORDS.some((kw) => normalized.includes(kw))) return "adult";
  if (SUGGESTIVE_KEYWORDS.some((kw) => normalized.includes(kw))) return "suggestive";
  return "general";
}

// 分級高低序：頁面只顯示不高於自身分級的「可能同款」
export const RATING_RANK: Record<ContentRating, number> = {
  general: 0,
  suggestive: 1,
  adult: 2,
};

// Dice 係數：2×交集 / (|A|+|B|)
function dice(shared: number, lenA: number, lenB: number): number {
  return (2 * shared) / (lenA + lenB);
}

export function similarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  const shared = a.filter((t) => setB.has(t)).length;
  return dice(shared, a.length, b.length);
}

// 一個字詞出現在超過這個比例的商品裡，就太常見，不拿來找候選
const COMMON_TOKEN_RATIO = 0.02;
// 罕見程度以全目錄的規模為準：商品很少時（測試、剛開站）不能因為母數小就說每個詞都很常見
const RARITY_BASE = 90_000;
// 價差超過這個倍數就不是同一件（不同比例、配件包）
const MAX_PRICE_RATIO = 2;
const MAX_STUDIO_BUCKET = 1500;

// 同款配對（規則在 same-product.ts）。只輸出「判定為同款」的配對，分數 0.85–1。
// 2026-12-30 重寫：原本拿整串商品名算相似度、0.45 分以上全部存起來當「可能同款」，
// 抽樣 0.85 分以下只有不到一半是同款，而各店寫法不同的真同款又落在同一段分數裡，調門檻救不回來。
export function computeMatches(listings: MatchInput[]): MatchPair[] {
  const items = listings.map((l) => {
    const key = parseProduct(l.name);
    return { ...l, key, tokens: [...new Set(segmentTokens(key.segments))] };
  });

  const docFreq = new Map<string, number>();
  for (const l of items) {
    for (const token of l.tokens) docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
  }
  const base = Math.max(RARITY_BASE, items.length);
  const rarityOf = (segments: string[]) =>
    segmentTokens(segments).reduce((sum, t) => sum + Math.log(base / (docFreq.get(t) ?? 1)), 0);
  const commonCutoff = Math.max(2, Math.ceil(items.length * COMMON_TOKEN_RATIO));

  // 倒排索引：「工作室＋字詞」→ 商品。同一家工作室裡再找共用字詞，不必全量兩兩比較
  const byStudio = new Map<string, number[]>();
  const byToken = new Map<string, number[]>();
  const push = (map: Map<string, number[]>, k: string, i: number) => {
    const bucket = map.get(k);
    if (bucket) bucket.push(i);
    else map.set(k, [i]);
  };
  items.forEach((l, i) => {
    for (const token of l.tokens) {
      for (const studio of l.key.studios) push(byStudio, `${studio}|${token}`, i);
      push(byToken, token, i);
    }
  });

  const priceRatio = (a: MatchInput, b: MatchInput): number | null =>
    a.fullPrice && b.fullPrice ? Math.max(a.fullPrice, b.fullPrice) / Math.min(a.fullPrice, b.fullPrice) : null;

  // 較短的品名（「香吉士」）在同一家工作室裡如果同時套得上兩件不同的商品，就不知道指的是哪一件
  const isUnique = (shortIndex: number, longIndex: number): boolean => {
    const short = items[shortIndex];
    const long = items[longIndex];
    const studios = short.key.studios.length ? short.key.studioAliases : long.key.studioAliases;
    for (const studio of studios) {
      // 套得上的商品一定含有短品名的每個字詞，翻最小的那一桶就夠
      const buckets = short.tokens.map((t) => byStudio.get(`${studio}|${t}`) ?? []);
      const smallest = buckets.reduce((m, b) => (b.length < m.length ? b : m), buckets[0] ?? []);
      for (const k of smallest) {
        if (k === shortIndex || k === longIndex) continue;
        const other = items[k];
        const ratio = priceRatio(short, other);
        if (ratio !== null && ratio > 1.3) continue;
        if (conflicts(short.key, other.key)) continue;
        if (compareProducts(short.key, other.key).extraA.length > 0) continue;
        const o = compareProducts(other.key, long.key);
        if (conflicts(other.key, long.key) || (o.extraA.join("").length > 1 && o.extraB.join("").length > 1)) return false;
      }
    }
    return true;
  };

  // 整串用字的重疊只有少數配對用得到，用到才斷詞
  const words = new Map<number, string[]>();
  const wordsOf = (i: number): string[] => {
    let w = words.get(i);
    if (!w) words.set(i, (w = [...new Set(extractTokens(items[i].name))]));
    return w;
  };

  const pairs: MatchPair[] = [];
  const consider = (i: number, j: number) => {
    const a = items[i];
    const b = items[j];
    if (a.distributor === b.distributor) return;
    const ratio = priceRatio(a, b);
    if (ratio !== null && ratio > MAX_PRICE_RATIO) return;
    const studio = studioRelation(a.key, b.key);
    if (studio === "different" || conflicts(a.key, b.key)) return;
    const o = compareProducts(a.key, b.key);
    const evidence = { studio, priceRatio: ratio, rarity: rarityOf(o.shared), unique: true, wording: () => similarity(wordsOf(i), wordsOf(j)) };
    if (!isSameProduct(a.key, b.key, o, evidence)) return;
    // 「唯一」要翻同工作室的其他商品，比較花時間，前面都過了才查
    const contained = o.extraA.length === 0 ? [i, j] : o.extraB.length === 0 ? [j, i] : null;
    if (contained && o.extraA.length + o.extraB.length > 0 && !isUnique(contained[0], contained[1])) {
      if (!isSameProduct(a.key, b.key, o, { ...evidence, unique: false })) return;
    }
    const score = pairScore(o, ratio);
    pairs.push({ listingId: a.id, matchedListingId: b.id, score });
    pairs.push({ listingId: b.id, matchedListingId: a.id, score });
  };

  const seen = new Set<number>();
  for (let i = 0; i < items.length; i++) {
    const { key, tokens } = items[i];
    seen.clear();
    for (const token of tokens) {
      for (const studio of key.studioAliases) {
        const bucket = byStudio.get(`${studio}|${token}`) ?? [];
        // 同一家工作室裡幾千件都有的字（被誤認成工作室的「商品」之類）找不出同款，只會讓比較次數爆掉
        if (bucket.length > MAX_STUDIO_BUCKET) continue;
        for (const j of bucket) {
          // 別名只列一層，甲認得乙、乙不一定列了甲，所以 j < i 的也要看對方認不認得這邊
          if (j > i || (j < i && !key.studios.some((s) => items[j].key.studioAliases.has(s)))) seen.add(j);
        }
      }
      // 沒寫工作室的商品：和所有共用罕見字詞的商品比
      if (key.studios.length === 0 && (docFreq.get(token) ?? 0) <= commonCutoff) {
        for (const j of byToken.get(token)!) {
          if (j !== i && (items[j].key.studios.length > 0 || j > i)) seen.add(j);
        }
      }
    }
    for (const j of seen) consider(i, j);
  }
  return pairs;
}
