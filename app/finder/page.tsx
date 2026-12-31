import Link from "next/link";
import { getCachedSeriesOverview } from "@/lib/cached-listings";
import { seriesRank } from "@/lib/matching";
import SiteHeader from "../site-header";
import SiteFooter from "../site-footer";

export const dynamic = "force-dynamic";

export const metadata = { title: "依作品找公仔｜GK 比價" };

// 引導式尋找：不知道商品名稱 → 先選作品 → 回首頁看該作品全部商品圖
export default async function FinderPage() {
  const overview = await getCachedSeriesOverview();
  const seriesCards = [...overview.series].sort((a, b) => seriesRank(a.name) - seriesRank(b.name));
  const otherCount = overview.withoutSeries;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-[1700px] px-4 pb-12 sm:px-6 lg:px-10">
        <header className="pb-6 pt-10">
          <h1 className="mt-2 section-title">
            依作品找
          </h1>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-400">
            不知道商品名字時，先選這隻公仔出自哪部作品，再從列表的圖片裡認出它。如果連作品都不確定，可以逐一瀏覽，或
            <Link href="/feedback" prefetch={false} className="text-sky-400 hover:text-sky-300">
              描述特徵寄給我們
            </Link>
            幫你找。
          </p>
        </header>

        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
          {seriesCards.map(({ name, count, image }) => (
            <Link
              key={name}
              href={`/?series=${encodeURIComponent(name)}`}
              prefetch={false}
              className="glass glass-hover group overflow-hidden rounded-xl"
            >
              <div className="relative aspect-[4/3] overflow-hidden card-photo">
                {image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={image}
                    alt={name}
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.04]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
                    {name}
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 border-t-[2.5px] border-[#111] bg-white px-3 py-1.5">
                  <p className="text-sm font-black text-slate-50">{name}</p>
                  <p className="text-xs text-slate-500">{count} 件商品</p>
                </div>
              </div>
            </Link>
          ))}
          {otherCount > 0 && (
            <Link
              href="/"
              prefetch={false}
              className="glass glass-hover flex aspect-[4/3] flex-col items-center justify-center rounded-xl text-center"
            >
              <p className="text-sm font-semibold text-slate-200">其他／不確定</p>
              <p className="mt-1 text-xs text-slate-500">瀏覽全部 {overview.total} 件</p>
            </Link>
          )}
        </div>

        <SiteFooter />
      </main>
    </>
  );
}
