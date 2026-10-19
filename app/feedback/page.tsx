import SiteHeader from "../site-header";
import SiteFooter from "../site-footer";
import FeedbackForm from "./feedback-form";

export const metadata = { title: "問題回報｜GK Price Radar" };

export default function FeedbackPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 pb-12 pt-5 sm:px-6">
      <SiteHeader />

      <header className="pb-6 pt-10">
        <p className="overline-label">Feedback</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">
          問題回報與建議
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          發現價格不對、商品分類錯誤、想要新功能或新代理商，都歡迎告訴我們。
          也可以直接來信{" "}
          <a
            href="mailto:gkcollectorwork@gmail.com"
            className="text-sky-400 hover:text-sky-300"
          >
            gkcollectorwork@gmail.com
          </a>
          。
        </p>
      </header>

      <FeedbackForm />

      <SiteFooter />
    </main>
  );
}
