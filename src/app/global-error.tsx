"use client";

// Последний рубеж: сбой корневого layout. Он заменяет весь документ, поэтому
// свои <html> и <body> и свои стили. Язык — из браузера: <html lang> ставил
// как раз упавший layout.
import "./globals.css";
import { useSyncExternalStore } from "react";
import { ErrorPanel } from "@/components/errors/error-panel";
import { fallbackErrorText } from "@/components/errors/fallback-text";

const noopSubscribe = () => () => {};

export default function GlobalError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  const lang = useSyncExternalStore(noopSubscribe, () => navigator.language.slice(0, 2), () => "de");
  return (
    <html lang={lang}>
      <body className="min-h-dvh bg-background px-4 text-foreground">
        <ErrorPanel error={error} texts={fallbackErrorText(lang)} onRetry={() => unstable_retry()} onBack={() => history.back()} />
      </body>
    </html>
  );
}
