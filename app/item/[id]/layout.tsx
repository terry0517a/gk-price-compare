import { notFound } from "next/navigation";
import { loadPublicListing } from "./listing";

// 商品是否存在的判斷放在 layout，而不是只放在 page：
// page 被同層 loading.tsx 的串流邊界包住，等 page 查完資料才 notFound() 時
// 回應早已以 200 開始輸出，不存在/待審的商品會回 200（只是畫面顯示找不到）。
// layout 在邊界外先行判斷，才能真的回 404；page 內的 loading 骨架照常保留。
export default async function ItemLayout({ children, params }: LayoutProps<"/item/[id]">) {
  const { id } = await params;
  if (!(await loadPublicListing(id))) notFound();
  return children;
}
