"use client"; // 錯誤邊界必須是 Client Component

import { useEffect } from "react";
import ErrorMessage from "./error-message";
import SiteHeader from "./site-header";
import SiteFooter from "./site-footer";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-4 pb-12 sm:px-6">
        <ErrorMessage retry={retry} />
        <SiteFooter />
      </main>
    </>
  );
}
