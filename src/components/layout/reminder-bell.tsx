// src/components/layout/reminder-bell.tsx — колокольчик с числом напоминаний.
//
// Серверный компонент, который оболочка получает готовым элементом и рисует
// внутри `<Suspense>`. Смысл — не в разметке, а в том, ЧЕГО страница больше
// не ждёт: число на бейдже считает движок напоминаний (20 запросов в шесть
// ступеней), и до 12.09 layout ждал его на КАЖДОЙ странице до первого байта.
// Теперь HTML уходит сразу, а цифра доезжает следом отдельным куском потока.
import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { routedReminders } from "@/lib/reminders/personal";
import { isBroadcastReminder } from "@/lib/reminders/query";
import { t, type Locale } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";

export function BellLink({ locale, count = 0 }: { locale: Locale; count?: number }) {
  return (
    <Link
      href="/reminders"
      aria-label={t(locale, "notifications")}
      className="relative shrink-0 rounded-lg p-2 text-muted-foreground hover:bg-muted"
    >
      <AppIcon name="bell" className="size-5" />
      {count > 0 && (
        <span className="absolute -top-0.5 right-0 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
          {count > 9 ? "9+" : count}
        </span>
      )}
    </Link>
  );
}

/**
 * Бейдж: персональные напоминания зрителя (+1 без 2FA — на /reminders это
 * отдельная строка) + `extra` от оболочки (ожидающий запрос доступа).
 * Fail-soft: ошибка движка = колокольчик без цифры, страница не страдает.
 */
export async function ReminderBell({
  session,
  locale,
  extra = 0,
}: {
  session: SessionContext;
  locale: Locale;
  extra?: number;
}) {
  let count = extra;
  try {
    const { reminders } = await routedReminders(session);
    // Дни рождения приходят всем и ничего не требуют: в красной цифре им не
    // место, иначе у каждого сотрудника постоянно висит «3», как будто горит.
    // На странице они остаются в разделе «Для информации».
    // Второй фактор — рекомендация, а не долг (решение 20.09): в красную цифру
    // он тоже не идёт, иначе у всех без 2FA висит единица, которую нечем снять.
    count += reminders.filter((r) => !isBroadcastReminder(r.category)).length;
  } catch {
    /* бейдж не критичен */
  }
  return <BellLink locale={locale} count={count} />;
}
