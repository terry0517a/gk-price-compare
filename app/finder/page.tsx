import Link from "next/link";
import { getDb, getVisibleListings } from "@/lib/db/client";
import { seriesRank } from "@/lib/matching";
import SiteHeader from "../site-header";
import SiteFooter from "../site-footer";

export const dynamic = "force-dynamic";

export const metadata = { title: "用圖片找公仔｜GK Price Radar" };

// 引導式尋找：不知道商品名稱 → 先選作品 → 回首頁看該作品全部商品圖
export default async function FinderPage() {
  const db = await getDb();
  const visible = await getVisibleListings(db, "general");

  // 每個作品挑一張代表圖（優先精選商品的圖）
  const bySeries = new Map<string, { count: number; image: string | null }>();
  const sorted = [...visible].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));
  for (const l of sorted) {
    if (!l.series) continue;
    const entry = bySeries.get(l.series);
    if (entry) {
      entry.count += 1;
      if (!entry.image && l.imageUrl) entry.image = l.imageUrl;
    } else {
      bySeries.set(l.series, { count: 1, image: l.imageUrl });
    }
  }
  const seriesCards = [...bySeries.entries()].sort(
    (a, b) => seriesRank(a[0]) - seriesRank(b[0]),
  );
  const otherCount = visible.filter((l) => !l.series).length;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 pb-12 sm:px-6">
        <header className="pb-6 pt-10">
          <p className="overline-label">Finder</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">
            不知道名字？用圖片找
          </h1>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-400">
            先選這隻公仔出自哪部作品，再從圖片裡認出它。如果連作品都不確定，
            可以逐一瀏覽，或{" "}
            <Link href="/feedback" className="text-sky-400 hover:text-sky-300">
              描述特徵寄給我們
            </Link>
            幫你找。
          </p>
        </header>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {seriesCards.map(([name, info]) => (
            <Link
              key={name}
              href={`/?series=${encodeURIComponent(name)}`}
              className="glass glass-hover group overflow-hidden rounded-xl"
            >
              <div className="relative aspect-[4/3] overflow-hidden bg-[#0d1119]">
                {info.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={info.image}
                    alt={name}
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.04]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
                    {name}
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-3 pb-2 pt-8">
                  <p className="text-sm font-semibold text-white">{name}</p>
                  <p className="text-[11px] text-slate-300">{info.count} 件商品</p>
                </div>
              </div>
            </Link>
          ))}
          {otherCount > 0 && (
            <Link
              href="/"
              className="glass glass-hover flex aspect-[4/3] flex-col items-center justify-center rounded-xl text-center"
            >
              <p className="text-sm font-semibold text-slate-200">其他／不確定</p>
              <p className="mt-1 text-[11px] text-slate-500">瀏覽全部 {visible.length} 件</p>
            </Link>
          )}
        </div>

        <SiteFooter />
      </main>
    </>
  );
}
