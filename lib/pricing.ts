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
// 「補尾款」＝之後還要補尾款，也是訂金（吉Toys 只寫「補尾款+國際運費」）；
// 店家偶爾寫出「全額(待補尾款)」這種矛盾名稱，保守當訂金、不進比價
export function classifyPayment(label: string): PaymentKind {
  const text = compact(label);
  if (/訂金|定金|補尾款/.test(text)) return "deposit";
  if (/全[款塊砍欵蒯]|全額|總價|付清|售價|優惠價/.test(text)) return "full";
  // 之後才付的款項（尾款、補運費、空運／海快、補差額）：玩驛「需補國際運費-楊*崴全新未拆」是個別客人的運費，
  // 雖然含「全新」也不是售價。「含運」「不含國際運費」只是說明售價含不含運費，不算
  if (/尾款|補款|補|運費|空運|海快|差額/.test(text.replace(/不?含(國際)?運費?/g, ""))) return "balance";
  if (/現貨|全新/.test(text)) return "full";
  return "unspecified";
}

export interface DerivedPrices {
  fullPrice: number | null;
  depositPrice: number | null;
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

export function derivePrices(price: number, variants: ProductVariant[] | null): DerivedPrices {
  if (!variants?.length) return { fullPrice: price, depositPrice: null };

  const groups = new Map<string, Group>();
  const unspecified: number[] = [];
  let hasPayment = false;
  for (const { label, price: p } of variants) {
    const kind = classifyPayment(label);
    if (kind === "unspecified") {
      unspecified.push(p);
      continue;
    }
    // 出現尾款版本，代表這是分期付款商品：沒寫付款方式的版本（例：「補國際運費」）不能當全款
    hasPayment = true;
    if (kind === "balance") continue;
    const key = variantGroup(label);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { fulls: [], labeledFulls: [], deposits: [] }));
    const labeled = labeledFullPrice(label);
    if (labeled !== null) g.labeledFulls.push(labeled);
    if (kind === "deposit") g.deposits.push(p);
    else if (labeled === null) g.fulls.push(p);
  }

  if (!hasPayment) return { fullPrice: Math.min(...unspecified), depositPrice: null };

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

export function isUnlistable(name: string): boolean {
  return isBalancePaymentListing(name) || isPrivateOrderListing(name);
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
  let derived = derivePrices(scraped.price, scraped.variants);
  if (!scraped.variants?.length) derived = descriptionPriceHint(scraped.description, scraped.price) ?? derived;
  return { price: derived.fullPrice ?? scraped.price, ...derived };
}

// 商品頁「其他代理商」：只列全款已知的同款；本商品全款未知時不標「最低價」
export function priceComparison<T extends { fullPrice: number | null }>(
  self: { fullPrice: number | null },
  others: T[],
): { comparable: (T & { fullPrice: number })[]; lowest: number | null } {
  const comparable = others.filter((o): o is T & { fullPrice: number } => o.fullPrice !== null);
  const lowest =
    self.fullPrice === null ? null : Math.min(self.fullPrice, ...comparable.map((o) => o.fullPrice));
  return { comparable, lowest };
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

function distinctFullPrices(variants: ProductVariant[]): number {
  const kinds = variants.map((v) => classifyPayment(v.label));
  const hasPayment = kinds.some((k) => k !== "unspecified");
  const prices = variants
    .filter((_, i) => (hasPayment ? kinds[i] === "full" : true))
    .map((v) => labeledFullPrice(v.label) ?? v.price);
  return new Set(prices).size;
}

export function priceDisplay(listing: {
  price: number;
  fullPrice: number | null;
  depositPrice: number | null;
  variants: ProductVariant[] | null;
}): PriceDisplay {
  if (listing.fullPrice !== null) {
    return {
      kind: "full",
      amount: listing.fullPrice,
      from: listing.variants ? distinctFullPrices(listing.variants) >= 2 : false,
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
    if (classifyPayment(v.label) === "balance") continue;
    styles.add(variantGroup(v.label));
  }
  return styles.size >= 2 ? styles.size : 0;
}
