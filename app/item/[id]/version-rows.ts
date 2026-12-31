import { classifyPayment } from "@/lib/pricing";
import type { ProductVariant } from "@/lib/scrapers/types";

// 版本與價格表的整理：各家把訂金與全款寫成不同版本（「1/6, 優惠價, 訂金」「預購總價(需補國際運費)原色」），
// 這裡把同一版本的兩個價格併到同一列。只影響顯示；任何一筆價格都不能因為合併而消失。

export interface PriceCell {
  amount: number;
  // 從版本名稱拿出來的運費／尾款說明（「需補國際運費」），顯示在金額旁
  note: string | null;
}

export interface VersionRow {
  name: string;
  deposit: PriceCell | null;
  full: PriceCell | null;
}

export interface OtherPayment {
  label: string;
  amount: number;
  tag: "尾款" | null;
}

export interface VersionTable {
  rows: VersionRow[];
  // 尾款、運費，或沒寫付款方式的版本：照店家原文列出
  others: OtherPayment[];
}

// 版本要放哪一欄。比 lib/pricing 的 classifyPayment 多看一種只影響顯示的情形
function kindOf(label: string) {
  // 「原付定金者補尾款」「原付全款者補國際運費」是舊客人的補款，不是訂金或全款
  if (/([定訂]金|全款)者/.test(label)) return "balance";
  return classifyPayment(label);
}

const GAP = "[\\s˙・·．]*";
const PAYMENT_WORDS = new RegExp(
  `[-－]?(原?預購)?(訂${GAP}金|定${GAP}金|全${GAP}[款塊砍欵蒯額]|總${GAP}價|付${GAP}清)([\\d,]{3,})?`,
  "g",
);
// 名稱頭尾殘留的分隔符號。結尾緊貼文字的「-」可能是尺寸（「S-」），不能拿掉
const LEADING = /^[\s,，|｜/\\\-－:：ˋ]+/;
const TRAILING = /(?:\s+[-－]|[\s,，|｜/\\:：ˋ])+$/;

// discount＝「優惠價」「售價」就是全款的意思（同一件商品沒有另外標全款時）
function splitLabel(label: string, discount: boolean): { name: string; note: string | null } {
  const notes: string[] = [];
  const kept: string[] = [];
  const keep = (note: string) => {
    notes.push(note.trim());
    return " ";
  };
  let name = label
    // 店家複製貼上帶進來的零寬字元
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[（(]([^（()）]*)[)）]/g, (whole, inner) => {
      if (/運|尾款|補/.test(inner)) return keep(inner);
      // 其他括號先收起來，裡面的字（「可折抵訂金使用」）不能被下面的規則挖掉
      return `\u0000${kept.push(whole) - 1}\u0000`;
    })
    .replace(/[-－]\s*([須需待]補[^,，|｜/]*)/g, (_, note) => keep(note))
    .replace(/[須需待]?補尾款(?:[+＋及]?(?:國際)?運費)?|[須需待]?補國際運費/g, keep);
  if (discount && !new RegExp(PAYMENT_WORDS.source).test(name)) name = name.replace(/優惠價|售價/g, " ");
  name = name
    .replace(PAYMENT_WORDS, " ")
    .replace(/\s*([,，|｜/])(?:\s*[,，|｜/])+/g, "$1")
    .replace(LEADING, "")
    .replace(TRAILING, "")
    .replace(/\s+([,，])/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
  return { name, note: notes.length ? notes.join("、") : null };
}

// 不二GK 的版本名稱寫明全款金額（版本價可能是 9999 佔位）
function labeledFull(label: string): number | null {
  const m = label.replace(/\s/g, "").match(/全款([\d,]{3,})/);
  return m ? Number(m[1].replace(/,/g, "")) || null : null;
}

export function buildVersionTable(variants: ProductVariant[]): VersionTable {
  const unique = [...new Map(variants.map((v) => [`${v.label}\n${v.price}`, v])).values()];
  const hasColumns = unique.some((v) => ["deposit", "full"].includes(kindOf(v.label)));
  const rows: (VersionRow & { key: string; loose: string; labeled: number | null })[] = [];
  const others: OtherPayment[] = [];
  const discount = !unique.some((v) => /全款|全額|總價/.test(v.label));

  for (const { label, price } of unique) {
    const kind = kindOf(label);
    if (!hasColumns || (kind !== "deposit" && kind !== "full")) {
      others.push({ label, amount: price, tag: kind === "balance" && !label.includes("尾款") ? "尾款" : null });
      continue;
    }
    const { name, note } = splitLabel(label, discount);
    const key = name.replace(/[\s,，|｜/:：]/g, "");
    const loose = key.replace(/[（(][^（()）]*[)）]/g, "");
    const stated = labeledFull(label);
    const cell: PriceCell = { amount: kind === "full" ? (stated ?? price) : price, note };
    const fits = (r: VersionRow) => !r[kind] || (r[kind].amount === cell.amount && r[kind].note === cell.note);
    let row = rows.find((r) => r.key === key && fits(r));
    // 只有一邊多了括號備註（「全額(請選宅配)」）也算同一版本；兩邊都有且不同就分開
    row ??= rows.find((r) => !r[kind] && r.loose === loose && (r.key === loose || key === loose));
    if (!row) rows.push((row = { key, loose, name, deposit: null, full: null, labeled: null }));
    if (name.length > row.name.length) row.name = name;
    row[kind] = cell;
    row.labeled ??= stated;
  }

  return {
    rows: rows.map(({ name, deposit, full, labeled }) => {
      const resolved = full ?? (labeled === null ? null : { amount: labeled, note: null });
      // 名稱寫明全款、訂金卻不低於它＝佔位價，不列（和 lib/pricing 的算法一致）
      const placeholder = labeled !== null && deposit !== null && resolved !== null && deposit.amount >= resolved.amount;
      return { name, deposit: placeholder ? null : deposit, full: resolved };
    }),
    others,
  };
}
