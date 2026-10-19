"use client";

import { useState } from "react";

export default function FeedbackForm() {
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");

  async function submit() {
    if (!message.trim() || status === "sending") return;
    setStatus("sending");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, contact }),
      });
      if (!res.ok) throw new Error();
      setStatus("done");
      setMessage("");
      setContact("");
    } catch {
      setStatus("error");
    }
  }

  if (status === "done") {
    return (
      <div className="glass rounded-xl p-8 text-center">
        <p className="text-sm font-medium text-emerald-400">已收到你的回報，謝謝！</p>
        <p className="mt-2 text-sm text-slate-400">我們會盡快處理。</p>
        <button
          type="button"
          onClick={() => setStatus("idle")}
          className="mt-5 text-sm text-sky-400 hover:text-sky-300"
        >
          再回報一則
        </button>
      </div>
    );
  }

  return (
    <div className="glass rounded-xl p-5 sm:p-6">
      <label className="block text-sm text-slate-300" htmlFor="fb-message">
        問題或建議 <span className="text-slate-500">（必填）</span>
      </label>
      <textarea
        id="fb-message"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        rows={5}
        maxLength={2000}
        placeholder="例如：某件商品價格不對、希望新增某家代理商、介面哪裡不好用…"
        className="glass mt-2 w-full resize-y rounded-lg px-3.5 py-3 text-base text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400/50 sm:text-sm"
      />

      <label className="mt-4 block text-sm text-slate-300" htmlFor="fb-contact">
        聯絡方式 <span className="text-slate-500">（選填，方便我們回覆你）</span>
      </label>
      <input
        id="fb-contact"
        type="text"
        value={contact}
        onChange={(e) => setContact(e.target.value)}
        maxLength={200}
        placeholder="Email、LINE ID 或其他"
        className="glass mt-2 w-full rounded-lg px-3.5 py-2.5 text-base text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400/50 sm:text-sm"
      />

      {status === "error" && (
        <p className="mt-3 text-sm text-red-400">送出失敗，請再試一次或直接來信。</p>
      )}

      <button
        type="button"
        onClick={submit}
        disabled={!message.trim() || status === "sending"}
        className="mt-5 w-full rounded-lg bg-sky-500 px-6 py-3 text-sm font-medium text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
      >
        {status === "sending" ? "送出中…" : "送出回報"}
      </button>
    </div>
  );
}
