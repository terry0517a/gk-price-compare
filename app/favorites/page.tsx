import SiteHeader, { PAGE_WIDTH, PAGE_GUTTER } from "../site-header";
import SiteFooter from "../site-footer";
import FavoritesList from "./favorites-list";

export const metadata = { title: "我的收藏｜GK 比價" };

export default function FavoritesPage() {
  return (
    <div>
      <SiteHeader />
      <main className={`mx-auto pb-12 ${PAGE_WIDTH} ${PAGE_GUTTER}`}>
        <header className="pb-6 pt-8">
          <h1 className="section-title text-2xl">我的收藏</h1>
          <p className="mt-3 text-xs text-slate-500">
            收藏存在你這台裝置的瀏覽器裡，不用註冊；換裝置或清除瀏覽器資料後不會保留。
          </p>
        </header>
        <FavoritesList />
        <SiteFooter />
      </main>
    </div>
  );
}
