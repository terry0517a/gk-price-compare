import Link from "next/link";
import { getDb, getListingsSummary } from "@/lib/db/client";
import ListingsBrowser from "../listings-browser";
import ContentGate from "../content-gate";
import SiteHeader from "../site-header";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "成人專區（18+）｜GK Price Radar",
  // 18+ 內容不給搜尋引擎收錄
  robots: { index: false, follow: false },
};

export default async function AdultPage() {
  const db = await getDb();
  const adultListings = (await getListingsSummary(db)).filter(
    (l) => l.contentRating === "adult" && l.reviewStatus === "approved",
  );

  return (
    <>
      <div className="mx-auto max-w-7xl px-4 pt-5 sm:px-6">
        <SiteHeader />
      </div>
      <ContentGate
      storageKey="gk-adult-confirmed"
      badge="18+"
      title="成人專區"
      description="本區商品含成人內容，僅限年滿 18 歲者瀏覽。"
      confirmLabel="我已滿 18 歲"
    >
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <header className="mb-6">
          <Link href="/" className="text-xs text-sky-400 hover:text-sky-300">
            ← 返回首頁
          </Link>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-50">
            成人專區 <span className="text-sm font-normal text-amber-400">18+</span>
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            此區商品由程式自動標記，可能有遺漏或誤標。
          </p>
          <div className="scan-divider mt-6" />
        </header>

        {adultListings.length === 0 ? (
          <div className="glass rounded-xl p-10 text-center text-slate-400">
            <p className="text-sm">目前沒有被標記為成人向的商品。</p>
          </div>
        ) : (
          <ListingsBrowser listings={adultListings} />
        )}
      </main>
      </ContentGate>
    </>
  );
}
