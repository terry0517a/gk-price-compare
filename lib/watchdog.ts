import type { HealthSnapshot, JobRun } from "./db/jobs";
import { distributorLabel } from "./distributors";

// 看門狗：每天檢查一次「該自動發生的事有沒有發生」，有問題就寄信給站長。
// 這個網站過去兩度連續好幾天沒有任何新商品入庫而沒人發現（排程沒跑，但也沒有任何東西會出聲）。
// 檢查邏輯是純函式，方便測試；查資料庫與寄信在 app/api/cron/watchdog/route.ts

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// GitHub 的排程常常延遲好幾個小時才啟動，所以「每天一次」的工作給 36 小時的寬限
export const MAX_HOURS_WITHOUT_REFRESH = 36;
export const MAX_DAYS_WITHOUT_NEW = 4;
export const MAX_PENDING = 3000;
// Neon 免費方案：儲存 1 GB；運算每月 100 單位小時，最小規格每小時用 0.25 單位（也就是能醒著約 400 小時）
export const DATABASE_WARN_BYTES = 850 * 1024 * 1024;
export const DB_HOURS_LIMIT = 100;
export const DB_HOURS_WARN = 70;
const DB_UNITS_PER_HOUR = 0.25;

// 每支排程多久沒成功就算有問題（小時）。名稱要和排程腳本呼叫 finishJob 時用的一致
export const JOB_MAX_HOURS: Record<string, number> = {
  "daily-scrape": 36,
  "catalog-backfill": 36,
  "price-rescrape": 36,
  "image-review": 48,
  // 每週一次，給兩天寬限
  "weekly-backup": 9 * 24,
};

export const JOB_LABELS: Record<string, string> = {
  "daily-scrape": "每日抓取新商品",
  "catalog-backfill": "補抓舊商品",
  "price-rescrape": "既有商品輪替更新",
  "image-review": "看圖自動分級",
  "weekly-backup": "每週備份",
};

// 單一店家連續多久都抓不成功才寄信。店家當機、改版、臨時擋人多半一兩天內就好，不必每次都吵站長
export const SHOP_MAX_HOURS = 72;

/** 每家店各自的紀錄名稱：「排程/店家」（lib/job-finish.ts 的 settleShops 寫入） */
export const shopJob = (job: string, distributor: string) => `${job}/${distributor}`;

/** 排程通知網站「資料更新了」的最近一次結果（lib/job-finish.ts 寫入） */
export interface NotifyState {
  at: string;
  ok: boolean;
  detail: string;
  /** 通知當時的資料記號（lib/db/jobs.ts 的 getDataMark）；資料沒變就不必再通知 */
  mark?: string;
}

export function parseNotifyState(raw: string | null): NotifyState | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<NotifyState>;
    if (typeof value.at !== "string" || typeof value.ok !== "boolean") return null;
    return {
      at: value.at,
      ok: value.ok,
      detail: typeof value.detail === "string" ? value.detail : "",
      ...(typeof value.mark === "string" ? { mark: value.mark } : {}),
    };
  } catch {
    return null;
  }
}

/** key 用來判斷「是不是同一個問題」（文字裡的數字每天都會變），text 是給站長看的白話說明 */
export interface Problem {
  key: string;
  text: string;
}

function hoursSince(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? null : (now.getTime() - time) / HOUR_MS;
}

/** 本月資料庫運算用量（估算）：已用多少、照這個速度到月底會用多少 */
export function dbUsage(snapshot: HealthSnapshot, now: Date): { used: number; projected: number; days: number } {
  const used = (snapshot.dbAwakeMinutes / 60) * DB_UNITS_PER_HOUR;
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const monthEnd = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const since = Math.max(monthStart, snapshot.dbMeasuredSince ? Date.parse(snapshot.dbMeasuredSince) : monthStart);
  const days = Math.max((now.getTime() - since) / DAY_MS, 0);
  const projected = days > 0 ? used + (used / days) * ((monthEnd - now.getTime()) / DAY_MS) : used;
  return { used, projected, days };
}

/** 很久抓不成功的店家。同一家店被好幾支排程抓，合併成一項 */
function shopProblemsOf(jobs: JobRun[], now: Date): Problem[] {
  const stale = new Map<string, JobRun[]>();
  for (const run of jobs) {
    const [, distributor] = run.job.split("/");
    // 很久沒跑的紀錄不看：那是排程本身停了（下面另外檢查），或這家店已經不抓了
    if (!distributor || hoursSince(run.lastRunAt, now)! > SHOP_MAX_HOURS) continue;
    if (hoursSince(run.lastSuccessAt, now)! <= SHOP_MAX_HOURS) continue;
    stale.set(distributor, [...(stale.get(distributor) ?? []), run]);
  }
  return [...stale].map(([distributor, runs]) => {
    const days = Math.floor(Math.max(...runs.map((r) => hoursSince(r.lastSuccessAt, now)!)) / 24);
    const names = runs.map((r) => JOB_LABELS[r.job.split("/")[0]] ?? r.job).join("、");
    const reason = runs.find((r) => r.summary)?.summary;
    return {
      key: `shop-stale:${distributor}`,
      text: `「${distributorLabel(distributor)}」已經 ${days} 天抓不成功（${names}）${reason ? `：${reason}` : "。"}`,
    };
  });
}

