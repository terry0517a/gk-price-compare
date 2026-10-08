import Link from "next/link";
import { getDb, getAllListings } from "@/lib/db/client";
import ListingsBrowser from "../listings-browser";
import AdultGate from "./adult-gate";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "成人專區（18+）｜GK PRICE RADAR",
  // 18+ 內容不給搜尋引擎收錄
  robots: { index: false, follow: false },
};

export default async function AdultPage() {
  const db = await getDb();
  const adultListings = (await getAllListings(db)).filter((l) => l.isAdult);

  return (
    <AdultGate>
      <main className="mx-auto max-w-7xl px-5 py-10">
        <header className="mb-8">
          <Link href="/" className="font-mono text-xs text-sky-400/80 hover:text-sky-300">
            ← 返回首頁
          </Link>
          <div className="mt-3 flex items-baseline gap-3">
            <h1 className="text-2xl font-bold tracking-tight">
              <span className="neon-text">成人專區</span>
            </h1>
            <span className="font-mono text-xs tracking-[0.3em] text-amber-400/70">18+</span>
          </div>
          <p className="mt-2 text-sm text-slate-400">
            此區商品由程式自動標記，可能有遺漏或誤標。
          </p>
          <div className="scan-divider mt-6" />
        </header>

        {adultListings.length === 0 ? (
          <div className="glass rounded-2xl p-10 text-center text-slate-400">
            <p className="font-mono text-sm">EMPTY</p>
            <p className="mt-2 text-sm">目前沒有被標記為成人向的商品。</p>
          </div>
        ) : (
          <ListingsBrowser listings={adultListings} />
        )}
      </main>
    </AdultGate>
  );
}
