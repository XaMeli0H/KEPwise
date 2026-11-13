"use client";

// Решение у находки: «В порядке», «Не та машина», «Нарушение» и «Вернуть» (спек 2026-10-11,
// § 3.6).
//
// Почему возврат стоит рядом, а не спрятан: решили неверно — это чинится, а не остаётся
// навсегда. Подпись под решением ставит сервер из сессии, клиент её не присылает вовсе
// (страж 158), поэтому здесь нет ни одного поля «кто».
//
// Комментарий обязателен у ЖЁСТКОЙ находки при любом решении: «я смотрел» без слов у
// критичного — не разбор. С 13.11.2026 то же у трёх мягких — «две заправки подряд», «в
// нерабочий день», «в праздник» (решение владельца, `note-required.ts`): у них «В порядке»
// открывает поле, а не сохраняет сразу. У остальных мягких «В порядке» ставится одним
// нажатием, а «Нарушение» и «Не та машина» всё равно открывают поле: там слова почти всегда
// есть, но требовать их сервер не станет. При возврате отправляем УЖЕ СОХРАНЁННЫЙ комментарий
// обратно: действие пишет поле целиком, и пустая строка стёрла бы объяснение, написанное
// коллегой неделю назад.
//
// Новое решение начинается с ПУСТОГО поля (решение владельца 13.11.2026), даже если на находке
// лежит прежнее объяснение: вернули «Нарушение: поговорили с водителем», нажали «В порядке» —
// и одно нажатие «Сохранить» отправило бы в отчёт «В порядке» со словами про нарушение.
// Прежний текст остаётся на карточке и возвращается в поле кнопкой «Вставить прежнее
// объяснение»: поправить опечатку можно, не перепечатывая всё.
//
// «Не та машина» — только у находки по заправке, и нажатие открывает выбор машины: у
// заправки без машины это та же привязка, что «Указать машину», у заправки с машиной —
// перепривязка (`reassignFindingVehicle`). После неё находка обычно уходит, а строка «Машина
// указана · Отменить» остаётся. Само решение «не та» выносится, когда правильную назвать
// нельзя. В закрытом месяце заправки не перепривязывают — остаётся только решение.
//
// После ЛЮБОГО отказа страница перечитывается: чаще всего он значит, что коллега успел
// раньше, и карточка на экране уже устарела.
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { assignFindingVehicle, getFindingDetails, reassignFindingVehicle, setFindingStatus } from "@/lib/actions/fuel-audit";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import type { FindingVerdict } from "@/lib/fuel-audit/month";
import type { NoteRequirement } from "@/lib/fuel-audit/note-required";
import type { VehicleOptionRow } from "@/lib/fuel-audit/query";

/** Столько же, сколько принимает действие: объяснение в два-три предложения. */
const NOTE_MAX = 500;
/** Заметка ручной привязки короче (как на карточке заправки). */
const ASSIGN_NOTE_MAX = 300;

/** Подсказка под обязательным полем: у заметной находки слово «критичная» было бы неправдой. */
const REQUIRED_HINT_KEY: Record<Exclude<NoteRequirement, null>, string> = {
  hard: "fuelVerdictNoteHard",
  rule: "fuelVerdictNoteRule",
};

type Decision = Exclude<FindingVerdict, "open">;

const VERDICT_KEY: Record<Decision, string> = {
  ok: "fuelVerdictOk",
  wrong_vehicle: "fuelVerdictWrongVehicle",
  violation: "fuelVerdictViolation",
};

/**
 * Парк для «Не та машина». `assign` — у заправки машины нет, `reassign` — машина уже стоит,
 * `none` — назвать машину здесь нельзя (месяц закрыт или заправка аннулирована).
 */
type Fleet =
  | { state: "idle" | "loading" }
  | { state: "error"; text: string }
  | { state: "ready"; mode: "assign" | "reassign" | "none"; vehicles: VehicleOptionRow[] };

