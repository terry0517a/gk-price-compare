// 每週備份。Neon 免費方案自己只能回到 6 小時內的狀態；這裡另外留一份，資料庫整個壞掉時可以還原。
//
// 存什麼：商品（分級、審核結果、看圖分數、第一次收錄時間都在這張表）、價格歷史、補抓進度、
// 每件商品每天的瀏覽次數（只有次數，不含是誰看的）。
// 不存什麼：
//   - 商品介紹（description）：佔了大半容量，而每晚的輪替更新會把它重新抓回來。
//     備份要把資料從資料庫整份讀出來，Neon 免費方案每月的對外傳輸量有限，所以不帶它
//   - 同款配對、熱門分數、分組：每晚都會重算
//   - 回報表單、訪客來源的雜湊：含個人資料，不放進備份（回報內容本來就會寄到站長信箱）
//
// 格式：一行一筆 JSON → gzip → AES-256-GCM 加密。檔案會放在 GitHub（公開儲存庫的執行產物，
// 登入的人都下載得到），所以一定要加密；金鑰從資料庫帳密衍生（lib/site-secret.ts），不必另外設定。
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { pipeline as pipeStreams, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import type { Db, SqlValue } from "./db/driver";

export const BACKUP_FORMAT = "gk-backup";
export const BACKUP_VERSION = 1;

interface TableSpec {
  name: string;
  /** 用來分批讀取與排序的欄位（合起來要是唯一的，也就是主鍵） */
  key: string[];
  /** 不備份的欄位 */
  skip: string[];
}

export const BACKUP_TABLES: TableSpec[] = [
  { name: "listings", key: ["id"], skip: ["description"] },
  { name: "price_history", key: ["id"], skip: [] },
  { name: "backfill_progress", key: ["distributor"], skip: [] },
  { name: "backfill_skipped", key: ["source_url"], skip: [] },
  { name: "item_views", key: ["listing_id", "day"], skip: [] },
];

const MAGIC = Buffer.from("GKBAK1");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + SALT_BYTES + IV_BYTES;
const READ_PAGE = 2000;
const WRITE_CHUNK = 200;

export type BackupCounts = Record<string, number>;

export interface BackupHeader {
  format: string;
  version: number;
  createdAt: string;
  tables: string[];
}

export class BackupError extends Error {}

const quote = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

async function tableColumns(db: Db, table: string): Promise<string[]> {
  const result = await db.execute({
    sql: `SELECT column_name AS name FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = ? ORDER BY ordinal_position`,
    args: [table],
  });
  return result.rows.map((r) => String(r.name));
}

/** 把要備份的資料一行一行吐出來：第一行是檔頭，最後一行是各表筆數（用來確認檔案沒有被截斷） */
async function* dumpLines(db: Db, counts: BackupCounts, now: Date): AsyncGenerator<string> {
  const header: BackupHeader = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    tables: BACKUP_TABLES.map((t) => t.name),
  };
  yield `${JSON.stringify(header)}\n`;
  for (const table of BACKUP_TABLES) {
    counts[table.name] = 0;
    const columns = (await tableColumns(db, table.name)).filter((c) => !table.skip.includes(c));
    const missing = table.key.filter((k) => !columns.includes(k));
    if (missing.length > 0) throw new BackupError(`資料表 ${table.name} 沒有 ${missing.join("、")} 欄位`);
    const select = `SELECT ${columns.map(quote).join(", ")} FROM ${quote(table.name)}`;
    const keys = table.key.map(quote).join(", ");
    // 一次讀一批，從上一批最後一筆的主鍵接著讀：不必把整張表一次放進記憶體，中途有新資料寫入也不會重複或跳號
    const after = `(${keys}) > (${table.key.map(() => "?").join(", ")})`;
    let last: SqlValue[] | null = null;
    for (;;) {
      const page = await db.execute(
        last === null
          ? `${select} ORDER BY ${keys} LIMIT ${READ_PAGE}`
          : { sql: `${select} WHERE ${after} ORDER BY ${keys} LIMIT ${READ_PAGE}`, args: last },
      );
      for (const row of page.rows) yield `${JSON.stringify({ t: table.name, r: row })}\n`;
      counts[table.name] += page.rows.length;
      if (page.rows.length < READ_PAGE) break;
      const tail = page.rows[page.rows.length - 1];
      last = table.key.map((k) => tail[k] as SqlValue);
    }
  }
  yield `${JSON.stringify({ end: true, counts })}\n`;
}

function deriveKey(secret: string, salt: Buffer): Buffer {
  return scryptSync(secret, salt, 32);
}

/** 把資料庫備份成一個加密檔。回傳各表筆數與檔案大小 */
export async function writeBackup(
  db: Db,
  file: string,
  secret: string,
  now: Date = new Date(),
): Promise<{ counts: BackupCounts; bytes: number }> {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret, salt), iv);
  const counts: BackupCounts = {};
  const out = createWriteStream(file);
  out.write(Buffer.concat([MAGIC, salt, iv]));
  await pipeline(Readable.from(dumpLines(db, counts, now)), createGzip(), cipher, out, { end: false });
  // 驗證碼放在檔案最後：解密時用它確認內容沒有被改過、金鑰也是對的
  await new Promise<void>((resolve, reject) => {
    out.once("error", reject);
    out.end(cipher.getAuthTag(), () => resolve());
  });
  return { counts, bytes: (await stat(file)).size };
}

