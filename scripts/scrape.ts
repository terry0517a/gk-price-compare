import { runScrape } from "../lib/scrape-runner";

async function main() {
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;

  console.log("Starting scrape...");
  const summary = await runScrape({ limit });
  console.log(`Found ${summary.totalFound} product URLs`);

  for (const item of summary.items) {
    if (item.ok) {
      console.log(`  OK: ${item.name} - NT$${item.price} - ${item.stockStatus}`);
    } else {
      console.error(`  FAILED: ${item.url}`, item.error);
    }
  }

  console.log(
    `Done. ${summary.success} succeeded, ${summary.failed} failed, ${summary.skipped} skipped (補款賣場).`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
