import { describe, expect, it } from "vitest";
import { innerHtmlByClass, linkHrefs } from "../../lib/scrapers/html";

describe("linkHrefs", () => {
  it("照順序取出符合條件的連結，實體字元會解碼", () => {
    const html = `<A HREF='/products/a?x=1&amp;y=2'>a</A><a>沒有連結</a><a href="/blogs/b">b</a><div><a class="c" href=/products/c>c</a></div>`;
    expect(linkHrefs(html, (h) => h.startsWith("/products/"))).toEqual(["/products/a?x=1&y=2", "/products/c"]);
  });

  it("註解和 script 裡的假連結不算", () => {
    const html = `<!-- <a href="/products/x">x</a> --><script>var s = '<a href="/products/y">y</a>';</script>`;
    expect(linkHrefs(html, () => true)).toEqual([]);
  });
});

describe("innerHtmlByClass", () => {
  it("取第一個符合的區塊，class 要完全相同、可以和別的 class 並列", () => {
    const html = `<div class="product-description-title">標題</div>
      <div class="box product-description"><p>尺寸 30cm</p><br>材質</div><div class="product-description">第二個</div>`;
    expect(innerHtmlByClass(html, "product-description")).toBe("<p>尺寸 30cm</p><br>材質");
  });

  it("\\r\\n 換行統一成 \\n（玩驛的頁面）", () => {
    expect(innerHtmlByClass('<div class="product-description">品牌\r\n尺寸\r材質</div>', "product-description")).toBe("品牌\n尺寸\n材質");
  });

  it("找不到是 null", () => {
    expect(innerHtmlByClass("<p>x</p>", "product-description")).toBeNull();
  });
});
