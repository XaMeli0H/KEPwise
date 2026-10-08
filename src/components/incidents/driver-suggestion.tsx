"use client";

// Кто был за рулём: подсказка и выбор. Один компонент на заведение штрафа, на
// карточку штрафа и на ДТП — иначе правило «как показывать источник»
// разъехалось бы по экранам, и в одном из них имя однажды появилось бы без
// объяснения.
//
// Экшены приходят ПАРАМЕТРОМ (`suggest`, `save`): ссылка на server action
// сериализуема, и серверный компонент вправе её передать. Правило 3.2 —
// что подставляем сами, а что спрашиваем — остаётся ОДНО на штраф и на ДТП.
//
// ГЛАВНОЕ ПРАВИЛО ЭКРАНА: имя водителя на письме из органа ведёт к передаче в
// орган, удержанию из зарплаты и разговору с человеком. Поэтому рядом с именем
// всегда стоит, НА ЧЁМ построен вывод (`explainKey` из правила 3.2), а пустое
// поле подписано словами «мы не знаем» — не «никто не ехал».
//
// Что подставляется само, а что спрашивается:
//   • план и закрепление — подставляются сразу при заведении: экран существует
//     ради «завести письмо за минуту»;
//   • нынешний водитель (`current`) — только ВОПРОСОМ: истории на тот момент
//     нет, и подстановка была бы подменой прошлого настоящим (спек § 3.2);
//   • несколько кандидатов — выбирает человек, экран не угадывает;
//   • в карточке НЕ подставляется ничего: там каждое изменение — запись в базу,
//     и молча записывать за человека нельзя.
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { setFineDriver, suggestFineDriver } from "@/lib/actions/fines";
import { FINE_SOURCE_KEY } from "@/lib/incidents/fine-labels";
import { formatDate } from "@/lib/i18n/datetime";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { isOtherCompany, type DriverSuggestionResult as Suggestion } from "@/lib/incidents/suggest";
import type { FineDriverSource } from "@/types/database";

export interface PersonOption {
  id: string;
  label: string;
  archived: boolean;
}

export interface DriverChoice {
  driverId: string | null;
  source: FineDriverSource | null;
  unresolved: boolean;
}

/** Запрос подсказки: у штрафа и у ДТП он один и тот же по форме. */
export type SuggestDriver = (vehicleId: string, occurredAt: string) => Promise<Suggestion>;

/** Сохранение выбора у ШТРАФА: там «водитель не установлен» — штатный исход. */
export type SaveDriverWithUnresolved = (
  entityId: string,
  driverId: string | null,
  unresolved: boolean,
  source: FineDriverSource,
) => Promise<void>;

/**
 * Сохранение выбора у ДТП. Параметра «не установлен» у него НЕТ и быть не
 * должно: кто-то же вёл машину, и пустой водитель здесь — не исход, а ещё не
 * заполненное поле. Отсюда и разные подписи экшенов — подгонять их друг под
 * друга значило бы завести у ДТП исход, которого не бывает.
 */
export type SaveDriverAlways = (
  entityId: string,
  driverId: string | null,
  source: FineDriverSource,
) => Promise<void>;

const EMPTY: DriverChoice = { driverId: null, source: null, unresolved: false };
/** Момент из `<input type="datetime-local">`; без него спрашивать нечего. */
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** {date} и {since} приходят как YYYY-MM-DD — человеку показываем 12.06.2026. */
function fill(text: string, params: Record<string, string | number>, locale: string): string {
  return text.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const raw = params[key];
    if (raw === undefined) return "";
    const s = String(raw);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? formatDate(s, null, locale) : s;
  });
}

