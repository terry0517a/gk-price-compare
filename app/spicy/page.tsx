import Link from "next/link";
import { getCachedFacets, getListingsPage } from "@/lib/cached-listings";
import { listingsSearchString, parseListingsParams } from "@/lib/listings-query";
import ListingsBrowser from "../listings-browser";
import GateScreen from "../gate-screen";
import { ageConfirmed } from "@/lib/age-server";
import SiteHeader, { PAGE_WIDTH, PAGE_GUTTER } from "../site-header";
import SiteFooter from "../site-footer";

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
  // 還沒聲明年滿 18 歲：只送出聲明畫面，商品資料不查、也不送
  if (!(await ageConfirmed())) {
    return (
      <>
        <SiteHeader searchPath="/spicy" q={query.q} />
        <GateScreen
          badge="性感系"
          title="性感系專區"
          description="本區是泳裝、兔女郎等風格較為性感的商品，僅限年滿 18 歲者瀏覽。"
        />
      </>
    );
  }
  const [page, facets] = await Promise.all([
    getListingsPage(query),
    getCachedFacets("suggestive"),
  ]);

  return (
    <>
      <SiteHeader searchPath="/spicy" q={query.q} />
      <main className={`mx-auto ${PAGE_WIDTH} ${PAGE_GUTTER} py-10`}>
        <header className="mb-6">
          <Link href="/" prefetch={false} className="text-xs text-sky-400 hover:text-sky-300">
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

        <SiteFooter />
      </main>
    </>
  );
}
