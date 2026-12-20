// 商品詳細頁載入骨架
export default function ItemLoading() {
  return (
    <main className="mx-auto max-w-7xl px-4 py-10 sm:px-5">
      <div className="skeleton h-4 w-24" />

      <div className="glass mt-4 grid gap-6 rounded-2xl p-6 sm:grid-cols-2">
        <div className="skeleton aspect-square" />
        <div className="space-y-4">
          <div className="flex gap-2">
            <div className="skeleton h-6 w-20 rounded-full" />
            <div className="skeleton h-6 w-14 rounded-full" />
          </div>
          <div className="skeleton h-6 w-full" />
          <div className="skeleton h-6 w-3/4" />
          <div className="skeleton h-10 w-40" />
          <div className="skeleton h-12 w-full sm:w-56" />
        </div>
      </div>

      <div className="mt-10 space-y-3">
        <div className="skeleton h-4 w-44" />
        <div className="scan-divider" />
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="skeleton h-[88px]" />
        ))}
      </div>
    </main>
  );
}