export function DriverSuggestion({
  people,
  vehicleId,
  occurredAt,
  initial,
  entityId,
  disabled = false,
  suggest = suggestFineDriver,
  save = setFineDriver,
  allowUnresolved = true,
}: {
  people: PersonOption[];
  vehicleId: string | null;
  /** Локальная минута в поясе фирмы: «2026-06-12T23:50». */
  occurredAt: string;
  initial?: DriverChoice;
  /** Задан — выбор сразу уходит в базу; иначе форма несёт его скрытыми полями. */
  entityId?: string;
  disabled?: boolean;
  /** Подсказка: штраф — `suggestFineDriver`, ДТП — `suggestAccidentDriver`. */
  suggest?: SuggestDriver;
  /** Запись выбора; форма заведения обходится без неё (скрытые поля). */
  save?: SaveDriverWithUnresolved | SaveDriverAlways;
  /** У ДТП исхода «водитель не установлен» нет: кто-то же вёл машину. */
  allowUnresolved?: boolean;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const [choice, setChoice] = useState<DriverChoice>(initial ?? EMPTY);
  // Подсказка хранится ВМЕСТЕ со своим ключом «машина|момент»: иначе после
  // правки момента экран секунду показывал бы объяснение от прежнего запроса.
  const [sugg, setSugg] = useState<{ key: string; value: Suggestion } | null>(null);
  // Отказ подсказки тоже помечен ключом: иначе он пережил бы смену машины и
  // висел бы над уже успешным ответом.
  const [suggestFail, setSuggestFail] = useState<{ key: string; code: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, startSaving] = useTransition();
  const decided = Boolean(choice.driverId || choice.unresolved);
  // Водитель, подставленный машиной, обязан объяснять СЕБЯ и в карточке — иначе
  // имя на письме из органа выглядит увереннее, чем оно есть, а по этому имени
  // идут передача в орган и удержание из зарплаты. Поэтому подсказку спрашиваем
  // и ради объяснения уже сохранённого выбора — в том числе на просмотре.
  // Выбранного руками объяснять нечем: пометка «выбран вручную» и есть ответ.
  const autoSourced = Boolean(choice.source && choice.source !== "manual");
  const wants = !entityId || autoSourced || (!disabled && (!decided || picking));
  const key = vehicleId && MOMENT.test(occurredAt) ? `${vehicleId}|${occurredAt}` : null;
  const applied = useRef<string | null>(null);

  // Состояние «идёт запрос» НЕ держим отдельной переменной: setState прямо в
  // теле эффекта — та самая каскадная перерисовка, которую ловит линтер. Ответа
  // на текущий ключ ещё нет и отказа тоже нет — значит идёт запрос.
  useEffect(() => {
    if (!key || !wants) return;
    const [vid, at] = key.split("|");
    let alive = true;
    suggest(vid, at)
      .then((s) => {
        if (!alive) return;
        setSugg({ key, value: s });
        // Подставляем сами только в форме и только достоверные исходы.
        // «Машина тогда была в другой фирме» ничего не подставляет — и снимает то, что
        // подставила прежняя подсказка (момент поправили): чужой водитель на письме хуже пустого.
        if (isOtherCompany(s) && !entityId && applied.current !== null) {
          applied.current = null;
          setChoice((c) => (c.source === "plan" || c.source === "assignment" ? EMPTY : c));
        }
        if (!isOtherCompany(s) && !entityId && applied.current !== key && (s.source === "plan" || s.source === "assignment")) {
          applied.current = key;
          setChoice({ driverId: s.employeeId, source: s.source, unresolved: false });
        }
      })
      .catch((e) => {
        if (alive) setSuggestFail({ key, code: errorCode(e) ?? "error" });
      });
    return () => {
      alive = false;
    };
  }, [key, wants, entityId, suggest]);

  const nameOf = (id: string | null) => (id ? (people.find((p) => p.id === id)?.label ?? "—") : null);

  /** Один вход для любого выбора: в форме — состояние, в карточке — запись. */
  const apply = (next: DriverChoice) => {
    setChoice(next);
    setPicking(false);
    if (!entityId) return;
    startSaving(async () => {
      setSaveError(null);
      try {
        // Приведение — цена разных подписей экшенов (см. SaveDriverAlways).
        // Разводит их ровно то, чем эти сущности отличаются: у штрафа исход
        // «не установлен» есть, у ДТП его нет, и лишний аргумент уехал бы в
        // чужой параметр — то есть записал бы «true» источником водителя.
        if (allowUnresolved) {
          await (save as SaveDriverWithUnresolved)(
            entityId,
            next.driverId,
            next.unresolved,
            next.source ?? "manual",
          );
        } else {
          await (save as SaveDriverAlways)(entityId, next.driverId, next.source ?? "manual");
        }
        router.refresh();
      } catch (e) {
        setSaveError(errorCode(e) ?? "error");
        setChoice(initial ?? EMPTY);
      }
    });
  };

  const busy = disabled || saving;
  const answer = sugg && sugg.key === key ? sugg.value : null;
  // Исход «в другой фирме» — отдельная строка; остальная разметка работает с прежней формой.
  const elsewhere = answer && isOtherCompany(answer) ? answer : null;
  const live = answer && !isOtherCompany(answer) ? answer : null;
  const failed = suggestFail && suggestFail.key === key ? suggestFail.code : null;
  const loading = Boolean(key && wants && !answer && !failed);
  // Объяснение показываем, только пока показанное имя ЕСТЬ вывод подсказки:
  // после ручной правки оно объясняло бы чужой выбор.
  const explains = live && live.explainKey && choice.driverId === live.employeeId && choice.source === live.source;

  return (
    <div className="space-y-2">
      {!entityId && (
        <>
          <input type="hidden" name="driver_id" value={choice.driverId ?? ""} />
          <input type="hidden" name="driver_source" value={choice.source ?? ""} />
          <input type="hidden" name="driver_unresolved" value={choice.unresolved ? "1" : ""} />
        </>
      )}

      {/* Что выбрано сейчас. */}
      {choice.unresolved ? (
        <p className="text-sm font-medium">{t("fineStDriverUnresolved")}</p>
      ) : choice.driverId ? (
        <p className="text-sm font-medium">
          {nameOf(choice.driverId)}
          {choice.source && (
            <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
              {t(FINE_SOURCE_KEY[choice.source])}
            </span>
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noDriver")}</p>
      )}

      {explains && (
        <p className="text-[11px] leading-snug text-muted-foreground">
          {fill(t(live.explainKey!), live.explainParams, locale)}
        </p>
      )}
      {live && live.warningKey && choice.driverId === live.employeeId && (
        <p className="text-[11px] leading-snug text-warning">{t(live.warningKey)}</p>
      )}

      {elsewhere && !loading && (
        <p className="rounded-xl border border-border p-2 text-[11px] leading-snug text-muted-foreground">
          {fill(
            t(elsewhere.phase === "before" ? "lnkSuggBefore" : "lnkSuggAfter"),
            { company: elsewhere.companyName, date: elsewhere.since },
            locale,
          )}
        </p>
      )}

      {!key && <p className="text-[11px] text-muted-foreground">{t("fineNeedVehicleAndMoment")}</p>}
      {loading && <p className="text-[11px] text-muted-foreground">{t("fineSuggestPending")}</p>}

      {/* Нынешний водитель — только вопросом, и в карточке вопросом тоже. */}
      {live && !loading && live.source === "current" && !decided && (
        <div className="rounded-xl border border-border p-2">
          <p className="text-[11px] leading-snug text-muted-foreground">
            {fill(t("incSrcCurrentExplain"), live.explainParams, locale)}
          </p>
          <p className="mt-1 text-sm font-medium">{nameOf(live.employeeId)}</p>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            className="mt-2"
            onClick={() => apply({ driverId: live.employeeId, source: "current", unresolved: false })}
          >
            {t("confirm")}
          </Button>
        </div>
      )}

      {/* Несколько кандидатов плана — выбирает человек, экран не угадывает. */}
      {live && !loading && !decided && live.employeeId === null && live.candidates.some((c) => c.reason === "plan") && (
        <div className="rounded-xl border border-border p-2">
          <p className="text-[11px] text-muted-foreground">{t("fineDriverCandidates")}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {live.candidates
              .filter((c) => c.reason === "plan")
              .map((c) => (
                <Button
                  key={c.employeeId}
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => apply({ driverId: c.employeeId, source: "manual", unresolved: false })}
                >
                  {nameOf(c.employeeId)}
                  {c.tourNumber ? ` · ${c.tourNumber}` : ""}
                </Button>
              ))}
          </div>
        </div>
      )}

      {/* Ни закрепления, ни плана: поле пустое, и экран объясняет почему. */}
      {live && !loading && !decided && live.employeeId === null && !live.candidates.some((c) => c.reason === "plan") && (
        <p className="text-[11px] leading-snug text-muted-foreground">{t("fineDriverNoClue")}</p>
      )}

      {!disabled && (picking || !decided) && (
        <Select
          aria-label={t("driver")}
          value={choice.driverId ?? ""}
          disabled={busy}
          onChange={(e) =>
            apply(
              e.target.value
                ? { driverId: e.target.value, source: "manual", unresolved: false }
                : EMPTY,
            )
          }
        >
          <option value="">{t("noDriver")}</option>
          {people
            .filter((p) => !p.archived)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          {/* Архивные — отдельной группой: штраф прошлого месяца называет
              человека, который уже уволился, и прятать его нельзя. */}
          {people.some((p) => p.archived) && (
            <optgroup label={t("archivedLabel")}>
              {people
                .filter((p) => p.archived)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
            </optgroup>
          )}
        </Select>
      )}

      {!disabled && (
        <div className="flex flex-wrap gap-2">
          {decided && !picking && (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setPicking(true)}>
              {t("fineDriverPickOther")}
            </Button>
          )}
          {/* «Водитель не установлен» — штатный исход ШТРАФА (Halterhaftung).
              У ДТП такого исхода нет, и кнопки тоже нет: кто-то вёл машину. */}
          {allowUnresolved && !choice.unresolved && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => apply({ driverId: null, source: null, unresolved: true })}
            >
              {t("fineDriverUnresolvedSet")}
            </Button>
          )}
        </div>
      )}

      {(saveError || failed) && (
        <p role="alert" className="text-sm text-danger">
          {tError(saveError ?? failed)}
        </p>
      )}
    </div>
  );
}
