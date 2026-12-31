import ContentGate from "./content-gate";
import SiteFooter from "./site-footer";

// 還沒聲明年滿 18 歲的訪客看到的整個畫面：只有聲明卡片與頁尾，不含任何商品內容。
// 頁尾要在：關於本站、隱私權政策、聯絡方式在這個畫面也要找得到
export default function GateScreen(props: { badge: string; title: string; description: string }) {
  return (
    <main className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-10">
      <div className="min-h-[50vh]">
        <ContentGate {...props} />
      </div>
      <SiteFooter />
    </main>
  );
}
