import Link from "next/link";
import SiteHeader from "./site-header";
import SiteFooter from "./site-footer";
import { pageTitle } from "./site";

export const metadata = { title: pageTitle("找不到頁面") };

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-4 pb-12 sm:px-6">
        <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
          <h1 className="text-xl font-semibold text-slate-100">找不到這個頁面</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            商品可能已下架，或網址有誤。
          </p>
          <Link
            href="/"
            prefetch={false}
            className="mt-6 btn-primary px-5 py-2.5 text-sm font-medium text-white transition"
          >
            回到首頁
          </Link>
        </div>
        <SiteFooter />
      </main>
    </>
  );
}
