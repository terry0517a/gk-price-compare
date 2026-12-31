import SiteHeader from "../site-header";
import SiteFooter from "../site-footer";
import FeedbackForm from "./feedback-form";
import { itemPrefill } from "./form-logic";

export const metadata = { title: "聯絡我們｜GK 比價" };

interface PageProps {
  searchParams: Promise<{ type?: string; item?: string | string[] }>;
}

export default async function FeedbackPage({ searchParams }: PageProps) {
  const { type, item } = await searchParams;
  const initialCategory = type === "partnership" ? "partnership" : "issue";
  const initialMessage = itemPrefill(item);
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-4 pb-12 sm:px-6">
        <header className="pb-6 pt-10">
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">
            {initialCategory === "partnership" ? "合作邀約" : "聯絡我們"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            {initialCategory === "partnership"
              ? "代理商、工作室或其他合作提案，請留下 Email，我們會直接回信給你。"
              : "發現價格不對、商品分類錯誤、想要新功能或新代理商，都歡迎告訴我們。"}
            也可以直接來信{" "}
            <a
              href="mailto:tslw.team@gmail.com"
              className="text-sky-400 hover:text-sky-300"
            >
              tslw.team@gmail.com
            </a>
            。
          </p>
        </header>

        <FeedbackForm key={initialMessage} initialCategory={initialCategory} initialMessage={initialMessage} />

        <SiteFooter />
      </main>
    </>
  );
}