/** 解密並逐行讀出備份檔。金鑰不對、檔案被改過或不完整都會丟出 BackupError */
async function* readLines(file: string, secret: string): AsyncGenerator<Record<string, unknown>> {
  const size = (await stat(file)).size;
  if (size <= HEADER_BYTES + TAG_BYTES) throw new BackupError("這不是備份檔（太小）");
  const handle = await open(file, "r");
  let head: Buffer;
  let tag: Buffer;
  try {
    head = (await handle.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0)).buffer;
    tag = (await handle.read(Buffer.alloc(TAG_BYTES), 0, TAG_BYTES, size - TAG_BYTES)).buffer;
  } finally {
    await handle.close();
  }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new BackupError("這不是備份檔（開頭不對）");
  const salt = head.subarray(MAGIC.length, MAGIC.length + SALT_BYTES);
  const iv = head.subarray(MAGIC.length + SALT_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(secret, salt), iv);
  decipher.setAuthTag(tag);
  // 任一段出錯（讀檔、解密、解壓縮）都會讓最後一段跟著出錯，下面的 for await 才接得到
  const text = pipeStreams(
    createReadStream(file, { start: HEADER_BYTES, end: size - TAG_BYTES - 1 }),
    decipher,
    createGunzip(),
    () => {},
  );
  let rest = "";
  try {
    for await (const chunk of text.setEncoding("utf8")) {
      // 只以 \n 分行：字串裡可能有 U+2028 之類的字元，不能當成換行
      const parts = (rest + chunk).split("\n");
      rest = parts.pop() ?? "";
      for (const line of parts) if (line) yield JSON.parse(line) as Record<string, unknown>;
    }
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(
      "備份檔解不開：金鑰不對（這份備份是用別的資料庫密碼加密的），或檔案已經損壞。" +
        `（${error instanceof Error ? error.message : String(error)}）`,
    );
  }
  if (rest.trim()) yield JSON.parse(rest) as Record<string, unknown>;
}

/** 整份讀過一遍確認備份檔完好：回傳檔頭與各表筆數。不碰資料庫 */
export async function inspectBackup(file: string, secret: string): Promise<{ header: BackupHeader; counts: BackupCounts }> {
  let header: BackupHeader | null = null;
  let declared: BackupCounts | null = null;
  const counts: BackupCounts = {};
  for await (const line of readLines(file, secret)) {
    if (!header) {
      if (line.format !== BACKUP_FORMAT || line.version !== BACKUP_VERSION) {
        throw new BackupError("備份檔的格式或版本不認得");
      }
      header = line as unknown as BackupHeader;
    } else if (line.end === true) {
      declared = line.counts as BackupCounts;
    } else {
      const table = String(line.t);
      counts[table] = (counts[table] ?? 0) + 1;
    }
  }
  if (!header) throw new BackupError("備份檔是空的");
  if (!declared) throw new BackupError("備份檔不完整：沒有結尾（可能寫到一半中斷）");
  for (const table of header.tables) {
    if ((declared[table] ?? 0) !== (counts[table] ?? 0)) {
      throw new BackupError(`備份檔不完整：${table} 應有 ${declared[table] ?? 0} 筆，實際 ${counts[table] ?? 0} 筆`);
    }
  }
  return { header, counts: declared };
}

/**
 * 把備份倒回資料庫。只能倒進「空的」資料庫（剛建好資料表、還沒有任何商品）：
 * 不覆蓋既有資料，避免誤把舊備份蓋到正在用的資料庫上。
 * 資料庫裡沒有的欄位會略過（備份比程式新），多出來的欄位用預設值（備份比程式舊）。
 */
export async function restoreBackup(db: Db, file: string, secret: string): Promise<BackupCounts> {
  // 先整份驗過：驗證碼在檔案最後，不先讀完無法確定內容沒有被改過
  const { header, counts } = await inspectBackup(file, secret);
  const known = new Map(BACKUP_TABLES.map((t) => [t.name, t]));
  for (const table of header.tables) {
    if (!known.has(table)) throw new BackupError(`備份裡有不認得的資料表：${table}`);
    const existing = await db.execute(`SELECT 1 FROM ${quote(table)} LIMIT 1`);
    if (existing.rows.length > 0) {
      throw new BackupError(`資料庫的 ${table} 已經有資料。還原只能倒進全新的空資料庫，不會覆蓋既有資料。`);
    }
  }
  const columnsOf = new Map<string, Set<string>>();
  for (const table of header.tables) columnsOf.set(table, new Set(await tableColumns(db, table)));

  let pendingTable = "";
  let pending: Record<string, SqlValue>[] = [];
  const flush = async () => {
    if (pending.length === 0) return;
    const allowed = columnsOf.get(pendingTable)!;
    const columns = Object.keys(pending[0]).filter((c) => allowed.has(c));
    const values = pending.map(() => `(${columns.map(() => "?").join(", ")})`).join(", ");
    await db.execute({
      sql: `INSERT INTO ${quote(pendingTable)} (${columns.map(quote).join(", ")}) VALUES ${values}`,
      args: pending.flatMap((row) => columns.map((c) => row[c] ?? null)),
    });
    pending = [];
  };
  for await (const line of readLines(file, secret)) {
    if (typeof line.t !== "string" || !line.r) continue;
    if (line.t !== pendingTable || pending.length >= WRITE_CHUNK) {
      await flush();
      pendingTable = line.t;
    }
    pending.push(line.r as Record<string, SqlValue>);
  }
  await flush();
  // 自動編號接著最大的 id 往下編，之後新增的商品才不會撞號
  for (const table of ["listings", "price_history"]) {
    if (!header.tables.includes(table) || !counts[table]) continue;
    await db.execute(
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT MAX(id) FROM ${quote(table)}))`,
    );
  }
  return counts;
}
