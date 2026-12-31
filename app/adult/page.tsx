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
  title: "成人專區（18+）｜GK 比價",
  // 18+ 內容不給搜尋引擎收錄
  robots: { index: false, follow: false },
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AdultPage({ searchParams }: PageProps) {
  const query = parseListingsParams(await searchParams, "adult");
  // 還沒聲明年滿 18 歲：只送出聲明畫面，商品資料不查、也不送
  if (!(await ageConfirmed())) {
    return (
      <>
        <SiteHeader searchPath="/adult" q={query.q} />
        <GateScreen
          badge="18+"
          title="成人專區"
          description="本區商品含成人內容，僅限年滿 18 歲者瀏覽。"
        />
      </>
    );
  }
  const [page, facets] = await Promise.all([
    getListingsPage(query),
    getCachedFacets("adult"),
  ]);

  return (
    <>
      <SiteHeader searchPath="/adult" q={query.q} />
      <main className={`mx-auto ${PAGE_WIDTH} ${PAGE_GUTTER} py-10`}>
        <header className="mb-6">
          <Link href="/" prefetch={false} className="text-xs text-sky-400 hover:text-sky-300">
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

        <SiteFooter />
      </main>
    </>
  );
}
