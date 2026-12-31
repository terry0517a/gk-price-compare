// 整理步驟（分級、配對、分組）的全庫互斥：每日抓取、補抓、重抓的結尾都會整理，
// 兩個同時跑時會各自拿舊資料算分組、互相覆蓋。
import type { Db } from "./db/driver";

// 隨便挑的固定數字，只要全專案唯一即可
const ENRICH_LOCK_KEY = 74_120_301;
const KEEPALIVE_MS = 30_000;
const WAIT_LIMIT = "20min";

// 內嵌的 PGlite 只有一條連線：在交易裡等別的查詢會卡死自己，而且本來就不會有第二個程式
async function isEmbedded(db: Db): Promise<boolean> {
  const { rows } = await db.execute("SELECT version() AS v");
  return /emscripten|wasm/i.test(String(rows[0]?.v));
}

// 用「交易層級」的 advisory lock：正式環境走連線池（PgBouncer transaction 模式），
// 連線層級的鎖會留在別人的連線上解不開；交易結束時鎖一定會放掉，程式中途被砍也一樣。
// 交易只用來占住鎖，實際工作走其他連線
export async function withEnrichLock<T>(db: Db, run: () => Promise<T>): Promise<T> {
  if (await isEmbedded(db)) return run();
  let done: { value: T } | null = null;
  try {
    await db.transaction(async (tx) => {
      // 占鎖的交易會閒置好幾分鐘，不關掉的話 Neon 預設 5 分鐘會把它砍掉
      await tx.execute("SET LOCAL idle_in_transaction_session_timeout = 0");
      await tx.execute(`SET LOCAL lock_timeout = '${WAIT_LIMIT}'`);
      await tx.execute(`SELECT pg_advisory_xact_lock(${ENRICH_LOCK_KEY})`);
      const keepalive = setInterval(() => void tx.execute("SELECT 1").catch(() => {}), KEEPALIVE_MS);
      try {
        done = { value: await run() };
      } finally {
        clearInterval(keepalive);
      }
    });
  } catch (err) {
    // 工作已經做完、只是占鎖的連線中途斷了：結果有效，不當成失敗
    if (done) {
      console.warn("整理已完成，但占鎖的連線提早斷開：", err instanceof Error ? err.message : err);
      return (done as { value: T }).value;
    }
    throw err;
  }
  return done!.value;
}
