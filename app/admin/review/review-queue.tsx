"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export interface PendingItem {
  id: number;
  name: string;
  distributor: string;
  distributorLabel: string;
  price: number;
  imageUrl: string | null;
  contentRating: string;
}

const ACTION_LABELS: Record<string, string> = {
  approve: "✓ 上架",
  feature: "★ 上架＋精選",
  suggestive: "→ 性感系",
  adult: "→ 18+",
};

export default function ReviewQueue({ items }: { items: PendingItem[] }) {
  const router = useRouter();
  const [gone, setGone] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<number | null>(null);

  async function act(id: number, action: string) {
    setBusy(id);
    try {
      const res = await fetch("/api/admin/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      if (res.ok) {
        setGone((prev) => new Set(prev).add(id));
      }
    } finally {
      setBusy(null);
    }
  }

  const visible = items.filter((i) => !gone.has(i.id));

  if (visible.length === 0) {
    return (
      <div className="glass rounded-xl p-10 text-center">
        <p className="text-sm text-emerald-400">這一頁都處理完了！</p>
        <button
          type="button"
          onClick={() => router.refresh()}
          className="mt-4 rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-medium text-white hover:bg-sky-400"
        >
          載入下一批
        </button>
      </div>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {visible.map((item) => (
        <div key={item.id} className="glass overflow-hidden rounded-xl">
          <div className="relative aspect-square bg-[#0d1119]">
            {item.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.imageUrl} alt={item.name} loading="lazy" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
                無圖片（建議保持隱藏）
              </div>
            )}
          </div>
          <div className="p-4">
            <p className="text-[11px] text-slate-500">
              {item.distributorLabel} · NT$ {item.price.toLocaleString()}
            </p>
            <p className="mt-1 line-clamp-2 min-h-[2.6em] text-sm leading-snug text-slate-200">
              {item.name}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {Object.entries(ACTION_LABELS).map(([action, label]) => (
                <button
                  key={action}
                  type="button"
                  disabled={busy === item.id}
                  onClick={() => act(item.id, action)}
                  className={`rounded-lg px-3 py-2 text-xs font-medium transition disabled:opacity-40 ${
                    action === "approve"
                      ? "bg-sky-500 text-white hover:bg-sky-400"
                      : action === "feature"
                        ? "bg-emerald-600/80 text-white hover:bg-emerald-500"
                        : "glass glass-hover text-slate-300"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
