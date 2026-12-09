// 資料庫存取的共同介面。正式環境連 Supabase（PostgreSQL），測試與本機無設定時用內嵌的 PGlite，
// 兩者都包成同一個 Db，其他程式不需要知道底下是哪一種。

export type SqlValue = string | number | null;
export type SqlArgs = SqlValue[] | Record<string, SqlValue>;
export type Statement = string | { sql: string; args?: SqlArgs };

export interface ResultSet {
  rows: Record<string, unknown>[];
  rowsAffected: number;
}

export interface Queryable {
  execute(stmt: Statement): Promise<ResultSet>;
  /** 依序回傳每條語句的結果 */
  batch(stmts: Statement[]): Promise<ResultSet[]>;
}

export interface Db extends Queryable {
  /** 一次送出多條以分號分隔、不帶參數的語句（建表用） */
  executeMultiple(sql: string): Promise<void>;
  /** 交易：fn 正常結束就提交，丟出例外就整個回復 */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// 各驅動程式只需要提供這幾個最基本的動作
export interface RawQuery {
  query(text: string, params: SqlValue[]): Promise<ResultSet>;
}

export interface RawConnection extends RawQuery {
  exec(sql: string): Promise<void>;
  begin<T>(fn: (tx: RawQuery) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// 程式裡的 SQL 沿用 ? 與 :name 兩種參數寫法，送出前轉成 PostgreSQL 的 $1、$2…
// 引號內的文字與 ::型別轉換 不會被當成參數
export function toPositional(stmt: Statement): { text: string; params: SqlValue[] } {
  const sql = typeof stmt === "string" ? stmt : stmt.sql;
  const args = typeof stmt === "string" ? undefined : stmt.args;
  const named = args && !Array.isArray(args) ? args : null;
  const positional = Array.isArray(args) ? args : [];
  const params: SqlValue[] = [];
  const namedIndex = new Map<string, number>();
  let nextPositional = 0;

  const text = sql.replace(
    /'(?:[^']|'')*'|"(?:[^"]|"")*"|::|\?|:([A-Za-z_]\w*)/g,
    (token: string, name: string | undefined) => {
      if (token === "?") {
        if (nextPositional >= positional.length) {
          throw new Error(`SQL 參數不足：第 ${nextPositional + 1} 個 ? 沒有對應的值`);
        }
        params.push(positional[nextPositional++]);
        return `$${params.length}`;
      }
      if (name !== undefined) {
        if (!named || !(name in named)) throw new Error(`SQL 缺少參數 :${name}`);
        let index = namedIndex.get(name);
        if (index === undefined) {
          params.push(named[name]);
          index = params.length;
          namedIndex.set(name, index);
        }
        return `$${index}`;
      }
      return token;
    },
  );
  return { text, params };
}

function queryable(raw: RawQuery, concurrent: boolean): Queryable {
  const execute = (stmt: Statement) => {
    const { text, params } = toPositional(stmt);
    return raw.query(text, params);
  };
  return {
    execute,
    async batch(stmts) {
      if (concurrent) return Promise.all(stmts.map(execute));
      const results: ResultSet[] = [];
      for (const stmt of stmts) results.push(await execute(stmt));
      return results;
    },
  };
}

export function wrapConnection(raw: RawConnection): Db {
  return {
    // 交易外的多條查詢彼此獨立，可以同時送出
    ...queryable(raw, true),
    executeMultiple: (sql) => raw.exec(sql),
    // 交易內共用同一條連線，必須一條一條來
    transaction: (fn) => raw.begin((tx) => fn(queryable(tx, false))),
    close: () => raw.close(),
  };
}
