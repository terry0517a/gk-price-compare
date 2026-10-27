"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export interface PendingItem {
  id: number;
  name: string;
  distributorLabel: string;
  price: number;
  imageUrl: string | null;
  studio: string | null;
}

export interface StudioGroup {
  studio: string | null; // null＝無法辨識工作室，逐件處理
  items: PendingItem[];
  pendingInStudio: number; // 這家工作室在整個佇列裡的待審總數
}

const ACTIONS: [string, string, string][] = [
  ["approve", "✓ 上架", "bg-sky-500 text-white hover:bg-sky-400"],
  ["feature", "★ 上架＋精選", "bg-emerald-600/80 text-white hover:bg-emerald-500"],
  ["suggestive", "→ 性感系", "glass glass-hover text-slate-300"],
  ["adult", "→ 18+", "glass glass-hover text-slate-300"],
];

export default function ReviewQueue({ groups }: { groups: StudioGroup[] }) {
  const router = useRouter();
  const [doneItems, setDoneItems] = useState<Set<number>>(new Set());
  const [doneStudios, setDoneStudios] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);

  async function act(payload: { id?: number; studio?: string }, action: string) {
    const key = payload.studio ?? String(payload.id);
    setBusy(key);
    try {
      const res = await fetch("/api/admin/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, action }),
      });
      if (!res.ok) return;
      if (payload.studio) {
        setDoneStudios((prev) => new Set(prev).add(payload.studio!));
      } else if (payload.id !== undefined) {
        setDoneItems((prev) => new Set(prev).add(payload.id!));
      }
    } finally {
      setBusy(null);
    }
  }

  const visible = groups.filter((g) => {
    if (g.studio && doneStudios.has(g.studio)) return false;
    return g.items.some((i) => !doneItems.has(i.id));
  });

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
    <div className="space-y-8">
      {visible.map((group) => {
        const items = group.items.filter((i) => !doneItems.has(i.id));
        const groupKey = group.studio ?? "(unknown)";
        const isBulk = Boolean(group.studio) && group.pendingInStudio > 1;
        return (
          <section key={groupKey}>
            <div className="mb-2.5 flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-medium text-slate-200">
                {group.studio ?? "未標示工作室"}
              </h2>
              <span className="text-xs text-slate-500">
                佇列中 {group.pendingInStudio} 件
              </span>
              {isBulk && (
                <div className="ml-auto flex gap-2">
                  <button
                    type="button"
                    disabled={busy === groupKey}
                    onClick={() => act({ studio: group.studio! }, "approve")}
                    className="rounded-lg bg-sky-500/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-400 disabled:opacity-40"
                  >
                    {busy === groupKey ? "處理中…" : `整組上架（${group.pendingInStudio}）`}
                  </button>
                  <button
                    type="button"
                    disabled={busy === groupKey}
                    onClick={() => act({ studio: group.studio! }, "adult")}
                    className="glass glass-hover rounded-lg px-3 py-1.5 text-xs text-slate-300 disabled:opacity-40"
                  >
                    {busy === groupKey ? "…" : "整組 18+"}
                  </button>
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              {items.map((item) => (
                <div key={item.id} className="glass overflow-hidden rounded-xl">
                  <div className="relative aspect-square bg-[#0d1119]">
                    {item.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center p-2 text-center text-xs text-slate-600">
                        無圖片（建議保持隱藏）
                      </div>
                    )}
                  </div>
                  <div className="p-3">
                    <p className="text-[11px] text-slate-500">
                      {item.distributorLabel} · NT$ {item.price.toLocaleString()}
                    </p>
                    <p className="mt-1 line-clamp-2 min-h-[2.6em] text-xs leading-snug text-slate-300">
                      {item.name}
                    </p>
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                      {ACTIONS.map(([action, label, cls]) => (
                        <button
                          key={action}
                          type="button"
                          disabled={busy === String(item.id)}
                          onClick={() => act({ id: item.id }, action)}
                          className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition disabled:opacity-40 ${cls}`}
                        >
                          {busy === String(item.id) ? "…" : label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
