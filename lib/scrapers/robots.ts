// robots.txt 的判讀（RFC 9309）：先找指名我們的段落，沒有才看 User-agent: *；
// 同時符合好幾條時最長的優先，一樣長時 Allow 優先。
import { BOT_NAME } from "./fetch";

interface Rule {
  allow: boolean;
  path: string;
}

export interface RobotsRules {
  rules: Rule[];
  crawlDelayMs: number | null;
}

export const ALLOW_ALL: RobotsRules = { rules: [], crawlDelayMs: null };

export function parseRobots(text: string, botName: string = BOT_NAME): RobotsRules {
  const groups: { agents: string[]; rules: Rule[]; crawlDelayMs: number | null }[] = [];
  let current: (typeof groups)[number] | null = null;
  let readingAgents = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const m = raw.replace(/#.*/, "").match(/^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2];
    if (key === "user-agent") {
      // 連續好幾行 User-agent 共用底下同一段規則
      if (!current || !readingAgents) groups.push((current = { agents: [], rules: [], crawlDelayMs: null }));
      current.agents.push(value.toLowerCase());
      readingAgents = true;
    } else if (key === "allow" || key === "disallow") {
      readingAgents = false;
      // 「Disallow:」後面空白＝什麼都不禁止
      if (current && value) current.rules.push({ allow: key === "allow", path: value });
    } else if (key === "crawl-delay") {
      readingAgents = false;
      const seconds = Number(value);
      if (current && seconds > 0) current.crawlDelayMs = seconds * 1000;
    }
  }
  const name = botName.toLowerCase();
  const named = groups.filter((g) => g.agents.includes(name));
  const chosen = named.length > 0 ? named : groups.filter((g) => g.agents.includes("*"));
  return {
    rules: chosen.flatMap((g) => g.rules),
    crawlDelayMs: chosen.reduce<number | null>((max, g) => (g.crawlDelayMs === null ? max : Math.max(max ?? 0, g.crawlDelayMs)), null),
  };
}

// 中文與百分比編碼要視為相同；已經編碼的部分不能再編一次
function canonicalPath(path: string): string {
  return path
    .replace(/%[0-9a-f]{2}/gi, (code) => code.toUpperCase())
    .replace(/[^\x21-\x7e]+/gu, (part) => encodeURIComponent(part));
}

function matches(rulePath: string, target: string): boolean {
  const anchored = rulePath.endsWith("$");
  const body = canonicalPath(anchored ? rulePath.slice(0, -1) : rulePath);
  const pattern = body.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${pattern}${anchored ? "$" : ""}`).test(target);
}

export function isAllowedByRobots(robots: RobotsRules, url: string): boolean {
  const { pathname, search } = new URL(url);
  const target = canonicalPath(pathname + search);
  let best: Rule | null = null;
  for (const rule of robots.rules) {
    if (!matches(rule.path, target)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best?.allow ?? true;
}
