import type { ProductVariant, ScrapedProduct } from "./scrapers/types";

// 版本付款類型：比價只能用全款價，訂金永遠不跟全款比（2026-11-06 使用者指示）
export type PaymentKind = "deposit" | "full" | "balance" | "unspecified";

// 店家會寫成「全 款」「全˙款」：比對前先去掉空白與間隔號；錯字「全塊／全砍／全欵／全蒯」也是全款；
// 「全新現貨」「全新含運」＝一次買斷，也是全款（但含補運費等字樣時是補款，見 classifyPayment）
function compact(label: string): string {
  return label.replace(/[\s˙・·．]/g, "");
}

// 依序判斷、第一個符合者勝出：「小比例訂金｜全款17744」是訂金版本。
// 「頭款」在版本名稱裡是「頭部款式」（雙頭款、邪笑頭款），不是頭期款，所以不列入訂金。
// 只寫「補尾款」而沒有訂金字樣的是尾款本身，不是訂金：拿快照比對同款全款價，這類版本是全款的
// 6～7 成（訂金版本是 3.5～5 成）。「全款(補尾款+運費)」「總價(需補尾款)」則是全款
export function classifyPayment(label: string): PaymentKind {
  const text = compact(label);
  if (/訂金|定金/.test(text)) return "deposit";
  if (/全[款塊砍欵蒯]|全額|總價|付清|售價|優惠價/.test(text)) return "full";
  // 之後才付的款項（尾款、補運費、空運／海快、補差額）：玩驛「需補國際運費-楊*崴全新未拆」是個別客人的運費，
  // 雖然含「全新」也不是售價。「含運」「不含國際運費」只是說明售價含不含運費，不算
  if (/尾款|補款|補|運費|空運|海快|差額/.test(text.replace(/不?含(國際)?運費?|補充包/g, ""))) return "balance";
  if (/現貨|全新/.test(text)) return "full";
  return "unspecified";
}

export interface DerivedPrices {
  fullPrice: number | null;
  depositPrice: number | null;
}

// 玩驛等店家把「給某位客人補款用」的項目混在版本裡（需補國際運費-王＊明全新未拆），
// 那不是商品版本，還會把第三人的姓名公開在我們網站上。
// 認法：以常見姓氏開頭、中間用＊遮住的姓名；「補運費-姓名」；「專拍」裡用 o 遮住的姓名
const SURNAMES =
  "陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴徐周葉蘇莊呂江何蕭羅高潘簡朱鍾游彭詹胡施沈余盧梁趙顏柯翁魏孫戴范方宋鄧杜傅侯曹薛丁卓阮馬董温溫唐藍石蔣古紀姚連馮歐程湯黎凃田康姜白汪鄒尤巫鐘黎涂龔嚴韓袁金童陸夏柳凌邵齊殷田萬";
const PERSONAL_PATTERNS = [
  new RegExp(`[${SURNAMES}][*＊○〇][\\u4e00-\\u9fff]`),
  /補(尾款)?[+＋]?(國際)?(運費|尾款)\s*[-－]\s*[\u4e00-\u9fff]{2,4}/,
  new RegExp(`專拍.*[${SURNAMES}][oO][\\u4e00-\\u9fff]`),
  new RegExp(`[（(][^）)]*[${SURNAMES}][oO][\\u4e00-\\u9fff]`),
  new RegExp(`^[${SURNAMES}][\\u4e00-\\u9fff]{2}補(國際)?運費`),
];

export function isPersonalVariant(label: string): boolean {
  return PERSONAL_PATTERNS.some((pattern) => pattern.test(label));
}

// 爬蟲寫入前、重算既有資料時都要先過這一道；全部都是客人專屬項目時回傳空陣列
export function cleanVariants(variants: ProductVariant[] | null): ProductVariant[] | null {
  return variants && variants.filter((v) => !isPersonalVariant(v.label));
}

