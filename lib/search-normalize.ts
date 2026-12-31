import { SERIES_VOCABULARY } from "./matching";
import { VARIANT_GROUPS } from "./search-variants-data";

// 搜尋字詞的處理：把訪客打的字變成「品名符合哪些寫法就算找到」。
//
// 為什麼需要：品名是各店自己寫的，同一個東西有很多種寫法——
// 1. 簡體、繁體、日文漢字混用（聖鬥士／圣斗士／聖闘士；店家自己也常寫「白胡子」「咒術回戰」）
// 2. 各地譯名不同（魯夫／路飛、蕾潔／蕾塞、特南克斯／特蘭克斯）
// 3. 作品有別名（航海王＝海賊王），而且很多品名只寫角色、沒寫作品
// 4. 中文不打空白（「海賊王魯夫」），照字面找會要求品名裡這五個字連在一起
// 只處理訪客打的字，不改資料庫裡的品名，所以不需要搬資料。
// 實測（2026-12-31，正式資料庫 8.9 萬件）速度和原本的做法一樣，「魯夫」從 1,524 件變成找得到 1,635 件。

const GROUP_OF = new Map<string, string>();
for (const group of VARIANT_GROUPS.split(" ")) {
  for (const ch of group) GROUP_OF.set(ch, group);
}

/** 比對用的統一寫法：全形轉半形、轉小寫、每個字換成它那一組寫法的第一個 */
export function foldText(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFKC").toLowerCase()) out += GROUP_OF.get(ch)?.[0] ?? ch;
  return out.replace(/\s+/g, " ").trim();
}

const FULL_WIDTH_OFFSET = 0xfee0;

/** 一段文字 → PostgreSQL 正規表示式：每個字都接受它的各種寫法；符號一律當成普通文字 */
export function patternFor(text: string): string {
  let out = "";
  for (const ch of text) {
    const group = GROUP_OF.get(ch);
    if (group) out += `[${group}]`;
    // 品名裡的英數字有的店打全形
    else if (/[a-z0-9]/.test(ch)) {
      const wide = (c: string) => String.fromCharCode(c.charCodeAt(0) + FULL_WIDTH_OFFSET);
      out += `[${ch}${wide(ch)}${/[a-z]/.test(ch) ? wide(ch.toUpperCase()) : ""}]`;
    }
    // 作品英文名中間的空白（one piece）：有沒有空白都算
    else if (ch === " ") out += "\\s*";
    else if (/[\p{L}\p{N}]/u.test(ch)) out += ch;
    else out += `\\${ch}`;
  }
  return out;
}

// 作品的其他叫法：日文原名、英文名、中國與香港的譯名、常見簡稱。
// lib/matching.ts 的作品表已經有的不必重複。打這些字等於點了那部作品
const EXTRA_TITLES: Record<string, string[]> = {
  海賊王: ["ワンピース", "onepiece"],
  寶可夢: ["ポケモン", "口袋妖怪", "寵物小精靈", "精靈寶可夢", "口袋怪獸"],
  火影忍者: ["ナルト", "火影"],
  七龍珠: ["ドラゴンボール"],
  灌籃高手: ["スラムダンク", "slamdunk", "男兒當入樽"],
  咒術迴戰: ["jujutsu kaisen", "咒術"],
  進擊的巨人: ["進撃の巨人", "attack on titan"],
  鏈鋸人: ["チェンソーマン", "chainsawman"],
  遊戲王: ["yugioh", "yu-gi-oh"],
  數碼寶貝: ["數碼暴龍", "デジモン"],
  吉卜力: ["ghibli", "ジブリ", "千與千尋"],
  東京喰種: ["東京食屍鬼", "tokyo ghoul"],
  獵人: ["hunterxhunter", "ハンターハンター"],
  葬送的芙莉蓮: ["frieren", "葬送のフリーレン"],
  銀魂: ["gintama"],
  原神: ["genshin"],
  死神: ["ブリーチ"],
  我的英雄學院: ["我英", "my hero academia", "僕のヒーローアカデミア"],
  鬼滅之刃: ["鬼滅", "鬼滅の刃"],
  我推的孩子: ["推しの子"],
  超人力霸王: ["ultraman", "ウルトラマン"],
  名偵探柯南: ["柯南", "conan", "名探偵コナン"],
  新世紀福音戰士: ["新世紀福音戰士", "エヴァ"],
  最終幻想: ["ff7", "ファイナルファンタジー"],
  初音未來: ["miku", "初音ミク"],
  薩爾達傳說: ["薩爾達傳說", "ゼルダ"],
  瑪利歐: ["馬里奧", "瑪莉歐", "超級瑪利歐", "マリオ"],
  哥吉拉: ["ゴジラ"],
  聖鬥士星矢: ["聖鬥士星矢", "saint seiya"],
  一拳超人: ["one punch man", "ワンパンマン"],
  美少女戰士: ["セーラームーン"],
  犬夜叉: ["inuyasha"],
  鋼之鍊金術師: ["鋼鍊", "fullmetal alchemist"],
  死亡筆記本: ["死亡筆記本", "デスノート"],
  排球少年: ["haikyuu", "ハイキュー"],
  "JOJO的奇妙冒險": ["jojo的奇妙冒險", "ジョジョ"],
  劍風傳奇: ["ベルセルク"],
  刀劍神域: ["sword art online"],
  妖精的尾巴: ["魔導少年"],
  星際大戰: ["星球大戰", "starwars"],
  哈利波特: ["harry potter"],
  鋼彈: ["ガンダム"],
  假面騎士: ["kamen rider", "仮面ライダー", "幪面超人"],
  "哆啦A夢": ["多啦a夢", "doraemon", "ドラえもん", "小叮噹", "機器貓"],
  海綿寶寶: ["spongebob"],
  反叛的魯路修: ["反叛的魯路修", "コードギアス"],
  賽馬娘: ["ウマ娘"],
  東京復仇者: ["東京卍復仇者", "tokyo revengers"],
  "黑神話：悟空": ["黑神話悟空", "black myth"],
  吉伊卡哇: ["ちいかわ"],
  生化危機: ["biohazard", "バイオハザード"],
  崩壞星穹鐵道: ["star rail"],
  "勝利女神：妮姬": ["勝利女神"],
  "Re:從零開始": ["re:zero", "rezero"],
  我獨自升級: ["solo leveling"],
  膽大黨: ["ダンダダン"],
  尼爾: ["尼爾自動人形"],
  楓之谷: ["maplestory", "冒險島"],
  城市獵人: ["city hunter"],
};

