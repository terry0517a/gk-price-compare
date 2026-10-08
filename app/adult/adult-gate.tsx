"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "gk-adult-confirmed";

// localStorage 當作外部 store：伺服器端一律視為未確認，客戶端水合後讀真實值
let listeners: (() => void)[] = [];

function subscribe(listener: () => void): () => void {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}

// 無痕模式等 localStorage 不可用時的備援：只在本次瀏覽有效
let confirmedInMemory = false;

function readConfirmed(): boolean {
  if (confirmedInMemory) return true;
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function confirmAdult(): void {
  confirmedInMemory = true;
  try {
    localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // 存不了就只靠記憶體備援，本次瀏覽內有效
  }
  listeners.forEach((l) => l());
}

export default function AdultGate({ children }: { children: React.ReactNode }) {
  const confirmed = useSyncExternalStore(subscribe, readConfirmed, () => false);

  if (!confirmed) {
    return (
      <div className="mx-auto mt-24 max-w-md px-5">
        <div className="glass rounded-2xl p-8 text-center">
          <p className="font-mono text-sm tracking-widest text-amber-300">18+ ONLY</p>
          <h1 className="mt-3 text-lg font-semibold text-slate-100">成人專區</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            本區商品含成人內容，僅限年滿 18 歲者瀏覽。
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <button
              type="button"
              onClick={confirmAdult}
              className="glass glass-hover rounded-xl border-amber-400/40 px-5 py-2.5 text-sm font-medium text-amber-200"
            >
              我已滿 18 歲
            </button>
            <Link
              href="/"
              className="glass glass-hover rounded-xl px-5 py-2.5 text-sm text-slate-300"
            >
              離開
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
