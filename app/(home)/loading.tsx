// 首頁載入骨架：伺服器撈資料時先給版面輪廓，不再空白等待。
// 放在 (home) 路由群組內只包首頁：若放在 app/ 根層會包住所有路由，
// 商品頁的 notFound() 會在串流開始後才觸發，HTTP 狀態碼變成 200 而不是 404。
export default function HomeLoading() {
  return (
    <main className="mx-auto max-w-[1700px] px-4 py-10 sm:px-6 lg:px-10">
      <div className="mb-8">
        <div className="skeleton h-10 w-72 max-w-full" />
        <div className="skeleton mt-3 h-4 w-80 max-w-full" />
        <div className="scan-divider mt-6" />
      </div>

      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-[72px]" />
        ))}
      </div>

      <div className="skeleton mb-4 h-11 w-full" />
      <div className="mb-8 flex gap-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="skeleton h-7 w-16 rounded-full" />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="overflow-hidden rounded-2xl">
            <div className="skeleton aspect-square rounded-none" />
            <div className="space-y-2 p-4">
              <div className="skeleton h-4 w-20 rounded-full" />
              <div className="skeleton h-4 w-full" />
              <div className="skeleton h-6 w-24" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
