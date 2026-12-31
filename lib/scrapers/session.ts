// 「這一輪對某一家店的連線」：間隔、robots.txt、時間預算、被擋就停手，都集中在這裡。
// 每日抓取、目錄補抓、輪替重抓都透過它連店家，三支程式的禮貌規則才會一致。
import { fetchPage, HttpError, MAX_RETRY_AFTER_MS, type FetchedPage, type FetchOptions } from "./fetch";
import { ALLOW_ALL, isAllowedByRobots, parseRobots, type RobotsRules } from "./robots";

export class RobotsDisallowedError extends Error {
  constructor(url: string) {
    super(`robots.txt 不允許抓取 ${url}`);
    this.name = "RobotsDisallowedError";
  }
}

export class ShopStoppedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ShopStoppedError";
  }
}

// blocked＝被擋或整站沒回應（要亮紅燈）；budget＝時間到；database＝資料庫寫不進去
export type StopKind = "blocked" | "budget" | "database";

// 連續幾次被擋（403／429）、逾時、5xx 或連不上就停手。每一次都已經是重試兩次之後的結果
export const MAX_CONSECUTIVE_REFUSALS = 4;
const PRODUCT_TIMEOUT_MS = 30_000;
// Crawl-delay 太離譜（例如 3600）時不照單全收，否則一晚抓不到幾頁
const MAX_CRAWL_DELAY_MS = 20_000;

export interface SessionOptions {
  // 兩次請求至少隔多久；robots.txt 的 Crawl-delay 更長時以它為準
  throttleMs: number;
  budgetMs?: number;
  fetchPage?: (url: string, options: FetchOptions) => Promise<FetchedPage>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (message: string) => void;
}

// 不是「這一件商品有問題」，而是店家整個不理我們
function isRefusal(err: unknown): boolean {
  return !(err instanceof HttpError) || [403, 408, 429].includes(err.status) || err.status >= 500;
}

export class ShopSession {
  stopKind: StopKind | null = null;
  stopReason: string | null = null;
  private refusals = 0;
  private lastRequestAt = -Infinity;
  private throttleMs: number;
  private readonly deadline: number;
  private readonly robots = new Map<string, Promise<RobotsRules>>();
  private readonly fetchPage: NonNullable<SessionOptions["fetchPage"]>;
  private readonly sleep: NonNullable<SessionOptions["sleep"]>;
  private readonly now: () => number;
  private readonly log: (message: string) => void;

  constructor(
    readonly shop: string,
    options: SessionOptions,
  ) {
    this.throttleMs = options.throttleMs;
    this.fetchPage = options.fetchPage ?? fetchPage;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
    this.log = options.log ?? console.log;
    this.deadline = this.now() + (options.budgetMs ?? Infinity);
  }

  stop(kind: StopKind, reason: string): void {
    if (this.stopKind) return;
    this.stopKind = kind;
    this.stopReason = reason;
  }

  // 商品頁
  async page(url: string): Promise<FetchedPage> {
    return this.request(url, PRODUCT_TIMEOUT_MS);
  }

  // 列表與 sitemap（檔案大，逾時給久一點）
  list = async (url: string): Promise<string> => (await this.request(url)).html;

  private async request(url: string, timeoutMs?: number): Promise<FetchedPage> {
    this.throwIfStopped();
    if (!isAllowedByRobots(await this.robotsFor(url), url)) throw new RobotsDisallowedError(url);
    try {
      const page = await this.send(url, timeoutMs);
      this.refusals = 0;
      return page;
    } catch (err) {
      if (err instanceof ShopStoppedError) throw err;
      if (!isRefusal(err)) {
        this.refusals = 0;
        throw err;
      }
      this.refusals++;
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof HttpError && (err.retryAfterMs ?? 0) > MAX_RETRY_AFTER_MS) {
        this.stop("blocked", `店家要求 ${Math.round(err.retryAfterMs! / 1000)} 秒後再來，這一輪停手`);
      } else if (this.refusals >= MAX_CONSECUTIVE_REFUSALS) {
        this.stop("blocked", `連續 ${this.refusals} 次被擋或沒有回應，停手（最後一次：${message}）`);
      }
      throw err;
    }
  }

  private throwIfStopped(): void {
    if (!this.stopKind && this.now() >= this.deadline) this.stop("budget", "這一家的時間預算用完");
    if (this.stopKind) throw new ShopStoppedError(this.stopReason!);
  }

  private async send(url: string, timeoutMs?: number): Promise<FetchedPage> {
    const gap = this.lastRequestAt + this.throttleMs - this.now();
    if (gap > 0) await this.sleep(gap);
    this.throwIfStopped();
    try {
      return await this.fetchPage(url, { timeoutMs, deadline: this.deadline });
    } finally {
      this.lastRequestAt = this.now();
    }
  }

  // 每家只讀一次。讀不到視為允許，但要印出來
  private robotsFor(url: string): Promise<RobotsRules> {
    const { origin } = new URL(url);
    let rules = this.robots.get(origin);
    if (!rules) {
      rules = this.send(`${origin}/robots.txt`, PRODUCT_TIMEOUT_MS).then(
        (page) => {
          const parsed = parseRobots(page.html);
          if (parsed.crawlDelayMs) this.throttleMs = Math.max(this.throttleMs, Math.min(parsed.crawlDelayMs, MAX_CRAWL_DELAY_MS));
          return parsed;
        },
        (err) => {
          if (err instanceof ShopStoppedError) throw err;
          this.log(`[robots] ${this.shop} 讀不到 robots.txt，視為允許：${err instanceof Error ? err.message : err}`);
          return ALLOW_ALL;
        },
      );
      this.robots.set(origin, rules);
    }
    return rules;
  }
}

// 商品頁被轉回首頁（或語系首頁）＝商品已下架；店家不一定會給 404
export function isRedirectedHome(requestedUrl: string, finalUrl: string): boolean {
  const isHome = (url: string) => /^\/(?:[a-z]{2}(?:-[a-z]+)?\/?)?$/i.test(new URL(url).pathname);
  return isHome(finalUrl) && !isHome(requestedUrl);
}
