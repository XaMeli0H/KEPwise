"use client";

// Граница ошибок верхнего уровня: ловит сбой оболочки приложения —
// (app)/layout.tsx, где собирается сессия, — и страниц вне оболочки (вход,
// лендинг). До 25.09 такой сбой давал голый экран Next без выхода.
// Провайдера переводов здесь нет, язык берём из <html lang>.
import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ErrorPanel } from "@/components/errors/error-panel";
import { fallbackErrorText } from "@/components/errors/fallback-text";

const noopSubscribe = () => () => {};

export default function RootError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  const router = useRouter();
  const lang = useSyncExternalStore(noopSubscribe, () => document.documentElement.lang, () => "de");
  return (
    <ErrorPanel error={error} texts={fallbackErrorText(lang)} onRetry={() => unstable_retry()} onBack={() => router.back()} />
  );
}