// 清掉客人專屬項目之後要存的版本清單（爬蟲寫入與重算既有資料共用，兩邊才會存出同樣的東西）：
// 沒有東西被清掉就原樣；一個不剩、或只剩一個一般版本（就是售價本身）就不存；只剩訂金或尾款要留著，否則會被當成售價
export function variantsToStore(variants: ProductVariant[] | null): ProductVariant[] | null {
  const cleaned = cleanVariants(variants);
  if (!variants || !cleaned || cleaned.length === variants.length) return variants;
  if (cleaned.length >= 2) return cleaned;
  const kind = cleaned.length === 1 ? classifyPayment(cleaned[0].label) : null;
  return kind === "deposit" || kind === "balance" ? cleaned : null;
}

// 店家把售價填錯（全款 53,004,970）或拿版本當數量、色票用（3 元）時，那個數字不是商品價格
export function isSanePrice(price: number): boolean {
  return price >= 50 && price <= 3_000_000;
}

// 版本名稱去掉付款字樣與括號說明，只留「是哪一款」
function variantCore(label: string): string {
  return compact(label)
    .replace(/[(（][^)）]*[)）]/g, "")
    .replace(/[-－]?[須需待]補[^,，|｜/]*/g, "")
    .replace(/(原?預購)?(訂金|定金|全[款塊砍欵蒯]|全額|總價|付清|售價|優惠價|現貨)(\d{3,})?/g, "")
    .replace(/^[,，|｜/\-－:：]+|[,，|｜/\-－:：]+$/g, "");
}

// 明講是另外加買的
function isExplicitAddOn(label: string): boolean {
  if (/需購買(本體|一般版)|不能單獨訂購/.test(compact(label))) return true;
  const core = variantCore(label);
  // 「不加購」是本體；「A款+加購B款」「原色+加購特效件」是含加購品的套組
  if (/[+＋].*(加購|加價購)|(不|無)(加購|加價購)/.test(core)) return false;
  return /加購|加價購|(單購|單買|單獨購買)[^+＋]{0,6}(配件|地[台臺]|特典|頭雕|底座|特效)/.test(core);
}

// 名稱以配件類名詞結尾。「地台版」「特典版」是完整商品，不會命中；「本體+配件包」是套組
const PART_NOUN =
  /(?<![加含附贈送帶有無不])(配件包|配件|頭雕包?|地[台臺]|底座|支架|特效件|替換件|替換頭|透明磚|坐墊|升級包|補充包|特典)([A-Ea-e\d]?款?|[A-Ea-e]?比例[\d\/]+|[-\/][^+＋]*)$/;
const BUST = /(胸像|半身像?)[A-Ea-e\d]?$/;

// 吉Toys 的「原付定金者…／原付全款者…」通常就是訂金價與全款價（定金較低）。
// 反過來「全款」不比「定金」高時，兩個數字其實是要補的款項（運費、尾款），都不是商品價
function followUpPayments(variants: ProductVariant[]): Set<ProductVariant> {
  const pairs = new Map<string, { deposit?: ProductVariant; full?: ProductVariant }>();
  for (const v of variants) {
    const m = compact(v.label).match(/^(.*?)[,，]?原付(訂金|定金|全款)者/);
    if (!m) continue;
    const pair = pairs.get(m[1]) ?? {};
    pair[m[2] === "全款" ? "full" : "deposit"] = v;
    pairs.set(m[1], pair);
  }
  const drop = new Set<ProductVariant>();
  for (const { deposit, full } of pairs.values()) {
    if (deposit && full && full.price <= deposit.price) drop.add(deposit).add(full);
  }
  return drop;
}

