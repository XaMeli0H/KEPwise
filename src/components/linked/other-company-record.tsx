"use client";

// Экран «Эта запись в фирме “Б” — переключиться?» (спек § «Доступ и переключение»).
// Вместо «не найдено», когда ссылка ведёт на машину или вещь организации, где человек —
// активный член (`findRecordOrg`). Экран сам и есть вопрос: окна поверх не нужно, кнопка
// «Переключиться» — подтверждение. Действие получает вид и id записи, а не организацию:
// куда переключать, сервер решает сам.
import Link from "next/link";
import { useTransition } from "react";
import { openRecordInOtherCompany } from "@/lib/actions/linked-records";
import { useI18n } from "@/lib/i18n/context";
import type { TransferKind } from "@/lib/linked/types";
import { Button } from "@/components/ui/button";

export function OtherCompanyRecord({
  kind,
  recordId,
  companyName,
  placeName,
  currentName,
  homeHref,
}: {
  kind: TransferKind;
  recordId: string;
  companyName: string;
  /** Локация записи, если не головная. */
  placeName: string | null;
  /** Где человек сейчас — фирма (и локация) из шапки. */
  currentName: string;
  homeHref: string;
}) {
  const { t, tf } = useI18n();
  const [pending, start] = useTransition();
  const name = placeName ? `${companyName} · ${placeName}` : companyName;
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center gap-4 px-4 py-10">
      <p className="text-base font-medium text-foreground">{tf("lnkOtherRecord", { name })}</p>
      <p className="text-sm text-muted-foreground">{tf("lnkOtherRecordHint", { current: currentName })}</p>
      <Button
        type="button"
        loading={pending}
        onClick={() => start(() => openRecordInOtherCompany(kind, recordId))}
        className="w-full"
      >
        {t("lnkSwitchGo")}
      </Button>
      <Link
        href={homeHref}
        prefetch={false}
        className="text-sm text-muted-foreground underline underline-offset-2"
      >
        {t("invQrHome")}
      </Link>
    </main>
  );
}
