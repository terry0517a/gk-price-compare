// 從店家網頁的 HTML 抓東西的共用小工具（連結、某個區塊的內容）。
// 直接用 htmlparser2：爬蟲只需要這兩件事，原本的 cheerio 會多帶一串沒人修補的相依套件進來。
import { DomUtils, parseDocument } from "htmlparser2";

// 換行先統一成 \n（HTML 標準的做法，瀏覽器也這樣）：玩驛的頁面用 \r\n，不統一的話商品介紹會多出空行
const parse = (html: string) => parseDocument(html.replace(/\r\n?/g, "\n"));

/** 頁面上所有 <a> 的 href，照出現順序，只留符合條件的（實體字元已解碼） */
export function linkHrefs(html: string, accept: (href: string) => boolean): string[] {
  return DomUtils.getElementsByTagName("a", parse(html), true)
    .map((a) => a.attribs.href)
    .filter((href): href is string => Boolean(href) && accept(href));
}

/** 第一個帶有這個 class 的元素裡面的 HTML；找不到是 null */
export function innerHtmlByClass(html: string, className: string): string | null {
  const element = DomUtils.findOne(
    (el) => (el.attribs.class ?? "").split(/\s+/).includes(className),
    parse(html).children,
    true,
  );
  // utf8：只轉必要的符號，中文照原樣（預設會把中文變成 &#23610; 這種編碼）
  return element ? DomUtils.getInnerHTML(element, { encodeEntities: "utf8" }) : null;
}