// 推導價格時要略過的加購品／單購配件。只看名詞不夠（「雙頭雕」可能就是完整商品），
// 所以還要求價格遠低於同頁的本體版本；胸像只在品名不是賣胸像、且不到三分之一時才算配件
function addOnFlags(variants: ProductVariant[], name: string | undefined): boolean[] {
  // 版本分成胸像與全身像時，胸像是正式的一款，不是配件
  const hasFullBody = variants.some((v) => v.label.includes("全身"));
  const info = variants.map((v) => {
    const core = variantCore(v.label);
    const deposit = classifyPayment(v.label) === "deposit";
    const bundle = /[+＋]|(有|無)VIP特典/.test(core);
    // 品名本身就在賣這樣東西（「場景底座」「地台」），它就不是配件
    // 「鷹佐半胸像單購」這種另外單買的小件，胸像用和其他配件一樣的比例
    const single = /(單購|單買)$/.test(core);
    const part = core.replace(/(單購|單買)$/, "");
    const noun = part.match(PART_NOUN)?.[1];
    const isTheProduct = noun !== undefined && name !== undefined && name.includes(noun);
    return {
      deposit,
      price: (deposit ? null : labeledFullPrice(v.label)) ?? v.price,
      explicit: isExplicitAddOn(v.label),
      // 允許的最高比例（本體價的幾分之幾以下才算配件）
      limit: bundle
        ? 0
        : noun !== undefined && !isTheProduct
          ? 1 / 2
          : BUST.test(part) && !hasFullBody && name !== undefined && !/胸像|半身/.test(name)
            ? single ? 1 / 2 : 1 / 3
            : // 其他「單購某某」（單購 5 歲藍波）：可能是合售組裡的一隻人物，只有遠低於本體才略過
              /^(單購|單買)/.test(core)
              ? 1 / 3
              : 0,
    };
  });
  // 比價基準是所有不是「明講加購」的版本：本體本身可能叫「版本A星條旗地台」
  const bodies = info.filter((i) => !i.explicit);
  return info.map((i) => {
    if (i.explicit) return true;
    if (i.limit === 0) return false;
    const sameKind = bodies.filter((b) => b.deposit === i.deposit);
    const base = sameKind.length ? sameKind : bodies;
    return base.length > 0 && i.price <= Math.max(...base.map((b) => b.price)) * i.limit;
  });
}

// 參與價格推導的版本：非尾款、價格合理、不是加購品（全部都是加購品時才用它們）
function priceableVariants(variants: ProductVariant[], name?: string): ProductVariant[] {
  const followUps = followUpPayments(variants);
  const sane = variants.filter(
    (v) =>
      !followUps.has(v) &&
      classifyPayment(v.label) !== "balance" && (isSanePrice(v.price) || isSanePrice(labeledFullPrice(v.label) ?? 0)),
  );
  const flags = addOnFlags(sane, name);
  const main = sane.filter((_, i) => !flags[i]);
  return main.length ? main : sane;
}

// 不二GK 的版本名稱寫明全款金額（版本價可能是 9999 佔位）
function labeledFullPrice(label: string): number | null {
  const m = compact(label).match(/全款\s*([\d,]{3,})/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function minOrNull(values: number[]): number | null {
  return values.length ? Math.min(...values) : null;
}

// 同一款的訂金與全款版本，去掉付款字樣後名稱相同：「1/6比例版, 訂金」與「1/6比例版, 全款」→「1/6比例版」
function variantGroup(label: string): string {
  return compact(label)
    .replace(/[(（][^)）]*[)）]/g, "")
    .replace(/[-－]?[須需待]補[^,，|｜]*/g, "")
    .replace(/(原?預購)?(訂金|定金|全[款塊砍欵蒯]|全額|總價|付清|售價|優惠價)(\s*[\d,]{3,})?/g, "")
    .replace(/[\s,，|｜\-－:：]+/g, "");
}

interface Group {
  fulls: number[];
  labeledFulls: number[];
  deposits: number[];
}

export function derivePrices(price: number, variants: ProductVariant[] | null, name?: string): DerivedPrices {
  if (!variants) return { fullPrice: isSanePrice(price) ? price : null, depositPrice: null };
  // 空清單＝清掉客人專屬項目後什麼都不剩，標價是某位客人的款項
  if (!variants.length) return { fullPrice: null, depositPrice: null };

  // 出現尾款版本（含客人專屬的補款項目），代表這是分期付款商品：沒寫付款方式的版本（例：「補國際運費」）不能當全款
  const hasPayment = variants.some((v) => classifyPayment(v.label) !== "unspecified");
  const groups = new Map<string, Group>();
  const unspecified: number[] = [];
  for (const { label, price: p } of priceableVariants(cleanVariants(variants) ?? [], name)) {
    const kind = classifyPayment(label);
    if (kind === "unspecified") {
      unspecified.push(p);
      continue;
    }
    const key = variantGroup(label);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { fulls: [], labeledFulls: [], deposits: [] }));
    const labeled = labeledFullPrice(label);
    if (labeled !== null) g.labeledFulls.push(labeled);
    if (kind === "deposit") g.deposits.push(p);
    else if (labeled === null) g.fulls.push(p);
  }

  if (!hasPayment) return { fullPrice: minOrNull(unspecified), depositPrice: null };

  const resolved = [...groups.values()].map((g) => {
    let deposit = minOrNull(g.deposits);
    // 同一款的全款不高於訂金＝店家標錯，不可信；名稱寫明的全款（不二）不受此限
    const fulls = g.fulls.filter((p) => deposit === null || p > deposit);
    const full = minOrNull([...fulls, ...g.labeledFulls]);
    // 訂金不低於全款＝佔位價（例：不二 9999），不採用
    if (deposit !== null && full !== null && deposit >= full) deposit = null;
    return { full, deposit };
  });

  const fullPrice = minOrNull(resolved.flatMap((r) => (r.full === null ? [] : [r.full])));
  // 訂金只取「全款最低那一款」自己的訂金；全款未知時才取所有訂金中最低者
  const depositPool = fullPrice === null ? resolved : resolved.filter((r) => r.full === fullPrice);
  const depositPrice = minOrNull(depositPool.flatMap((r) => (r.deposit === null ? [] : [r.deposit])));
  return { fullPrice, depositPrice };
}

