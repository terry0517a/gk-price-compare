// error.tsx 與 global-error.tsx 共用的內容。
// 兩個連結都用 <a> 整頁重新載入：出錯後的站內切換可能停在壞掉的狀態
export default function ErrorMessage({ retry }: { retry: () => void }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center px-5 text-center">
      <h1 className="text-xl font-semibold text-slate-100">網站出了一點問題</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        這一頁暫時載入失敗，請稍後再試一次。
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => retry()}
          className="btn-primary cursor-pointer px-5 py-2.5 text-sm font-medium text-white transition"
        >
          再試一次
        </button>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="btn-fav">
          回到首頁
        </a>
      </div>
    </div>
  );
}
