// 記在這台伺服器記憶體裡的簡易限流：某個來源在一段時間內最多幾次。
// 不進資料庫（被灌請求時不該反過來把資料庫叫醒）。平台同時開多台時各算各的，
// 所以這只是擋掉粗暴的濫用；需要精確的地方（回報表單、瀏覽去重）另外在資料庫裡算

export interface Throttle {
  /** 這次可不可以放行（放行就算一次） */
  allow(key: string, now?: number): boolean;
  reset(): void;
}

export function createThrottle(max: number, windowMs: number, trackedMax = 5000): Throttle {
  const entries = new Map<string, { count: number; resetAt: number }>();
  return {
    allow(key, now = Date.now()) {
      const entry = entries.get(key);
      if (entry && entry.resetAt > now) {
        entry.count += 1;
        return entry.count <= max;
      }
      if (entries.size >= trackedMax) {
        for (const [k, v] of entries) if (v.resetAt <= now) entries.delete(k);
        // 清完還是滿的：丟掉最舊的一筆，不讓記憶體無限長大
        if (entries.size >= trackedMax) {
          const oldest = entries.keys().next().value;
          if (oldest !== undefined) entries.delete(oldest);
        }
      }
      entries.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    },
    reset() {
      entries.clear();
    },
  };
}