// 同一個角色在台灣、中國、香港的不同譯名（每一行是同一個角色）。打其中一個，其他寫法也一起找。
// 「@作品」＝這個寫法太短、會撞到別的角色（「達爾」撞「克洛克達爾」「雷姆」撞「酋雷姆」），
// 所以只在那部作品的商品裡才算數。
// 2026-12-31 逐一拿正式資料的品名數過：每一組的兩邊都有幾十到幾百件，原本只找得到其中一邊
const ALIAS_LINES = `
魯夫 路飛
香吉士 山治
騙人布 烏索普
佛朗基 弗蘭奇 弗蘭基
索隆 卓洛
吉貝爾 甚平
香克斯 紅髮傑克
漢考克 漢庫克
薩波 薩博@海賊王
密佛格 米霍克
多佛朗明哥 多弗朗明哥 明哥
卡塔庫栗 卡二
克洛克達爾 克羅克達爾
美音 烏塔
巴基 巴奇
貝吉塔 達爾@七龍珠 比達
弗利沙 弗利薩 佛利沙 弗力札
賽魯 沙魯 西魯@七龍珠
普烏 布歐
特南克斯 特蘭克斯
克林 庫林
札馬斯 扎馬斯
比克 短笛
佩恩 培因
波風湊 波風水門
慕留人 博人
皮卡丘 比卡超
禰豆子 彌豆子
里維 利威爾
艾連 艾倫@進擊的巨人
米卡莎 三笠
淀治 電次
蕾潔 蕾塞
波奇塔 啵奇塔
安妮亞 阿尼亞
約兒 約爾
綾波零 綾波麗
蜘蛛人 蜘蛛俠
鋼鐵人 鋼鐵俠
浩克 綠巨人
猛毒 毒液
薩諾斯 滅霸
金鋼狼 金剛狼
神力女超人 神奇女俠
奇犽 基路亞
蕾姆 雷姆@Re:從零開始
愛蜜莉雅 艾米莉亞 愛蜜莉亞
亞絲娜 亞斯娜
阿爾托莉雅 阿爾托利亞 阿爾托莉亞
歐西里斯 奧西里斯
埼玉 琦玉
薩菲羅斯 賽菲羅斯
瑪奇瑪 真紀真
黑魔導女孩 黑魔術少女
`;

interface Alias {
  text: string;
  series: string | null;
}

const ALIAS_GROUPS: Alias[][] = ALIAS_LINES.trim()
  .split("\n")
  .map((line) =>
    line.split(" ").map((word) => {
      const [text, series] = word.split("@");
      return { text: foldText(text), series: series ?? null };
    }),
  );

// 作品的各種叫法 → 作品名
const TITLE_TO_SERIES = new Map<string, string>();
for (const { series, titles } of SERIES_VOCABULARY) {
  for (const title of [series, ...titles, ...(EXTRA_TITLES[series] ?? [])]) {
    const key = foldText(title);
    if (!TITLE_TO_SERIES.has(key)) TITLE_TO_SERIES.set(key, series);
  }
}
// 中間有空白的作品名（one piece）要在照空白切開之前先認出來；長的先比
const SPACED_TITLES = [...TITLE_TO_SERIES.keys()].filter((t) => t.includes(" ")).sort((a, b) => b.length - a.length);