export function FindingActions({
  id,
  status,
  note,
  noteRequired,
  transactionId,
  canRebind,
}: {
  id: string;
  /** Уже приведённый статус: старые «проверено» и «объяснено» — это «в порядке». */
  status: FindingVerdict;
  /** Комментарий, который уже лежит на находке: его же возвращаем при возврате решения. */
  note: string;
  /**
   * Без комментария решение не принимается: находка критичная (`hard`) или её правило велено
   * закрывать с объяснением (`rule`). Считает `noteRequirement` — тот же, что на сервере.
   */
  noteRequired: NoteRequirement;
  /** Заправка находки; null — находка по периоду, и «Не та машина» ей не предлагается. */
  transactionId: string | null;
  /** Можно ли менять машину у заправки: в закрытом месяце — нет, сервер откажет. */
  canRebind: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [form, setForm] = useState<Decision | null>(null);
  const [text, setText] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [fleet, setFleet] = useState<Fleet>({ state: "idle" });
  const [error, setError] = useState<string | null>(null);

  const finish = (r: { ok: boolean; error?: string }) => {
    if (!r.ok) setError(tError(r.error));
    else setForm(null);
    router.refresh();
  };

  const save = (next: FindingVerdict, value: string) =>
    run(async () => {
      setError(null);
      try {
        finish(await setFindingStatus(id, next, value));
      } catch (e) {
        setError(tError(errorCode(e)));
        router.refresh();
      }
    });

  const assign = () =>
    run(async () => {
      setError(null);
      try {
        finish(
          fleet.state === "ready" && fleet.mode === "reassign"
            ? await reassignFindingVehicle(id, vehicleId, text.slice(0, ASSIGN_NOTE_MAX))
            : await assignFindingVehicle(id, null, vehicleId, text.slice(0, ASSIGN_NOTE_MAX)),
        );
      } catch (e) {
        setError(tError(errorCode(e)));
        router.refresh();
      }
    });

  // Парк спрашиваем только для «Не та машина»: находок сотни, нажимают единицы.
  const loadFleet = () => {
    setFleet({ state: "loading" });
    getFindingDetails(id)
      .then((r) => {
        if (!r.ok || !r.data) {
          setFleet({ state: "error", text: tError(r.error) });
          return;
        }
        const options = canRebind ? (r.data.assign ?? r.data.reassign) : null;
        setFleet({
          state: "ready",
          mode: !options || options.vehicles.length === 0 ? "none" : r.data.assign ? "assign" : "reassign",
          vehicles: options?.vehicles ?? [],
        });
      })
      .catch((e) => setFleet({ state: "error", text: tError(errorCode(e)) }));
  };

  const openForm = (decision: Decision) => {
    setError(null);
    // Поле пустое: прежнее объяснение относилось к прежнему решению (см. шапку файла).
    setText("");
    setVehicleId("");
    setForm(decision);
    if (decision === "wrong_vehicle" && (fleet.state === "idle" || fleet.state === "error")) loadFleet();
  };

  const pick = (decision: Decision) => {
    if (!noteRequired && decision === "ok") save("ok", note);
    else openForm(decision);
  };

  const decisions: Decision[] = transactionId ? ["ok", "wrong_vehicle", "violation"] : ["ok", "violation"];
  const canName = form === "wrong_vehicle" && fleet.state === "ready" && fleet.mode !== "none";
  // Назвали машину — это привязка, а не решение: объяснения она не требует.
  const mustExplain = noteRequired !== null && !(canName && vehicleId);

  return (
    <div className="mt-2 space-y-2">
      {form === null && status === "open" && (
        <div className="flex flex-wrap gap-2">
          {decisions.map((d) => (
            <Button
              key={d}
              type="button"
              variant="secondary"
              onClick={() => pick(d)}
              loading={pending && !noteRequired && d === "ok"}
              disabled={pending}
              className="flex-1 px-3 text-xs sm:flex-initial"
            >
              {t(VERDICT_KEY[d])}
            </Button>
          ))}
        </div>
      )}

      {form === null && status !== "open" && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => save("open", note)}
          loading={pending}
          disabled={pending}
          className="px-3 text-xs text-muted-foreground"
        >
          {t("fuelVerdictReturn")}
        </Button>
      )}

      {form !== null && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            // Машину назвали — это привязка, а не решение: находка уйдёт или останется по новой машине.
            if (canName && vehicleId) {
              assign();
              return;
            }
            if (mustExplain && !text.trim()) {
              setError(t("findingNoteRequired"));
              return;
            }
            save(form, text);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !pending) {
              e.preventDefault();
              setForm(null);
            }
          }}
          className="space-y-2 rounded-xl border border-border p-3"
        >
          <p className="text-xs font-semibold">{t(VERDICT_KEY[form])}</p>

          {form === "wrong_vehicle" && fleet.state === "loading" && (
            <p role="status" className="text-xs text-muted-foreground">{t("auditDetailsLoading")}</p>
          )}
          {canName && fleet.state === "ready" && (
            <div>
              <Label htmlFor={`${uid}-vehicle`}>{t("fuelVerdictRightVehicle")}</Label>
              <Select id={`${uid}-vehicle`} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
                <option value="">{t("fuelVerdictVehicleUnknown")}</option>
                {fleet.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plate_number}
                    {v.location ? ` · ${v.location}` : ""}
                    {v.is_archived ? ` · ${t("archivedLabel")}` : ""}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {form === "wrong_vehicle" && fleet.state === "error" && (
            // Парк не прочитался: решение вынести можно, а выбор машины — повторить.
            <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
              {fleet.text}
              <Button type="button" variant="secondary" onClick={loadFleet} className="min-h-8 px-2.5 py-1 text-xs">
                {t("fuelVerdictRetry")}
              </Button>
            </p>
          )}
          {form === "wrong_vehicle" && fleet.state === "ready" && fleet.mode === "none" && (
            <p className="text-xs leading-snug text-muted-foreground">{t(canRebind ? "fuelVerdictNoVehicles" : "fuelVerdictRebindClosed")}</p>
          )}

          <div>
            <Label htmlFor={`${uid}-note`}>{t("auditNoteLabel")}</Label>
            <Input
              id={`${uid}-note`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={NOTE_MAX}
              placeholder={t("auditNoteHint")}
              autoFocus
              required={mustExplain}
            />
            {note.trim() && text !== note && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setText(note)}
                disabled={pending}
                className="mt-1.5 min-h-8 px-2.5 py-1 text-xs"
              >
                {t("fuelVerdictReusePrev")}
              </Button>
            )}
            {mustExplain && noteRequired && (
              <p className="mt-1 text-[11px] text-muted-foreground">{t(REQUIRED_HINT_KEY[noteRequired])}</p>
            )}
            {/* Комментарий любого решения печатается в полном отчёте PDF к итогу месяца (спек 2026-11-12). */}
            <p className="mt-1 text-[11px] text-muted-foreground">{t("auditNoteToReport")}</p>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => setForm(null)} disabled={pending} className="shrink-0 px-3 text-xs">
              {t("cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={pending} className="flex-1 px-3 text-xs">
              {canName && vehicleId ? t("auditAssignVehicle") : t("save")}
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
