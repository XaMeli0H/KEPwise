"use client";

// Граница ошибок страниц внутри оболочки. Сбой одного экрана остаётся внутри
// него: меню, шапка и навигация на месте, человек может повторить или уйти
// назад. Сбой самой оболочки ловит app/error.tsx уровнем выше.
import { useRouter } from "next/navigation";
import { ErrorPanel } from "@/components/errors/error-panel";
import { useI18n } from "@/lib/i18n/context";

export default function AppError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <ErrorPanel
      error={error}
      texts={{
        title: t("errorBoundaryTitle"),
        hint: t("errorBoundaryHint"),
        retry: t("errorBoundaryRetry"),
        back: t("back"),
        code: t("errorBoundaryCode"),
      }}
      // unstable_retry заново запрашивает данные с сервера (Next 16); reset()
      // только перерисовал бы то же самое и упал бы снова.
      onRetry={() => unstable_retry()}
      onBack={() => router.back()}
    />
  );
}
