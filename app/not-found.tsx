import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-5 text-center">
      <p className="overline-label">404 Not Found</p>
      <h1 className="mt-3 text-xl font-semibold text-slate-100">找不到這個頁面</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        商品可能已下架，或網址有誤。
      </p>
      <Link
        href="/"
        className="mt-6 rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-sky-400"
      >
        回到首頁
      </Link>
    </main>
  );
}
