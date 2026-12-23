import Link from "next/link";
import { getDb, queryListingsPage } from "@/lib/db/client";
import { getCachedFacets } from "@/lib/cached-listings";
import { listingsSearchString, parseListingsParams } from "@/lib/listings-query";
import ListingsBrowser from "../listings-browser";
import ContentGate from "../content-gate";
import SiteHeader, { PAGE_WIDTH, PAGE_GUTTER } from "../site-header";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "成人專區（18+）｜GK 比價",
  // 18+ 內容不給搜尋引擎收錄
  robots: { index: false, follow: false },
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AdultPage({ searchParams }: PageProps) {
  const query = parseListingsParams(await searchParams, "adult");
  const db = await getDb();
  const [page, facets] = await Promise.all([
    queryListingsPage(db, query),
    getCachedFacets("adult"),
  ]);

  return (
    <>
      <SiteHeader searchPath="/adult" q={query.q} />
      <ContentGate
      storageKey="gk-adult-confirmed"
      badge="18+"
      title="成人專區"
      description="本區商品含成人內容，僅限年滿 18 歲者瀏覽。"
      confirmLabel="我已滿 18 歲"
    >
      <main className={`mx-auto ${PAGE_WIDTH} ${PAGE_GUTTER} py-10`}>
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

        {facets.total === 0 ? (
          <div className="glass rounded-xl p-10 text-center text-slate-400">
            <p className="text-sm">目前沒有被標記為成人向的商品。</p>
          </div>
        ) : (
          <ListingsBrowser
            key={listingsSearchString(query)}
            basePath="/adult"
            query={query}
            initialItems={page.items}
            total={page.total}
            facets={facets}
          />
        )}
      </main>
      </ContentGate>
    </>
  );
}
