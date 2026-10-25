import Link from "next/link";
import { getDb, getAllListings } from "@/lib/db/client";
import { distributorLabel } from "@/lib/distributors";
import { isBalancePaymentListing } from "@/lib/scrapers/uninhabitedisland";
import { extractStudio, studioKey } from "@/lib/studio";
import SiteHeader from "../../site-header";
import SiteFooter from "../../site-footer";
import ReviewQueue, { type StudioGroup } from "./review-queue";
import AdminNav from "../admin-nav";

export const dynamic = "force-dynamic";

export const metadata = { title: "商品審核｜管理後台" };

// 一頁顯示幾個工作室分組（大組一次就能處理十幾件）
const GROUPS_PER_PAGE = 8;
const SAMPLES_PER_GROUP = 6;

export default async function ReviewPage() {
  const db = await getDb();
  const all = await getAllListings(db);

  // 補款賣場與無圖商品屬「永久隱藏」性質，不進審核佇列（避免誤放行）
  const pending = all
    .filter(
      (l) =>
        l.reviewStatus === "pending" &&
        l.imageUrl !== null &&
        !isBalancePaymentListing(l.name),
    )
    .sort((a, b) => a.id - b.id);

  // 依工作室分組：同工作室風格一致，看一組樣本就能決定整組
  const byStudio = new Map<string, { studio: string | null; items: typeof pending }>();
  for (const listing of pending) {
    const studio = extractStudio(listing.name);
    const key = studio ? studioKey(studio) : `__solo_${listing.id}`;
    const entry = byStudio.get(key);
    if (entry) entry.items.push(listing);
    else byStudio.set(key, { studio, items: [listing] });
  }

  // 大組優先：先處理槓桿最高的
  const sorted = [...byStudio.values()].sort((a, b) => b.items.length - a.items.length);

  const groups: StudioGroup[] = sorted.slice(0, GROUPS_PER_PAGE).map((g) => ({
    studio: g.studio,
    pendingInStudio: g.items.length,
    items: g.items.slice(0, SAMPLES_PER_GROUP).map((l) => ({
      id: l.id,
      name: l.name,
      distributorLabel: distributorLabel(l.distributor),
      price: l.price,
      imageUrl: l.imageUrl,
      studio: g.studio,
    })),
  }));

  return (
    <main className="mx-auto max-w-4xl px-4 pb-12 pt-5 sm:px-6">
      <SiteHeader />
      <header className="pb-6 pt-10">
        <p className="overline-label">
          <Link href="/admin" className="hover:text-sky-300">
            Admin
          </Link>{" "}
          / Review
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">商品審核</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          共 <span className="font-semibold text-amber-400">{pending.length}</span> 件待審，
          依工作室分組（同工作室風格一致，看樣本就能整組處理）。
          正常商品按「上架」，門面級按「上架＋精選」，擦邊按「性感系」，裸露按「18+」。
        </p>
        <AdminNav current="/admin/review" />
      </header>

      <ReviewQueue groups={groups} />

      <SiteFooter />
    </main>
  );
}
