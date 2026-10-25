import Link from "next/link";
import { getDb, getAllListings } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";
import SiteHeader from "../../site-header";
import SiteFooter from "../../site-footer";
import { isBalancePaymentListing } from "@/lib/scrapers/uninhabitedisland";
import ReviewQueue from "./review-queue";

export const dynamic = "force-dynamic";

export const metadata = { title: "商品審核｜管理後台" };

const PAGE_SIZE = 20;

export default async function ReviewPage() {
  const db = await getDb();
  const all = await getAllListings(db);
  // 補款賣場與無圖商品是「永久隱藏」性質，不進審核佇列（避免誤放行）
  const pending = all
    .filter(
      (l) =>
        l.reviewStatus === "pending" &&
        l.imageUrl !== null &&
        !isBalancePaymentListing(l.name),
    )
    .sort((a, b) => a.id - b.id);

  const items = pending.slice(0, PAGE_SIZE).map((l) => ({
    id: l.id,
    name: l.name,
    distributor: l.distributor,
    distributorLabel: distributorLabel(l.distributor),
    price: l.price,
    imageUrl: l.imageUrl,
    contentRating: l.contentRating,
  }));

  return (
    <main className="mx-auto max-w-3xl px-4 pb-12 pt-5 sm:px-6">
      <SiteHeader />
      <header className="pb-6 pt-10">
        <p className="overline-label">
          <Link href="/admin" className="hover:text-sky-300">Admin</Link> / Review
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">商品審核</h1>
        <p className="mt-2 text-sm text-slate-400">
          共 <span className="font-semibold text-amber-400">{pending.length}</span>{" "}
          件待審（一次顯示 {PAGE_SIZE} 件，從最早的開始）。看圖判斷：正常商品按「上架」，
          門面級按「上架＋精選」，擦邊按「性感系」，裸露按「18+」。不確定就先跳過。
        </p>
      </header>

      <ReviewQueue items={items} />

      <SiteFooter />
    </main>
  );
}
