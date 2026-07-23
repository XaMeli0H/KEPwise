"use client";

import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { signOut } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

// Блокирующий экран для приостановленной подписки (accessLevel === 'blocked').
// Заменяет всё приложение для владельца/админа. Оплата — на сайте (не в приложении).
// Данные орг сохранены (read-only архив в БД); при необходимости выгрузку поможет
// сделать поддержка. Платформенного админа не блокируем (проверка в layout).
export function PayScreen() {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-foreground">
          <AppIcon name="lock" className="inline size-5 -translate-y-px" /> {t("billingBlockedTitle")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("billingBlockedBody")}</p>

        <Link
          href="/"
          className="mt-5 block min-h-11 rounded-full bg-accent px-3 py-3 text-center text-sm font-medium text-accent-foreground"
        >
          {t("billingPayCta")}
        </Link>

        <form action={signOut} className="mt-3 text-center">
          <button type="submit" className="text-xs text-muted-foreground underline">
            {t("logout")}
          </button>
        </form>
      </div>
    </div>
  );
}
