import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildFeedbackEmail, isEmailConfigured } from "../lib/email";

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  delete process.env.RESEND_API_KEY;
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("isEmailConfigured", () => {
  it("is false when nothing is configured", () => {
    expect(isEmailConfigured()).toBe(false);
  });

  it("is true with a Resend key (HTTPS, works on Render free tier)", () => {
    process.env.RESEND_API_KEY = "re_test";
    expect(isEmailConfigured()).toBe(true);
  });

  it("is true with Gmail credentials (SMTP, local/paid hosting only)", () => {
    process.env.GMAIL_USER = "a@b.com";
    process.env.GMAIL_APP_PASSWORD = "abcd efgh ijkl mnop";
    expect(isEmailConfigured()).toBe(true);
  });
});

describe("buildFeedbackEmail", () => {
  it("formats a partnership lead with the contact first", () => {
    const mail = buildFeedbackEmail("partnership", "想談合作", "biz@example.com");
    expect(mail.subject).toContain("合作邀約");
    expect(mail.text.split("\n")[2]).toContain("biz@example.com");
    expect(mail.text).toContain("想談合作");
  });

  it("formats an issue report and notes a missing contact", () => {
    const mail = buildFeedbackEmail("issue", "價格不對", null);
    expect(mail.subject).toContain("問題回報");
    expect(mail.text).toContain("價格不對");
    expect(mail.text).toContain("未留聯絡方式");
  });
});
