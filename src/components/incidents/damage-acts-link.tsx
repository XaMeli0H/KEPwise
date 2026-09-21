"use client";

// Шаг «Повреждения» — ОБЯЗАТЕЛЬНЫЙ (решение владельца 20.09): пока он не закрыт,
// ни подпись, ни Unfallbericht не идут. Закрыть его можно двумя честными
// способами, и оба здесь:
//   • привязать акт Schadensaufnahme этой машины;
//   • отметить «своих повреждений нет» — задели чужую машину, наша цела, и акта
//     не будет никогда. Без этой отметки человек заводил бы пустой акт ради
//     галочки, то есть врал бы записи.
//
// ПОЧЕМУ ЭТО СВЯЗЬ, А НЕ ЗАВЕДЕНИЕ. Акт заводят на схеме кузова обычным потоком,
// ДТП — в конторе; связь ставится в любом порядке и сам акт не меняет ни на байт
// (спек § 5.1). Поэтому здесь кнопки «привязать»/«отвязать», а не форма.
//
// Кнопка «Отметить повреждения» ведёт на схему кузова и показывается ТОЛЬКО тем,
// кого та пустит, иначе человека молча выкинет на домашний экран и он решит, что
// сломалось. Пускает она `inspection`/`fleet`, а с `?accident=` — ещё и
// `incidents: edit`: шаг обязателен, и оформляющий ДТП на дороге обязан уметь
// закрыть его сам. Ремонт (`?repair=`) остаётся делом мастерской — про это
// отдельный `canRepair`.
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { linkDamageAct, setNoOwnDamage, unlinkDamageAct } from "@/lib/actions/accidents";
import { StepCard } from "@/components/incidents/accident-steps";
import { Button } from "@/components/ui/button";

/** Акт глазами карточки ДТП: дату собрал сервер в поясе фирмы. */
export interface DamageActView {
  id: string;
  dateLabel: string;
  markCount: number;
  linked: boolean;
  /** Оценка ремонта по акту, уже в валюте и в формате локали; `null` — не оценён. */
  estimateLabel: string | null;
  /** Пояснение к оценке, как написал человек. */
  estimateNote: string | null;
  /**
   * Метки «вся панель целиком» (`mark_kind = 'zone'`, легаси-формат старых
   * замеров) — схема кузова их не рисует (нет геометрии для контура), уже
   * готовые строки «вид · панель · тип» от сервера (словарь панелей знает
   * только он). Пусто, если у акта таких меток нет.
   */
  zoneMarkLabels: string[];
}