// 認得的詞：作品名、角色名。用來把沒打空白的「海賊王魯夫」切成「海賊王」「魯夫」
const KNOWN_WORDS = new Set<string>([
  ...[...TITLE_TO_SERIES.keys()].filter((t) => !t.includes(" ")),
  ...SERIES_VOCABULARY.flatMap((v) => v.characters.map(foldText)),
  ...ALIAS_GROUPS.flat().map((a) => a.text),
]);
const MAX_WORD = Math.max(...[...KNOWN_WORDS].map((w) => w.length));

const isAsciiWordChar = (ch: string | undefined) => ch !== undefined && /[a-z0-9]/.test(ch);

/**
 * 從頭或尾拿掉認得的詞，剩下的繼續拆（「鬼滅之刃禰豆子」→「鬼滅之刃」「禰豆子」）。
 * 拆開後的每一段都要出現在品名裡，所以原本照字面找得到的一定還找得到，只會多不會少。
 * 英數的詞不從更長的英數字裡拆（不能把 evangelion 拆出 eva）
 */
export function splitKnownWords(term: string): string[] {
  const parts: string[] = [];
  let rest = term;
  while (rest.length > 1 && parts.length < 4 && !KNOWN_WORDS.has(rest)) {
    let head = "";
    let tail = "";
    for (let size = Math.min(MAX_WORD, rest.length - 1); size >= 2; size--) {
      if (!head && KNOWN_WORDS.has(rest.slice(0, size)) && !(isAsciiWordChar(rest[size - 1]) && isAsciiWordChar(rest[size]))) {
        head = rest.slice(0, size);
      }
      const cut = rest.length - size;
      if (!tail && KNOWN_WORDS.has(rest.slice(cut)) && !(isAsciiWordChar(rest[cut]) && isAsciiWordChar(rest[cut - 1]))) {
        tail = rest.slice(cut);
      }
    }
    if (!head && !tail) break;
    if (head.length >= tail.length) {
      parts.push(head);
      rest = rest.slice(head.length);
    } else {
      parts.push(tail);
      rest = rest.slice(0, rest.length - tail.length);
    }
  }
  if (rest) parts.push(rest);
  return parts;
}

const MAX_PATTERNS = 8;

/** 這個詞加上各地譯名的其他寫法 */
function withAliases(part: string): Alias[] {
  // 先找出這個詞裡出現的譯名；互相重疊時留長的（「克洛克達爾」裡的「達爾」不算）
  const hits: { group: Alias[]; alias: Alias; at: number }[] = [];
  for (const group of ALIAS_GROUPS) {
    for (const alias of group) {
      const at = part.indexOf(alias.text);
      if (at >= 0) hits.push({ group, alias, at });
    }
  }
  hits.sort((a, b) => b.alias.text.length - a.alias.text.length);
  const taken: [number, number][] = [];
  const out: Alias[] = [{ text: part, series: null }];
  for (const { group, alias, at } of hits) {
    const end = at + alias.text.length;
    if (taken.some(([from, to]) => at < to && end > from)) continue;
    taken.push([at, end]);
    for (const other of group) {
      if (other === alias) continue;
      out.push({ text: part.slice(0, at) + other.text + part.slice(end), series: other.series });
    }
  }
  return out.slice(0, MAX_PATTERNS);
}

export interface SearchTerm {
  /** 品名符合其中任何一個就算。series 有值＝還要是那部作品的商品才算 */
  patterns: { regex: string; series: string | null }[];
  /** 有值＝商品屬於這部作品也算（品名沒寫作品、只寫角色的也找得到） */
  series: string | null;
}

export const MAX_SEARCH_TERMS = 6;

/** 訪客打的搜尋字 → 每一個都要符合的條件（順序不拘） */
export function buildSearchTerms(q: string): SearchTerm[] {
  let text = ` ${foldText(q)} `;
  const terms: SearchTerm[] = [];
  const titleTerm = (title: string): SearchTerm => ({
    patterns: [{ regex: patternFor(title), series: null }],
    series: TITLE_TO_SERIES.get(title) ?? null,
  });
  for (const title of SPACED_TITLES) {
    if (!text.includes(` ${title} `)) continue;
    terms.push(titleTerm(title));
    text = text.replace(` ${title} `, " ");
  }
  for (const word of text.split(" ").filter(Boolean)) {
    for (const part of splitKnownWords(word)) {
      if (TITLE_TO_SERIES.has(part)) terms.push(titleTerm(part));
      else {
        terms.push({
          patterns: withAliases(part).map((a) => ({ regex: patternFor(a.text), series: a.series })),
          series: null,
        });
      }
    }
  }
  return terms.slice(0, MAX_SEARCH_TERMS);
}

/** 測試用：別名表裡提到的作品名（要確認每一個都真的是作品表裡的名字） */
export function referencedSeries(): string[] {
  return [...Object.keys(EXTRA_TITLES), ...ALIAS_GROUPS.flat().flatMap((a) => (a.series ? [a.series] : []))];
}
