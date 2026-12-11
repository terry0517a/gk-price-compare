// 一次性搬家：把 Turso 的全部資料複製到新的 PostgreSQL（Neon）。可重複執行（已搬過的會略過）。
// 用法：npx tsx --env-file=.env.local scripts/migrate-turso-to-postgres.ts
// 需要的設定：TURSO_DATABASE_URL、TURSO_AUTH_TOKEN（舊）與 DATABASE_URL（新）
import { createClient } from "@libsql/client";
import { createDb, databaseUrl } from "../lib/db/client";
import { copyAll } from "./lib/copy-from-turso";

async function main() {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.replace(/\s+/g, "");
  const tursoToken = process.env.TURSO_AUTH_TOKEN?.replace(/\s+/g, "");
  const targetUrl = databaseUrl();
  if (!tursoUrl) throw new Error("沒有設定 TURSO_DATABASE_URL（舊資料庫）");
  if (!targetUrl) throw new Error("沒有設定 DATABASE_URL（Neon 連線網址）");

  const source = createClient({ url: tursoUrl, authToken: tursoToken });
  console.log("連線到新資料庫，建立資料表…");
  const target = await createDb(targetUrl);

  console.log("開始複製資料：");
  const report = await copyAll(source, target, (message) => console.log(message));

  console.log("\n核對筆數（舊 → 新）：");
  let mismatch = false;
  for (const row of report) {
    const ok = row.source === row.target;
    if (!ok) mismatch = true;
    console.log(`  ${ok ? "✅" : "❌"} ${row.table}: ${row.source} → ${row.target}`);
  }
  await target.close();
  if (mismatch) {
    console.error("\n有資料表筆數不一致，請不要切換，先回報這段輸出。");
    process.exit(1);
  }
  console.log("\n全部一致，搬家完成。");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