export function DamageActsLink({
  accidentId,
  acts,
  canEdit,
  active,
  /** Схема кузова с возвратом к этому ДТП; `null` — права на неё нет. */
  markHref,
  /**
   * Можно ли отсюда ЗАВОДИТЬ РЕМОНТ. Отдельно от `markHref`, потому что права
   * разные: отметить повреждения по своему ДТП может и человек с одним
   * `incidents` (шаг обязателен и делается внутри потока ДТП), а ремонт — дело
   * мастерской, и `/fleet/<id>/damage?repair=` пускает только `inspection` или
   * `fleet`. Без этого различия кнопка «Завести ремонт» вела бы такого человека
   * на домашний экран, и он решил бы, что сломалось.
   */
  canRepair = true,
  openMarks,
  noOwnDamage,
  /** Когда поставили отметку — уже в поясе фирмы; имя автора здесь не показываем. */
  noOwnDamageLabel,
  stepDone,
}: {
  accidentId: string;
  acts: DamageActView[];
  canEdit: boolean;
  active: boolean;
  markHref: string | null;
  canRepair?: boolean;
  /** Открытые отметки привязанных актов — есть ли что чинить. */
  openMarks: number;
  noOwnDamage: boolean;
  noOwnDamageLabel: string | null;
  stepDone: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const run = (tag: string, fn: () => Promise<void>) => {
    setError(null);
    setBusy(tag);
    startTransition(async () => {
      try {
        await fn();
        router.refresh();
      } catch (e) {
        setError(errorCode(e) ?? "error");
      } finally {
        setBusy(null);
      }
    });
  };

  const linked = acts.filter((a) => a.linked);
  const others = acts.filter((a) => !a.linked);

  const actRow = (a: DamageActView) => (
    <li
      key={a.id}
      className="flex items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm"
    >
      <span className="min-w-0">
        <span className="font-medium">{a.dateLabel}</span>
        <span className="text-xs text-muted-foreground">
          {" · "}
          {t("accDamageMarks").replace("{n}", String(a.markCount))}
        </span>
        {/* Оценка ремонта — из самого акта: карточка ДТП её не заводит и не
            правит, а только показывает, чтобы разговор со страховой шёл с
            числом. Не оценён — строки нет: «0 €» прочли бы как «чинить нечего». */}
        {a.estimateLabel && (
          <span className="block text-xs text-muted-foreground">
            {t("accDamageEstimate")}: <span className="font-medium">{a.estimateLabel}</span>
            {a.estimateNote ? ` · ${a.estimateNote}` : ""}
          </span>
        )}
        {/* Схема кузова не рисует «всю панель» (нет контура для заливки) — без
            этой строки акт с такой меткой выглядел бы так, будто повреждений
            нет вовсе, хотя они как раз названы (решение владельца 20.09). */}
        {a.zoneMarkLabels.length > 0 && (
          <span className="block text-xs text-muted-foreground">
            {t("accDamageZoneMarks").replace("{list}", a.zoneMarkLabels.join(", "))}
          </span>
        )}
      </span>
      {canEdit && (
        <Button
          type="button"
          variant="secondary"
          loading={busy === a.id}
          disabled={busy !== null}
          onClick={() =>
            run(a.id, () =>
              a.linked ? unlinkDamageAct(accidentId, a.id) : linkDamageAct(accidentId, a.id),
            )
          }
        >
          {a.linked ? t("accDamageUnlink") : t("accDamageLink")}
        </Button>
      )}
    </li>
  );

  return (
    <StepCard step="damage" active={active} title={t("accDamage")}>
      {/* Состояние шага — первой строкой: человек должен видеть, чего от него
          ждут, ДО того как упрётся в выключенную кнопку бланка. */}
      <p className={`text-xs leading-snug ${stepDone ? "text-success" : "text-warning"}`}>
        {stepDone ? t("accDamageStepDone") : t("accDamageStepOpen")}
      </p>

      {linked.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
            {t("accDamageLinked")}
          </p>
          <ul className="space-y-2">{linked.map(actRow)}</ul>
        </div>
      )}

      {others.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
            {t("accDamageOthers")}
          </p>
          <ul className="space-y-2">{others.map(actRow)}</ul>
        </div>
      )}

      {acts.length === 0 && <p className="text-sm text-muted-foreground">{t("accDamageNone")}</p>}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {tError(error)}
        </p>
      )}

      {markHref ? (
        <div className="space-y-2">
          <p className="text-[11px] leading-snug text-muted-foreground">{t("accDamageNewHint")}</p>
          <Link
            href={markHref}
            className="inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white"
          >
            {t("accDamageMark")}
          </Link>
          {/* «Завести ремонт» — только когда чинить есть что: кнопка над пустым
              списком обещала бы работу, которой нет. Без права мастерской молчим
              совсем: «чинить нечего» там, где чинить как раз есть что, — враньё. */}
          {!canRepair ? null : openMarks > 0 ? (
            <Link href={markHref.replace("?accident=", "?repair=")} className="block text-sm text-blue-600 hover:underline">
              {t("accRepairOpen")} →
            </Link>
          ) : linked.length > 0 ? (
            <p className="text-[11px] leading-snug text-muted-foreground">{t("accNothingToRepair")}</p>
          ) : null}
        </div>
      ) : (
        <p className="text-[11px] leading-snug text-muted-foreground">{t("accDamageNoRight")}</p>
      )}

      {/* Второй способ закрыть шаг. Отметка — утверждение человека, и снять её
          можно: повреждение находят и через два дня. */}
      <div className="space-y-2 border-t border-border pt-3">
        {noOwnDamage ? (
          <>
            <p className="text-sm">
              {noOwnDamageLabel
                ? t("accNoOwnDamageOn").replace("{date}", noOwnDamageLabel)
                : t("accNoOwnDamage")}
            </p>
            {canEdit && (
              <Button
                type="button"
                variant="secondary"
                loading={busy === "flag"}
                disabled={busy !== null}
                onClick={() => run("flag", () => setNoOwnDamage(accidentId, false))}
              >
                {t("accNoOwnDamageClear")}
              </Button>
            )}
          </>
        ) : (
          <>
            <p className="text-[11px] leading-snug text-muted-foreground">
              {t("accNoOwnDamageHint")}
            </p>
            {canEdit && (
              <Button
                type="button"
                variant="secondary"
                loading={busy === "flag"}
                disabled={busy !== null}
                onClick={() => run("flag", () => setNoOwnDamage(accidentId, true))}
              >
                {t("accNoOwnDamage")}
              </Button>
            )}
          </>
        )}
      </div>
    </StepCard>
  );
}
