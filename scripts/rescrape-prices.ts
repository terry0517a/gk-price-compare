// 重抓尚未解析全款／訂金的商品頁（2026-11-06）：toyer、SCC、吉Toys 以前沒存版本，
// 其他家沒有版本資料的商品也要確認唯一版本是不是訂金。
// 用法：npx tsx scripts/rescrape-prices.ts [--distributor=ID] [--batch=6000]
// 預設各家並行（各自節流）；以 price_parsed_at 記進度，中斷後重跑從斷點續做，全部完成後無事可做。
import { getDb } from "../lib/db/client";
import { fetchHtml, PRODUCT_PARSERS } from "../lib/scrape-runner";
import { applyReparsedPrices, markPriceParsed, selectRescrapeBatch } from "../lib/price-reparse";

const THROTTLE_MS = 800;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function arg(name: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
}

async function main() {
  const only = arg("distributor");
  const batch = Number(arg("batch") ?? 6000);
  const ids = only ? [only] : Object.keys(PRODUCT_PARSERS);
  if (only && !PRODUCT_PARSERS[only]) throw new Error(`未知的代理商：${only}`);
  const db = await getDb();

  await Promise.all(
    ids.map(async (distributor) => {
      const parse = PRODUCT_PARSERS[distributor];
      const targets = await selectRescrapeBatch(db, distributor, batch);
      let ok = 0;
      let gone = 0;
      let fail = 0;
      for (const t of targets) {
        try {
          const product = parse(await fetchHtml(t.sourceUrl));
          await applyReparsedPrices(db, t.id, product, new Date().toISOString());
          ok++;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // 商品頁已下架：標記完成，不再每晚重抓；其他錯誤留到下一輪重試
          if (/: (404|410)$/.test(message)) {
            await markPriceParsed(db, t.id, new Date().toISOString());
            gone++;
          } else {
            fail++;
            if (fail <= 3) console.log(`[${distributor}]`, t.sourceUrl.slice(-40), message);
          }
        }
        await sleep(THROTTLE_MS);
      }
      console.log(`${distributor} 本批 ${targets.length} 筆：完成 ${ok}、已下架 ${gone}、失敗 ${fail}`);
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
