"use client";

import { useState } from "react";
import { emailHint, isValidEmail } from "./form-logic";

export default function FeedbackForm({
  initialCategory = "issue",
  initialMessage = "",
}: {
  initialCategory?: "issue" | "partnership";
  initialMessage?: string;
}) {
  const [message, setMessage] = useState(initialMessage);
  const [contact, setContact] = useState("");
  const [website, setWebsite] = useState("");
  const [errorText, setErrorText] = useState("");
  const [category, setCategory] = useState<"issue" | "partnership">(initialCategory);
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");

  // 改內容或換類別後，上一次的錯誤訊息就不適用了
  const clearError = () => {
    setErrorText("");
    setStatus((s) => (s === "error" ? "idle" : s));
  };

  async function submit() {
    if (!message.trim() || status === "sending") return;
    setStatus("sending");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, contact, category, website }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setErrorText(data?.error ?? "");
        throw new Error();
      }
      setErrorText("");
      setStatus("done");
      setMessage("");
      setContact("");
    } catch {
      setStatus("error");
    }
  }

  if (status === "done") {
    const wasPartnership = category === "partnership";
    return (
      <div className="glass rounded-xl p-8 text-center">
        <p className="text-sm font-medium text-emerald-400">
          {wasPartnership ? "已收到你的合作邀約，謝謝！" : "已收到你的回報，謝謝！"}
        </p>
        <p className="mt-2 text-sm text-slate-400">
          {wasPartnership ? "我們會盡快回信到你留的 Email。" : "我們會盡快處理。"}
        </p>
        <button
          type="button"
          onClick={() => setStatus("idle")}
          className="mt-4 min-h-10 px-3 text-sm text-sky-400 hover:text-sky-300"
        >
          再送出一則
        </button>
      </div>
    );
  }

  const isPartnership = category === "partnership";
  const hint = emailHint(category, message, contact);

  return (
    <div className="glass rounded-xl p-5 sm:p-6">
      {/* 蜜罐：畫面上看不到、鍵盤也跳不進來，只有自動灌水程式會填 */}
      <input
        type="text"
        name="website"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="absolute -left-[9999px] h-0 w-0 opacity-0"
      />
      {/* 分類切換：問題回報／合作邀約（後台以不同格式顯示） */}
      <div className="mb-5 grid grid-cols-2 gap-2">
        {(
          [
            ["issue", "問題回報", "網站問題、資料錯誤、功能建議"],
            ["partnership", "合作邀約", "代理商、工作室或其他合作提案"],
          ] as const
        ).map(([value, label, desc]) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setCategory(value);
              clearError();
            }}
            className={`rounded-lg border px-3 py-2.5 text-left transition ${
              category === value
                ? "border-sky-400/60 bg-sky-400/10"
                : "border-slate-600/40 hover:border-sky-400/30"
            }`}
          >
            <p className={`text-sm font-medium ${category === value ? "text-sky-300" : "text-slate-300"}`}>
              {label}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">{desc}</p>
          </button>
        ))}
      </div>

      <label className="block text-sm text-slate-300" htmlFor="fb-message">
        {isPartnership ? "合作內容" : "問題或建議"}{" "}
        <span className="text-slate-500">（必填）</span>
      </label>
      <textarea
        id="fb-message"
        value={message}
        onChange={(e) => {
          setMessage(e.target.value);
          clearError();
        }}
        rows={5}
        maxLength={2000}
        placeholder={
          isPartnership
            ? "例如：我們是○○工作室／代理商，希望洽談商品資訊收錄、資料校正或其他合作…"
            : "例如：某件商品價格不對、希望新增某家代理商、介面哪裡不好用…"
        }
        className="glass mt-2 w-full resize-y rounded-lg px-3.5 py-3 text-base text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400/50 sm:text-sm"
      />

      <label className="mt-4 block text-sm text-slate-300" htmlFor="fb-contact">
        {isPartnership ? "你的 Email" : "聯絡方式"}{" "}
        <span className="text-slate-500">
          {isPartnership ? "（必填，我們會直接回信給你）" : "（選填，方便我們回覆你）"}
        </span>
      </label>
      <input
        id="fb-contact"
        type={isPartnership ? "email" : "text"}
        value={contact}
        onChange={(e) => {
          setContact(e.target.value);
          clearError();
        }}
        maxLength={200}
        aria-invalid={hint ? true : undefined}
        aria-describedby={hint ? "fb-contact-hint" : undefined}
        placeholder={isPartnership ? "your-name@example.com" : "Email、LINE ID 或其他"}
        className="glass mt-2 w-full rounded-lg px-3.5 py-2.5 text-base text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400/50 sm:text-sm"
      />
      {hint && (
        <p id="fb-contact-hint" className="mt-2 text-xs text-red-400">
          {hint}
        </p>
      )}

      {status === "error" && (
        <p className="mt-3 text-sm text-red-400">{errorText || "送出失敗，請再試一次或直接來信。"}</p>
      )}

      <button
        type="button"
        onClick={submit}
        disabled={
          !message.trim() ||
          (isPartnership && !isValidEmail(contact)) ||
          status === "sending"
        }
        className="mt-5 w-full btn-primary px-6 py-3 text-sm font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
      >
        {status === "sending" ? "送出中…" : isPartnership ? "送出合作邀約" : "送出回報"}
      </button>
    </div>
  );
}
