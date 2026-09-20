// Ночная уборка: кого пора отправить в архив по наступившей дате увольнения.
//
// Увольнение с будущей датой архив не ставит — человек работает до последнего
// дня (см. dismissal-schedule.ts). Кто-то должен убрать его, когда день настал,
// и это не может быть человек: кадровик не обязан помнить про каждого ушедшего,
// а пока он помнит, уволенный сидит в списке, в расчёте отпусков и в составе
// инструктажей.
//
// Порядок внутри обязателен: СНАЧАЛА архив, ПОТОМ освобождение имущества.
// `releaseEmployeeHoldings` сам отказывается работать с неархивным человеком —
// при обратном порядке машина и карта остались бы за ушедшим, а журнал
// отрапортовал бы успех.
import { createAdminClient } from "@/lib/supabase/admin";
import { releaseEmployeeHoldings } from "./release-server";
import { todayIn } from "@/lib/i18n/datetime";

export interface DismissalSweepResult {
  /** Сколько человек ушло в архив в этом прогоне. */
  archived: number;
  /** Сколько раз не удалось снять машину/тур/карту — разбирают руками. */
  releaseFailures: number;
}

/**
 * Архивирует всех, у кого дата увольнения уже прошла, а архива ещё нет.
 *
 * Идёт по организациям: «сегодня» у каждой своё (часовой пояс фирмы), и общий
 * UTC-день уволил бы человека на сутки раньше или позже.
 */
export async function sweepScheduledDismissals(): Promise<DismissalSweepResult> {
  const db = createAdminClient();
  const result: DismissalSweepResult = { archived: 0, releaseFailures: 0 };

  const { data: orgs, error: orgsError } = await db
    .from("organizations")
    .select("id, timezone");
  if (orgsError) {
    console.error("[dismissal-sweep] организации не прочитаны", orgsError.message);
    return result;
  }

  for (const org of orgs ?? []) {
    const today = todayIn((org.timezone as string | null) ?? null);

    // `archived_by` заполняется уже при НАЗНАЧЕНИИ увольнения — это тот, кто
    // принял решение. Журнал передач требует реального пользователя (колонка
    // `recorded_by` не допускает пустого значения), а живого человека ночью
    // рядом нет: пишем в журнал автора решения, а не безликую систему.
    const { data: due, error } = await db
      .from("employees")
      .select("id, archived_by")
      .eq("organization_id", org.id as string)
      .is("archived_at", null)
      .not("employed_until", "is", null)
      .lte("employed_until", today);
    if (error) {
      console.error("[dismissal-sweep] выборка не удалась", org.id, error.message);
      continue;
    }
    if (!due?.length) continue;

    for (const person of due) {
      const { data: archived, error: archiveError } = await db
        .from("employees")
        .update({ archived_at: new Date().toISOString() })
        .eq("id", person.id as string)
        .eq("organization_id", org.id as string)
        .is("archived_at", null)
        .select("id");
      if (archiveError || !archived?.length) {
        // Ноль строк без ошибки — кто-то успел архивировать параллельно.
        if (archiveError) console.error("[dismissal-sweep] архив не удался", person.id, archiveError.message);
        continue;
      }
      result.archived += 1;

      const actorId = person.archived_by as string | null;
      if (!actorId) {
        // Автора решения нет — значит запись пришла не из процесса увольнения
        // (ручная правка, импорт). Архив уже стоит, но снимать имущество без
        // автора нельзя: журнал передач не примет строку, и возврат прошёл бы
        // наполовину. Пусть кадровик снимет вручную — это видно в карточке.
        result.releaseFailures += 1;
        console.error("[dismissal-sweep] нет автора решения, имущество не снято", person.id);
        continue;
      }

      // Причина в журнале передач — служебная: живого человека, который бы её
      // написал в эту минуту, здесь нет, а автор решения указан отдельно.
      const released = await releaseEmployeeHoldings(
        db,
        org.id as string,
        person.id as string,
        actorId,
        today,
        "Kündigung zum Stichtag",
      );
      if (released.failed.length > 0) result.releaseFailures += 1;
    }
  }

  return result;
}
