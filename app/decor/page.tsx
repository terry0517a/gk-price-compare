import Link from "next/link";
import { getDb, queryListingsPage } from "@/lib/db/client";
import { getCachedFacets } from "@/lib/cached-listings";
import { listingsSearchString, parseListingsParams } from "@/lib/listings-query";
import ListingsBrowser from "../listings-browser";
import SiteHeader, { PAGE_WIDTH, PAGE_GUTTER } from "../site-header";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "框畫・周邊｜GK 比價",
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function DecorPage({ searchParams }: PageProps) {
  const query = parseListingsParams(await searchParams, "general", "decor");
  const db = await getDb();
  const [page, facets] = await Promise.all([
    queryListingsPage(db, query),
    getCachedFacets("general", "decor"),
  ]);

  return (
    <>
      <SiteHeader searchPath="/decor" q={query.q} />
      <main className={`mx-auto ${PAGE_WIDTH} ${PAGE_GUTTER} py-10`}>
        <header className="mb-6">
          <Link href="/" className="text-xs text-sky-400 hover:text-sky-300">
            ← 返回首頁
          </Link>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-50">
            框畫・周邊
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            裝飾畫、卡磚、冰箱貼這類不是公仔的商品集中在這裡，依品名自動分類。
          </p>
          <div className="scan-divider mt-6" />
        </header>

        {facets.total === 0 ? (
          <div className="glass rounded-xl p-10 text-center text-slate-400">
            <p className="text-sm">目前沒有框畫或周邊商品。</p>
          </div>
        ) : (
          <ListingsBrowser
            key={listingsSearchString(query)}
            basePath="/decor"
            query={query}
            initialItems={page.items}
            total={page.total}
            facets={facets}
          />
        )}
      </main>
    </>
  );
}
