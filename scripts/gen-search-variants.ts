// 產生 lib/search-variants-data.ts：「同一個字的不同寫法」對照表（簡體／繁體／日文漢字），搜尋用。
// 用法：npx tsx scripts/gen-search-variants.ts   （只能在 macOS 上跑：簡繁對照取自系統內建的 Unicode ICU 資料）
// 對照表很少需要重新產生——只有要補日文漢字（下面的 JAPANESE）時才需要。
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

// 日文新字體 → 繁體。只列「和簡體字長得不一樣」的；和簡體相同的（国、学、体…）系統資料已經涵蓋
const JAPANESE =
  "戦戰 竜龍 呪咒 剣劍 剱劍 劔劍 黒黑 桜櫻 悪惡 竃竈 弾彈 鉄鐵 姫姬 獣獸 霊靈 変變 闘鬥 滝瀧 蔵藏 対對 図圖 団團 伝傳 転轉 " +
  "斎齋 浜濱 沢澤 辺邊 邉邊 広廣 関關 総總 継繼 経經 絵繪 鶏雞 恵惠 仮假 価價 楽樂 気氣 帰歸 亀龜 挙舉 暁曉 駆驅 蛍螢 軽輕 " +
  "県縣 険險 圏圈 検檢 権權 顕顯 験驗 厳嚴 鉱礦 砕碎 済濟 斉齊 剤劑 雑雜 桟棧 賛贊 歯齒 児兒 実實 釈釋 収收 従從 渋澀 縦縱 " +
  "粛肅 処處 渉涉 焼燒 証證 奨獎 乗乘 浄淨 剰剩 畳疊 縄繩 壌壤 嬢孃 譲讓 醸釀 粋粹 酔醉 穂穗 髄髓 瀬瀨 摂攝 専專 銭錢 繊纖 " +
  "荘莊 捜搜 挿插 巣巢 騒騷 増增 臓臟 続續 帯帶 択擇 単單 遅遲 鋳鑄 庁廳 徴徵 聴聽 逓遞 稲稻 徳德 読讀 悩惱 脳腦 覇霸 拝拜 " +
  "廃廢 売賣 発發 髪髮 抜拔 払拂 仏佛 歩步 豊豐 毎每 満滿 麺麵 黙默 訳譯 薬藥 揺搖 様樣 謡謠 頼賴 覧覽 両兩 猟獵 緑綠 涙淚 " +
  "塁壘 戻戾 齢齡 暦曆 歴歷 錬鍊 労勞 録錄 亜亞 圧壓 囲圍 壱壹 栄榮 営營 駅驛 円圓 塩鹽 縁緣 艶艷 応應 穏穩 壊壞 懐懷 拡擴 " +
  "殻殼 覚覺 缶罐 巻卷 陥陷 勧勸 寛寬 歓歡 観觀 顔顏 戯戲 犠犧 拠據 郷鄉 勲勳 薫薰 渓溪 芸藝 撃擊 倹儉 効效 嶋島 冨富 渕淵 " +
  "焔焰 篭籠 蝿蠅 繋繫 鴎鷗 鴬鶯 桧檜 弐貳 舎舍 掴摑 頬頰 剥剝 涜瀆 蝋蠟 撹攪 嚢囊 麹麴";

// 每個中日韓漢字各丟給系統轉一次「繁→簡」與「簡→繁」，轉出來不一樣的就是一組
const JXA = `
ObjC.import("Foundation");
(function () {
  var out = [];
  var ranges = [[0x3400, 0x4DBF], [0x4E00, 0x9FFF]];
  for (var r = 0; r < ranges.length; r++) {
    var list = [];
    for (var c = ranges[r][0]; c <= ranges[r][1]; c++) list.push(String.fromCharCode(c));
    var text = $.NSString.alloc.initWithUTF8String(list.join("\\n"));
    var hans = text.stringByApplyingTransformReverse("Hant-Hans", false).js.split("\\n");
    var hant = text.stringByApplyingTransformReverse("Hans-Hant", false).js.split("\\n");
    for (var i = 0; i < list.length; i++) {
      if (hans[i] !== list[i]) out.push(list[i] + hans[i]);
      if (hant[i] !== list[i]) out.push(list[i] + hant[i]);
    }
  }
  return out.join(" ");
})();
`;

function main() {
  const systemPairs = execFileSync("osascript", ["-l", "JavaScript", "-e", JXA], { encoding: "utf8" }).trim().split(/\s+/);
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while ((parent.get(root) ?? root) !== root) root = parent.get(root)!;
    parent.set(x, root);
    return root;
  };
  const union = (a: string, b: string) => {
    parent.set(find(a), find(b));
  };
  for (const pair of [...systemPairs, ...JAPANESE.split(" ")]) {
    const chars = [...pair];
    // 罕用字（基本多文種平面以外）不收：沒有人會打，還會讓比對用的寫法變複雜
    if (chars.length !== 2 || chars.some((ch) => ch.length !== 1)) continue;
    union(chars[0], chars[1]);
  }
  const groups = new Map<string, string[]>();
  for (const ch of parent.keys()) {
    const root = find(ch);
    groups.set(root, [...(groups.get(root) ?? []), ch]);
  }
  const lines = [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => group.sort().join(""))
    .sort();
  const body: string[] = [];
  for (let i = 0; i < lines.length; i += 24) body.push(`  "${lines.slice(i, i + 24).join(" ")} " +`);
  const file = path.join(__dirname, "..", "lib", "search-variants-data.ts");
  writeFileSync(
    file,
    [
      "// 由 scripts/gen-search-variants.ts 產生，不要手改。",
      "// 「同一個字的不同寫法」：每一組是簡體、繁體、日文漢字裡互相對應的字（例：发発發髪髮）。",
      "// 簡繁對照取自 Unicode ICU 的 Hant-Hans／Hans-Hant 轉換資料（© Unicode, Inc.，依 Unicode License v3 使用），",
      "// 日文新字體是另外補的。只給搜尋用（lib/search-normalize.ts）",
      "export const VARIANT_GROUPS = (",
      ...body.slice(0, -1),
      body[body.length - 1].replace(/ " \+$/, '"'),
      ");",
      "",
    ].join("\n"),
  );
  console.log(`寫入 ${lines.length} 組到 ${file}`);
}

main();
