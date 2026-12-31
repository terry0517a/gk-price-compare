import { buildVersionTable, type PriceCell } from "./version-rows";
import type { ProductVariant } from "@/lib/scrapers/types";

const COLUMNS = [
  { key: "deposit", title: "訂金" },
  { key: "full", title: "全款" },
] as const;

const money = (n: number) => `NT$ ${n.toLocaleString()}`;

export default function VersionPrices({ variants }: { variants: ProductVariant[] }) {
  const { rows, others } = buildVersionTable(variants);
  const columns = COLUMNS.filter((c) => rows.some((r) => r[c.key]))
    // 整欄的運費說明都一樣時寫在欄位標題下一次就好，不一樣才逐格寫
    .map((c) => {
      const notes = new Set(rows.flatMap((r) => (r[c.key] ? [(r[c.key] as PriceCell).note] : [])));
      return { ...c, note: notes.size === 1 ? [...notes][0] : null, perCell: notes.size > 1 };
    });

  return (
    <div className="px-5 py-2">
      {rows.length > 0 && (
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-400/30 text-xs text-slate-500">
              <th className="py-2 text-left font-medium">版本</th>
              {columns.map((c) => (
                <th key={c.key} className="py-2 pl-3 text-right align-bottom font-medium">
                  {c.title}
                  {c.note && <span className="block text-xs font-normal">{c.note}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b border-slate-400/10 last:border-0">
                <td className="py-2.5 text-slate-400">{row.name || (rows.length === 1 ? "單一版本" : "未註明版本")}</td>
                {columns.map((c) => {
                  const cell = row[c.key];
                  return (
                    <td key={c.key} className="py-2.5 pl-3 text-right align-top">
                      <span className="whitespace-nowrap font-semibold text-slate-100">
                        {cell ? money(cell.amount) : "—"}
                      </span>
                      {c.perCell && cell?.note && (
                        <span className="block text-xs text-slate-500">{cell.note}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {others.length > 0 && (
        <>
          {rows.length > 0 && <p className="mt-4 text-xs font-medium text-slate-500">其他付款項目</p>}
          <ul>
            {others.map((o) => (
              <li
                key={`${o.label}-${o.amount}`}
                className="flex items-baseline justify-between gap-4 border-b border-slate-400/10 py-2.5 last:border-0"
              >
                <span className="min-w-0 text-sm text-slate-400">
                  {o.tag && (
                    <span className="mr-2 rounded border border-slate-500/40 px-1.5 py-px text-xs text-slate-300">
                      {o.tag}
                    </span>
                  )}
                  {o.label}
                </span>
                <span className="shrink-0 text-sm font-semibold text-slate-100">{money(o.amount)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
