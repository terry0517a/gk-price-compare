import Link from "next/link";
import { getCachedFacets, getListingsPage } from "@/lib/cached-listings";
import { listingsSearchString, parseListingsParams } from "@/lib/listings-query";
import ListingsBrowser from "../listings-browser";
import SiteHeader, { PAGE_WIDTH, PAGE_GUTTER } from "../site-header";
import SiteFooter from "../site-footer";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "框畫・周邊｜GK 比價",
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function DecorPage({ searchParams }: PageProps) {
  const query = parseListingsParams(await searchParams, "general", "decor");
  const [page, facets] = await Promise.all([
    getListingsPage(query),
    getCachedFacets("general", "decor"),
  ]);

  return (
    <>
      <SiteHeader searchPath="/decor" q={query.q} />
      <main className={`mx-auto ${PAGE_WIDTH} ${PAGE_GUTTER} py-10`}>
        <header className="mb-6">
          <Link href="/" prefetch={false} className="inline-flex min-h-10 items-center text-xs text-sky-400 hover:text-sky-300">
            ← 返回首頁
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-50">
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

        <SiteFooter />
      </main>
    </>
  );
}
