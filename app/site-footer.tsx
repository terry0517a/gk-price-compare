import Link from "next/link";
import { DISTRIBUTOR_INFO, distributorLabel } from "@/lib/distributors";
import { LogoMark } from "./site-header";

const CONTACT_EMAIL = "gkcollectorwork@gmail.com";

// 全站共用頁尾：品牌、聯絡方式、分區入口、免責聲明
export default function SiteFooter() {
  const distributorNames = Object.keys(DISTRIBUTOR_INFO)
    .map((id) => distributorLabel(id))
    .join("、");

  return (
    <footer className="mt-16">
      <div className="scan-divider mb-6" />
      <div className="grid gap-6 sm:grid-cols-3">
        <div>
          <div className="flex items-center gap-2">
            <LogoMark size={18} />
            <span className="font-mono text-xs tracking-[0.22em] text-slate-300">
              GK PRICE RADAR
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            GK 雕像比價雷達
            <span className="ml-2 font-mono text-[10px] text-slate-600">v1.3</span>
          </p>
        </div>

        <div>
          <p className="overline-label">分區</p>
          <ul className="mt-2 space-y-1.5 text-xs">
            <li>
              <Link href="/" className="text-slate-400 hover:text-slate-200">
                全部商品
              </Link>
            </li>
            <li>
              <Link href="/spicy" className="text-slate-400 hover:text-slate-200">
                性感系專區
              </Link>
            </li>
            <li>
              <Link href="/adult" className="text-slate-400 hover:text-slate-200">
                成人專區（18+）
              </Link>
            </li>
            <li>
              <Link href="/about" className="text-slate-400 hover:text-slate-200">
                關於本站與免責聲明
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <p className="overline-label">聯絡</p>
          <ul className="mt-2 space-y-1.5 text-xs">
            <li>
              <Link href="/feedback" className="text-slate-400 hover:text-slate-200">
                問題回報
              </Link>
              <span className="ml-1.5 text-slate-600">資料有誤、功能建議</span>
            </li>
            <li>
              <Link
                href="/feedback?type=partnership"
                className="text-emerald-400 hover:text-emerald-300"
              >
                合作邀約
              </Link>
              <span className="ml-1.5 text-slate-600">代理商、工作室洽談</span>
            </li>
          </ul>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            或直接來信：
            <br />
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-sky-400 hover:text-sky-300">
              {CONTACT_EMAIL}
            </a>
          </p>
        </div>
      </div>
      <p className="mt-6 text-[11px] leading-relaxed text-slate-600">
        目前涵蓋 {distributorNames}，未涵蓋全部市場；價格與庫存以代理商官網為準。本站僅為比價工具，非銷售方，不經手任何交易。
      </p>
    </footer>
  );
}
