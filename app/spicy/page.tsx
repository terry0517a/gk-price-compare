import Link from "next/link";
import { getDb, queryListingsPage } from "@/lib/db/client";
import { getCachedFacets } from "@/lib/cached-listings";
import { listingsSearchString, parseListingsParams } from "@/lib/listings-query";
import ListingsBrowser from "../listings-browser";
import ContentGate from "../content-gate";
import SiteHeader, { PAGE_WIDTH, PAGE_GUTTER } from "../site-header";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "性感系專區｜GK 比價",
  robots: { index: false, follow: false },
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SpicyPage({ searchParams }: PageProps) {
  const query = parseListingsParams(await searchParams, "suggestive");
  const db = await getDb();
  const [page, facets] = await Promise.all([
    queryListingsPage(db, query),
    getCachedFacets("suggestive"),
  ]);

  return (
    <>
      <SiteHeader searchPath="/spicy" q={query.q} />
      <ContentGate
      storageKey="gk-spicy-confirmed"
      badge="性感系"
      title="性感系專區"
      description="本區商品風格較為性感（泳裝、兔女郎等），確定要進入嗎？"
      confirmLabel="確定進入"
    >
      <main className={`mx-auto ${PAGE_WIDTH} ${PAGE_GUTTER} py-10`}>
        <header className="mb-6">
          <Link href="/" className="text-xs text-sky-400 hover:text-sky-300">
            ← 返回首頁
          </Link>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-50">
            性感系專區
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            擦邊但未達 18+ 的商品集中在這裡，由程式自動標記，可能有遺漏或誤標。
          </p>
          <div className="scan-divider mt-6" />
        </header>

        {facets.total === 0 ? (
          <div className="glass rounded-xl p-10 text-center text-slate-400">
            <p className="text-sm">目前沒有被標記為性感系的商品。</p>
          </div>
        ) : (
          <ListingsBrowser
            key={listingsSearchString(query)}
            basePath="/spicy"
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