/** 回傳目前的問題清單；空陣列＝一切正常 */
export function evaluateHealth(
  snapshot: HealthSnapshot,
  jobs: JobRun[],
  now: Date,
  notify: NotifyState | null = null,
): Problem[] {
  const problems: Problem[] = [];

  const refreshAge = hoursSince(snapshot.newestScrapedAt, now);
  if (refreshAge === null) {
    problems.push({ key: "empty", text: "資料庫裡沒有任何商品。" });
  } else if (refreshAge > MAX_HOURS_WITHOUT_REFRESH) {
    problems.push({
      key: "no-refresh",
      text: `已經 ${Math.floor(refreshAge)} 小時沒有任何商品被更新（正常每天都會更新），自動抓取很可能停了。`,
    });
  }

  const newAge = hoursSince(snapshot.newestFirstSeenAt, now);
  if (newAge !== null && newAge > MAX_DAYS_WITHOUT_NEW * 24) {
    problems.push({ key: "no-new", text: `已經 ${Math.floor(newAge / 24)} 天沒有新商品入庫。` });
  }

  problems.push(...shopProblemsOf(jobs, now));
  for (const run of jobs.filter((j) => !j.job.includes("/"))) {
    const label = JOB_LABELS[run.job] ?? run.job;
    const limit = JOB_MAX_HOURS[run.job];
    const age = hoursSince(run.lastSuccessAt, now);
    if (limit !== undefined && (age === null || age > limit)) {
      problems.push({
        key: `job-stale:${run.job}`,
        text:
          age === null
            ? `「${label}」從來沒有成功跑完過。`
            : `「${label}」已經 ${Math.floor(age)} 小時沒有成功跑完。`,
      });
    } else if (!run.lastOk) {
      problems.push({
        key: `job-failed:${run.job}`,
        text: `「${label}」最近一次執行失敗${run.summary ? `：${run.summary}` : "。"}`,
      });
    }
  }

  if (notify && !notify.ok) {
    problems.push({
      key: "notify",
      text: `排程更新完資料後通知不到網站（${notify.detail || "原因不明"}）。資料庫裡是新的，但網站首頁與列表最久會晚一天半才跟上。`,
    });
  }

  if (snapshot.pending > MAX_PENDING) {
    problems.push({
      key: "pending",
      text: `有 ${snapshot.pending.toLocaleString("en-US")} 件商品在等看圖分級（還沒公開），看圖分級可能沒在跑。`,
    });
  }
  if (snapshot.databaseBytes > DATABASE_WARN_BYTES) {
    problems.push({
      key: "db-size",
      text: `資料庫已經用了 ${Math.round(snapshot.databaseBytes / 1024 / 1024)} MB，免費方案上限是 1,024 MB。`,
    });
  }

  const usage = dbUsage(snapshot, now);
  const tail = "用完之後資料庫會被停用到下個月，網站與自動抓取都會停擺。";
  if (usage.used >= DB_HOURS_WARN) {
    problems.push({
      key: "db-hours",
      text: `資料庫這個月的免費運算額度估計已經用了 ${Math.round(usage.used)}／${DB_HOURS_LIMIT}。${tail}`,
    });
  } else if (usage.days >= 5 && usage.projected > DB_HOURS_LIMIT) {
    problems.push({
      key: "db-hours",
      text: `照目前的速度，資料庫這個月的免費運算額度會在月底前用完（估計已用 ${Math.round(usage.used)}／${DB_HOURS_LIMIT}，到月底約 ${Math.round(usage.projected)}）。${tail}`,
    });
  }
  return problems;
}

export interface WatchdogState {
  /** 上次寄告警信的時間 */
  alertedAt: string | null;
  /** 上次告警時有哪些問題（Problem.key，排序後用逗號接起來） */
  alertedKeys: string;
  /** 上次寄每週摘要的時間 */
  digestAt: string | null;
}

export const EMPTY_WATCHDOG_STATE: WatchdogState = { alertedAt: null, alertedKeys: "", digestAt: null };

