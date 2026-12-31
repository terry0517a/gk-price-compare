import Link from "next/link";

// 後台共用導覽：三個功能隨時可切換（避免進了子頁就找不到其他功能）
const LINKS: [string, string][] = [
  ["/admin", "總覽"],
  ["/admin/review", "商品審核"],
  ["/admin/feedback", "回報信箱"],
  ["/admin/progress", "回填進度"],
];

export default function AdminNav({ current }: { current: string }) {
  return (
    <nav className="mt-4 flex flex-wrap gap-2">
      {LINKS.map(([href, label]) => (
        <Link
          key={href}
          href={href} prefetch={false}
          className={`rounded-lg border px-3 py-1.5 text-xs transition ${
            href === current
              ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
              : "border-slate-600/50 text-slate-400 hover:border-sky-400/40 hover:text-sky-300"
          }`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