// 【補款】賣場的標價是「尾款餘額」不是售價，入庫會污染比價——所有代理商一律跳過
export function isBalancePaymentListing(name: string): boolean {
  return name.includes("補款");
}

// 店家替單一客人開的下單頁（「客戶某某專屬」「專人專拍」）和測試頁：不是公開販售的商品，
// 名稱還常帶客人姓名，一律不收錄
export function isPrivateOrderListing(name: string): boolean {
  return /專人專拍|代購專拍|(?:客戶|顧客).{0,12}專屬|^測試用/.test(name);
}

// 手續費、轉單憑證、代購連結、禮券、單收尾款或運費的頁面：標價 10 元、100 元之類，
// 會排在「價格由低到高」最前面。規則刻意寫得窄：寧可漏掉一兩個，也不要把真商品藏起來
const NON_PRODUCT_PATTERNS = [
  /轉單(專用|請)|【轉單】/,
  /專用連結|活動專屬連結/,
  /^手續費|爸爸券|^閒魚代購$|^抽獎用$/,
  /下單前請私訊官方/,
  /代購尾款|(^|〙)\s*尾款\s/,
  /[｜|]\s*[一二三四五]階段?(尾款|訂金)\s*$/,
  /專拍\s*$/,
  // 「需補國際運費」是在說明商品價格，不算
  /(?<![（(需須待])補國際運費\s*$/,
];

export function isNonProductListing(name: string): boolean {
  if (NON_PRODUCT_PATTERNS.some((pattern) => pattern.test(name))) return true;
  // 整個品名扣掉店家標籤與到貨狀態後，只剩運費說明
  const rest = name
    .replace(/[【〘〖《][^】〙〗》]*[】〙〗》]/g, "")
    .replace(/海外|現貨|預購|到貨[\d~～\-]+個?(工作)?天|[｜|\s]/g, "");
  return /^(不含|含|補)(國際)?運費$/.test(rest);
}

export function isUnlistable(name: string): boolean {
  return isBalancePaymentListing(name) || isPrivateOrderListing(name) || isNonProductListing(name);
}

// 沒有版本的商品：說明文字寫明更高的全款（標價其實是訂金或代購費），或寫明訂金就等於標價
function descriptionPriceHint(description: string | null, price: number): DerivedPrices | null {
  if (!description) return null;
  const text = compact(description);
  for (const m of text.matchAll(/[訂定]金[:：]?(?:NT\$)?([\d,]{2,})/g)) {
    if (Number(m[1].replace(/,/g, "")) === price) return { fullPrice: null, depositPrice: price };
  }
  for (const m of text.matchAll(/(?:全款|總價|全額)[:：]?(?:NT\$)?([\d,]{3,})/g)) {
    if (Number(m[1].replace(/,/g, "")) > price * 1.5) return { fullPrice: null, depositPrice: null };
  }
  return null;
}

// 入庫用：price 改存全款價；全款未知時保留原始標價（多半是訂金），但 fullPrice 為 null、不進比價
export function toListingPrices(
  scraped: Pick<ScrapedProduct, "name" | "price" | "variants" | "description">,
): {
  price: number;
  fullPrice: number | null;
  depositPrice: number | null;
} {
  if (isBalancePaymentListing(scraped.name)) {
    return { price: scraped.price, fullPrice: null, depositPrice: null };
  }
  let derived = derivePrices(scraped.price, scraped.variants, scraped.name);
  if (!scraped.variants) derived = descriptionPriceHint(scraped.description, scraped.price) ?? derived;
  // 全款未知時 price 放訂金；連訂金都沒有才保留原始標價（標價本身離譜就改用版本裡最高的合理數字）
  const others = (cleanVariants(scraped.variants) ?? []).map((v) => v.price).filter(isSanePrice);
  const fallback = isSanePrice(scraped.price) || !others.length ? scraped.price : Math.max(...others);
  return { price: derived.fullPrice ?? derived.depositPrice ?? fallback, ...derived };
}

export interface ComparisonMember {
  fullPrice: number | null;
  // 還買得到（lib/popularity.ts 的 isAvailable）
  available: boolean;
}

// 同一組同款的比價結果。列表卡片「N 家在賣・最低 X」與商品頁都用這一份規則，兩邊的數字才會一致：
// 只算買得到的——已售完的低價不是訪客買得到的最低價；只標訂金的算一家，但不參與最低價
export function priceComparison<T extends ComparisonMember>(
  members: T[],
): {
  // 買得到的排前面、已售完／已結單的排後面；各自再照全款低到高，沒有全款可比的排最後。
  // 已售完的就算比較便宜也不放最上面：訪客要找的是「現在去哪一家買最便宜」
  rows: (T & { isLowest: boolean })[];
  sellers: number;
  minPrice: number | null;
} {
  const buyable = members.filter((m) => m.available);
  const minPrice = minOrNull(buyable.flatMap((m) => (m.fullPrice === null ? [] : [m.fullPrice])));
  const price = (m: T) => m.fullPrice ?? Number.MAX_VALUE;
  const rows = [...members]
    .sort((a, b) => Number(b.available) - Number(a.available) || price(a) - price(b))
    .map((m) => ({ ...m, isLowest: m.available && minPrice !== null && m.fullPrice === minPrice }));
  return { rows, sellers: buyable.length, minPrice };
}

export interface PriceDisplay {
  // full＝全款；deposit＝只標訂金（全款未標示）；unknown＝無法確認是不是全款
  kind: "full" | "deposit" | "unknown";
  amount: number;
  // 全款版本有兩種以上價格 → 顯示「起」
  from: boolean;
  // 全款已知時附帶的訂金（僅顯示）
  deposit: number | null;
}

function distinctFullPrices(variants: ProductVariant[], name?: string): number {
  const hasPayment = variants.some((v) => classifyPayment(v.label) !== "unspecified");
  const prices = priceableVariants(cleanVariants(variants) ?? [], name)
    .filter((v) => !hasPayment || classifyPayment(v.label) === "full")
    .map((v) => labeledFullPrice(v.label) ?? v.price);
  return new Set(prices).size;
}

export function priceDisplay(listing: {
  price: number;
  fullPrice: number | null;
  depositPrice: number | null;
  variants: ProductVariant[] | null;
  name?: string;
}): PriceDisplay {
  if (listing.fullPrice !== null) {
    return {
      kind: "full",
      amount: listing.fullPrice,
      from: listing.variants ? distinctFullPrices(listing.variants, listing.name) >= 2 : false,
      deposit: listing.depositPrice,
    };
  }
  if (listing.depositPrice !== null) {
    return { kind: "deposit", amount: listing.depositPrice, from: false, deposit: null };
  }
  return { kind: "unknown", amount: listing.price, from: false, deposit: null };
}

// 顯示用的「幾個版本」：同一款的訂金與全款只算一款，尾款／補運費那種付款用的項目不算。
// 只剩一款時回傳 0（不必顯示「1 個版本」）
export function versionCount(variants: { label: string }[] | null | undefined): number {
  if (!variants) return 0;
  const styles = new Set<string>();
  for (const v of variants) {
    if (classifyPayment(v.label) === "balance" || isPersonalVariant(v.label)) continue;
    styles.add(variantGroup(v.label));
  }
  return styles.size >= 2 ? styles.size : 0;
}