export function parseWatchdogState(raw: string | null): WatchdogState {
  if (!raw) return EMPTY_WATCHDOG_STATE;
  try {
    const value = JSON.parse(raw) as Partial<WatchdogState>;
    return {
      alertedAt: typeof value.alertedAt === "string" ? value.alertedAt : null,
      alertedKeys: typeof value.alertedKeys === "string" ? value.alertedKeys : "",
      digestAt: typeof value.digestAt === "string" ? value.digestAt : null,
    };
  } catch {
    return EMPTY_WATCHDOG_STATE;
  }
}

export type WatchdogMail = { kind: "alert" | "recovered" | "digest"; subject: string; text: string };

function keysOf(problems: Problem[]): string {
  return problems.map((p) => p.key).sort().join(",");
}

function numbers(snapshot: HealthSnapshot, now: Date): string[] {
  const n = (value: number) => value.toLocaleString("en-US");
  const usage = dbUsage(snapshot, now);
  return [
    `公開中的商品：${n(snapshot.approved)} 件`,
    `這 7 天新增：${n(snapshot.newThisWeek)} 件`,
    `過去 24 小時重新確認過價格與庫存：${n(snapshot.refreshedLastDay)} 件`,
    `超過 30 天沒重新確認的：${n(snapshot.staleOver30Days)} 件`,
    `這 7 天商品頁瀏覽：${n(snapshot.viewsLast7Days)} 次`,
    `這 7 天收到回報：${n(snapshot.feedbackLast7Days)} 則`,
    `資料庫容量：${Math.round(snapshot.databaseBytes / 1024 / 1024)} MB（上限 1,024 MB）`,
    `資料庫本月運算額度：估計已用 ${Math.round(usage.used)}／${DB_HOURS_LIMIT}`,
  ];
}

/**
 * 決定這次要不要寄信、寄什麼。
 * - 有問題：問題的種類和上次不同就立刻寄；同樣的問題一天最多提醒一次
 * - 問題解除：寄一封「已恢復」
 * - 沒問題：每週一寄一封摘要。看門狗自己壞掉的話，站長會發現「這週沒收到摘要」
 */
export function decideMail(
  problems: Problem[],
  snapshot: HealthSnapshot,
  state: WatchdogState,
  now: Date,
): WatchdogMail | null {
  if (problems.length > 0) {
    const sinceAlert = hoursSince(state.alertedAt, now);
    if (keysOf(problems) === state.alertedKeys && sinceAlert !== null && sinceAlert < 23) return null;
    return {
      kind: "alert",
      subject: `⚠️【GK 比價】自動流程有 ${problems.length} 個問題`,
      text: [
        "網站的自動檢查發現以下問題：",
        "",
        ...problems.map((p, i) => `${i + 1}. ${p.text}`),
        "",
        "要怎麼處理：把這封信的內容貼給 Claude，請它查原因並修復。",
        "（也可以到 GitHub 儲存庫的 Actions 頁面，看最近幾次執行是不是紅色的。）",
        "",
        "目前的數字：",
        ...numbers(snapshot, now).map((line) => `・${line}`),
        "",
        "同樣的問題一天只會提醒一次；解決之後會再寄一封通知。",
      ].join("\n"),
    };
  }
  if (state.alertedKeys) {
    return {
      kind: "recovered",
      subject: "✅【GK 比價】自動流程已恢復正常",
      text: [
        "先前通知的問題已經解除，自動流程恢復正常。",
        "",
        ...numbers(snapshot, now).map((line) => `・${line}`),
      ].join("\n"),
    };
  }
  // 台北時間的星期一（getUTCDay 用加 8 小時後的時間算）
  const taipei = new Date(now.getTime() + 8 * HOUR_MS);
  const sinceDigest = hoursSince(state.digestAt, now);
  if (taipei.getUTCDay() === 1 && (sinceDigest === null || sinceDigest > 6 * 24)) {
    return {
      kind: "digest",
      subject: "📊【GK 比價】每週摘要：一切正常",
      text: [
        "這是每週一次的例行報告，自動流程一切正常。",
        "",
        ...numbers(snapshot, now).map((line) => `・${line}`),
        "",
        "如果哪個星期一沒收到這封信，代表自動檢查本身可能停了，請告訴 Claude。",
      ].join("\n"),
    };
  }
  return null;
}

/** 寄完信之後的新狀態 */
export function nextWatchdogState(
  state: WatchdogState,
  mail: WatchdogMail | null,
  problems: Problem[],
  now: Date,
): WatchdogState {
  if (!mail) return state;
  const at = now.toISOString();
  if (mail.kind === "alert") return { ...state, alertedAt: at, alertedKeys: keysOf(problems) };
  if (mail.kind === "recovered") return { ...state, alertedAt: null, alertedKeys: "" };
  return { ...state, digestAt: at };
}
