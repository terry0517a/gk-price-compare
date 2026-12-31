import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isAdminRequest } from "@/lib/admin-auth";

// 後台每一頁都經過這裡。密碼在 proxy.ts 已經驗過一次，這裡再驗一次：
// 只靠 proxy 一道的話，哪天路徑比對有漏洞（Next.js 過去出過這類問題），後台就整個敞開。
// 讀了請求標頭，後台頁面也因此一律即時產生、不會被快取
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  if (!isAdminRequest(await headers())) notFound();
  return children;
}
