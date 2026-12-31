"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ageCookieString, hasAgeCookie } from "@/lib/age";

// 年齡聲明閘門：性感系與 18+ 共用同一個「我已滿 18 歲」聲明，聲明過一次兩區都能看。
// 聲明記在 cookie（lib/age.ts）。這個元件只負責畫面：要不要送出商品資料由伺服器決定，
// 沒聲明過的訪客拿到的網頁裡只有這個畫面，沒有任何商品的名稱、圖片或價格。
// 以前的做法（記在 localStorage、內容照送只是不畫出來）不沿用，以前按過的人要重新聲明一次
export const AGE_CONFIRM_LABEL = "我已滿 18 歲";

const listeners = new Set<() => void>();

function readConfirmed(): boolean {
  try {
    return hasAgeCookie(document.cookie);
  } catch {
    return false;
  }
}

/** 記下聲明。回傳有沒有記成功（瀏覽器停用 cookie 時記不住） */
export function confirmAge(): boolean {
  try {
    document.cookie = ageCookieString(location.protocol === "https:");
  } catch {
    // 寫不進去就當作沒記成功
  }
  listeners.forEach((l) => l());
  return readConfirmed();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // 在別的分頁聲明過、或按上一頁回到舊畫面時，回到這個分頁要重新看一次 cookie
  window.addEventListener("focus", listener);
  window.addEventListener("pageshow", listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("focus", listener);
    window.removeEventListener("pageshow", listener);
    document.removeEventListener("visibilitychange", listener);
  };
}

/** 這台裝置聲明過年滿 18 歲了沒（伺服器端與剛載入時一律當作還沒） */
export function useAgeConfirmed(): boolean {
  return useSyncExternalStore(subscribe, readConfirmed, () => false);
}

export default function ContentGate({
  badge,
  title,
  description,
}: {
  badge: string;
  title: string;
  description: string;
}) {
  const router = useRouter();
  const confirmed = useAgeConfirmed();
  const [blocked, setBlocked] = useState(false);
  const [stuck, setStuck] = useState(false);
  const requested = useRef(false);

  // 聲明過了：請伺服器把這一頁真正的內容送過來（這個畫面還在，就表示伺服器上次沒看到聲明）
  useEffect(() => {
    if (!confirmed || requested.current) return;
    requested.current = true;
    router.refresh();
  }, [confirmed, router]);

  // 正常情況下內容一到這個畫面就會被換掉；等太久還在，就請訪客自己重新整理
  useEffect(() => {
    if (!confirmed) return;
    const timer = window.setTimeout(() => setStuck(true), 8000);
    return () => window.clearTimeout(timer);
  }, [confirmed]);

  return (
    <div className="mx-auto mt-24 max-w-md px-5">
      <div className="glass rounded-xl p-8 text-center">
        <p className="text-xs font-medium tracking-widest text-amber-400">{badge}</p>
        <h1 className="mt-3 text-lg font-semibold text-slate-100">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">{description}</p>
        {confirmed ? (
          stuck ? (
            <div className="mt-6">
              <p className="text-sm text-slate-400">已記下聲明，但頁面沒有自動更新。</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="btn-primary mt-3 px-5 py-2.5 text-sm font-medium text-white transition"
              >
                重新整理
              </button>
            </div>
          ) : (
            <p className="mt-6 text-sm text-slate-400" role="status">
              載入中…
            </p>
          )
        ) : (
          <div className="mt-6 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => setBlocked(!confirmAge())}
              className="btn-primary px-5 py-2.5 text-sm font-medium text-white transition"
            >
              {AGE_CONFIRM_LABEL}
            </button>
            <Link
              href="/" prefetch={false}
              className="glass glass-hover rounded-lg px-5 py-2.5 text-sm text-slate-300"
            >
              返回首頁
            </Link>
          </div>
        )}
        {blocked && !confirmed && (
          <p className="mt-4 text-xs leading-relaxed text-rose-400" role="alert">
            瀏覽器沒有讓本站儲存 Cookie，所以記不住這個聲明。請允許本站使用 Cookie 後再按一次。
          </p>
        )}
      </div>
    </div>
  );
}
