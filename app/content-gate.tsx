"use client";

import Link from "next/link";
import { useCallback, useSyncExternalStore } from "react";

// 進入確認閘門（18+ 與性感系共用）。確認結果記在 localStorage；
// 無痕模式存不了時以記憶體備援，本次瀏覽內有效。
interface GateStore {
  listeners: Set<() => void>;
  memory: boolean;
}

const stores = new Map<string, GateStore>();

function getStore(key: string): GateStore {
  let store = stores.get(key);
  if (!store) {
    store = { listeners: new Set(), memory: false };
    stores.set(key, store);
  }
  return store;
}

function readConfirmed(key: string): boolean {
  if (getStore(key).memory) return true;
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

// 寫入放在元件外：React 不允許在 hook 回呼裡改動已交給 hook 的物件
// （store 是 useCallback 的依賴），改由模組層函式持有並通知訂閱者。
function confirmGate(key: string): void {
  const store = getStore(key);
  store.memory = true;
  try {
    localStorage.setItem(key, "1");
  } catch {
    // 存不了就只靠記憶體備援
  }
  store.listeners.forEach((l) => l());
}

export default function ContentGate({
  storageKey,
  badge,
  title,
  description,
  confirmLabel,
  children,
}: {
  storageKey: string;
  badge: string;
  title: string;
  description: string;
  confirmLabel: string;
  children: React.ReactNode;
}) {
  const store = getStore(storageKey);

  const subscribe = useCallback(
    (listener: () => void) => {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    [store],
  );

  const confirmed = useSyncExternalStore(
    subscribe,
    () => readConfirmed(storageKey),
    () => false,
  );

  const confirm = useCallback(() => confirmGate(storageKey), [storageKey]);

  if (!confirmed) {
    return (
      <div className="mx-auto mt-24 max-w-md px-5">
        <div className="glass rounded-xl p-8 text-center">
          <p className="text-xs font-medium tracking-widest text-amber-400">{badge}</p>
          <h1 className="mt-3 text-lg font-semibold text-slate-100">{title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">{description}</p>
          <div className="mt-6 flex justify-center gap-3">
            <button
              type="button"
              onClick={confirm}
              className="rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-sky-400"
            >
              {confirmLabel}
            </button>
            <Link
              href="/"
              className="glass glass-hover rounded-lg px-5 py-2.5 text-sm text-slate-300"
            >
              返回首頁
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
