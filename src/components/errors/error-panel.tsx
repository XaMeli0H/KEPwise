"use client";

// Экран сбоя внутри границы ошибок (error.tsx). Тексты передаёт граница: внутри
// оболочки — из useI18n(), на корневом уровне, где провайдера переводов ещё нет, —
// из маленькой таблицы fallback-text.ts.
//
// До 25.09 границ ошибок в приложении не было вовсе: упавший запрос на любой
// странице давал голый экран Next «Application error» — без меню, без
// навигации, выйти можно было только закрыв приложение.
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export interface ErrorTexts {
  title: string;
  hint: string;
  retry: string;
  back: string;
  code: string;
}

export function ErrorPanel({
  error,
  texts,
  onRetry,
  onBack,
}: {
  error: Error & { digest?: string };
  texts: ErrorTexts;
  onRetry: () => void;
  onBack: () => void;
}) {
  useEffect(() => {
    // В проде message стёрт (Next), digest — ключ к записи в логах Vercel.
    console.error("[error boundary]", error.digest ?? error.message);
  }, [error]);

  return (
    <div role="alert" className="mx-4 my-10 max-w-md space-y-3 rounded-2xl bg-card p-6 text-center shadow-sm sm:mx-auto">
      <h1 className="text-lg font-semibold">{texts.title}</h1>
      <p className="text-sm text-muted-foreground">{texts.hint}</p>
      <div className="flex flex-wrap justify-center gap-2 pt-1">
        <Button onClick={onRetry}>{texts.retry}</Button>
        <Button variant="secondary" onClick={onBack}>
          {texts.back}
        </Button>
      </div>
      {/* Код нужен поддержке: по нему ошибка находится в логах за минуту. */}
      {error.digest && (
        <p className="pt-1 font-mono text-[11px] text-muted-foreground">
          {texts.code}: {error.digest}
        </p>
      )}
    </div>
  );
}
