// 審核用聯絡表：把待審商品拼成一張編號縮圖表，一眼看完整組。
// 用法：npx tsx scripts/contact-sheet.ts [--studio=名稱] [--limit=24] [--out=路徑]
// 產出的 PNG 供人（或我）一次檢視，再用 id 批次處理。
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { getDb, getAllListings } from "../lib/db/client";
import { extractStudio, studioKey } from "../lib/studio";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

async function main() {
  const studioArg = process.argv.find((a) => a.startsWith("--studio="))?.split("=")[1];
  const limit = Number(process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? 24);
  const out =
    process.argv.find((a) => a.startsWith("--out="))?.split("=")[1] ??
    path.join(process.cwd(), "contact-sheet.png");

  const db = await getDb();
  const pending = (await getAllListings(db))
    .filter((l) => l.reviewStatus === "pending" && l.imageUrl)
    .filter((l) => {
      if (!studioArg) return true;
      const studio = extractStudio(l.name);
      return studio !== null && studioKey(studio) === studioKey(studioArg);
    })
    .slice(0, limit);

  if (pending.length === 0) {
    console.log("沒有符合條件的待審商品");
    process.exit(0);
  }

  const cards = pending
    .map(
      (l) => `
    <figure>
      <img src="${l.imageUrl}" loading="eager" />
      <figcaption><b>${l.id}</b> ${l.name.replace(/[<>]/g, "").slice(0, 38)}</figcaption>
    </figure>`,
    )
    .join("");

  const html = `<!doctype html><meta charset="utf-8">
<style>
  body { margin: 0; padding: 12px; background: #0b0e14; color: #cbd5e1;
         font: 12px/1.35 -apple-system, "PingFang TC", sans-serif; }
  .grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
  figure { margin: 0; }
  img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 6px; background: #11151f; }
  figcaption { margin-top: 3px; font-size: 10px; color: #94a3b8;
               display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  b { color: #38bdf8; }
</style>
<div class="grid">${cards}</div>`;

  const tmp = path.join(process.cwd(), ".contact-sheet.html");
  fs.writeFileSync(tmp, html);

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 800 });
  await page.goto(`file://${tmp}`, { waitUntil: "networkidle2", timeout: 120_000 });
  await page.screenshot({ path: out as `${string}.png`, fullPage: true });
  await browser.close();
  fs.unlinkSync(tmp);

  console.log(`聯絡表已產生：${out}（${pending.length} 件）`);
  console.log("ids:", pending.map((l) => l.id).join(","));
  process.exit(0);
}

main();
