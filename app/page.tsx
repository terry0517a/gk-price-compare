import { getDb, getAllListings, type StockStatus } from "@/lib/db/client";

export const dynamic = "force-dynamic";

const STOCK_LABELS: Record<StockStatus, string> = {
  in_stock: "現貨",
  sold_out: "售完",
  preorder: "預購",
};

const STOCK_COLORS: Record<StockStatus, string> = {
  in_stock: "bg-green-100 text-green-800",
  sold_out: "bg-gray-200 text-gray-500",
  preorder: "bg-yellow-100 text-yellow-800",
};

export default async function HomePage() {
  const db = await getDb();
  const listings = await getAllListings(db);

  return (
    <main className="mx-auto max-w-5xl p-6">
      <h1 className="mb-2 text-2xl font-bold">GK 代理商比價</h1>
      <p className="mb-6 text-sm text-gray-500">
        目前僅涵蓋 kytoyscollection 一家代理商，尚未包含其他代理商，價格資料可能非即時。
      </p>
      {listings.length === 0 ? (
        <p className="text-gray-500">
          目前沒有資料，請先執行 <code>npm run scrape -- --limit=5</code> 抓取資料。
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {listings.map((listing) => (
            <li key={listing.id} className="rounded border p-4">
              {listing.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={listing.imageUrl}
                  alt={listing.name}
                  className="mb-2 h-40 w-full object-cover"
                />
              )}
              <p className="text-sm text-gray-500">{listing.distributor}</p>
              <h2 className="font-medium">{listing.name}</h2>
              <p className="mt-1 text-lg font-semibold">
                NT$ {listing.price.toLocaleString()}
              </p>
              <span
                className={`mt-1 inline-block rounded px-2 py-0.5 text-xs ${STOCK_COLORS[listing.stockStatus]}`}
              >
                {STOCK_LABELS[listing.stockStatus]}
              </span>
              <a
                href={listing.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 block text-sm text-blue-600 underline"
              >
                前往代理商網站
              </a>
              <p className="mt-1 text-xs text-gray-400">
                更新於 {new Date(listing.scrapedAt).toLocaleString("zh-TW")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
