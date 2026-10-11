"use client";

// Решение у находки: «В порядке», «Не та машина», «Нарушение» и «Вернуть» (спек 2026-10-11,
// § 3.6).
//
// Почему возврат стоит рядом, а не спрятан: решили неверно — это чинится, а не остаётся
// навсегда. Подпись под решением ставит сервер из сессии, клиент её не присылает вовсе
// (страж 158), поэтому здесь нет ни одного поля «кто».
//
// Комментарий обязателен у ЖЁСТКОЙ находки при любом решении: «я смотрел» без слов у
// критичного — не разбор. У мягкой «В порядке» ставится одним нажатием, а «Нарушение» и «Не
// та машина» всё равно открывают поле: там слова почти всегда есть, но требовать их сервер
// не станет. При возврате отправляем УЖЕ СОХРАНЁННЫЙ комментарий обратно: действие пишет поле
// целиком, и пустая строка стёрла бы объяснение, написанное коллегой неделю назад.
//
// «Не та машина» — только у находки по заправке. Если у заправки машины ещё нет, правильную
// можно назвать тут же (та же привязка, что «Указать машину»). Если машина уже стоит —
// перепривязка живёт в карточке заправки, сюда ведёт ссылка; а решение «не та» выносится,
// когда правильную назвать нельзя.
//
// После ЛЮБОГО отказа страница перечитывается: чаще всего он значит, что коллега успел
// раньше, и карточка на экране уже устарела.
import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { assignFindingVehicle, getFindingDetails, setFindingStatus } from "@/lib/actions/fuel-audit";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import type { FindingVerdict } from "@/lib/fuel-audit/month";
import type { VehicleOptionRow } from "@/lib/fuel-audit/query";

/** Столько же, сколько принимает действие: объяснение в два-три предложения. */
const NOTE_MAX = 500;
/** Заметка ручной привязки короче (как на карточке заправки). */
const ASSIGN_NOTE_MAX = 300;

type Decision = Exclude<FindingVerdict, "open">;

const VERDICT_KEY: Record<Decision, string> = {
  ok: "fuelVerdictOk",
  wrong_vehicle: "fuelVerdictWrongVehicle",
  violation: "fuelVerdictViolation",
};

/** Парк для «Не та машина»; пустой список — назвать машину здесь нельзя (она уже стоит). */
type Fleet = { state: "idle" | "loading" } | { state: "ready"; vehicles: VehicleOptionRow[] };

export function FindingActions({
  id,
  status,
  note,
  hard,
  transactionId,
}: {
  id: string;
  /** Уже приведённый статус: старые «проверено» и «объяснено» — это «в порядке». */
  status: FindingVerdict;
  /** Комментарий, который уже лежит на находке: его же возвращаем при возврате решения. */
  note: string;
  /** Жёсткая находка: без комментария решение не принимается. */
  hard: boolean;
  /** Заправка находки; null — находка по периоду, и «Не та машина» ей не предлагается. */
  transactionId: string | null;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  const [form, setForm] = useState<Decision | null>(null);
  const [text, setText] = useState(note);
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
        finish(await assignFindingVehicle(id, null, vehicleId, text.slice(0, ASSIGN_NOTE_MAX)));
      } catch (e) {
        setError(tError(errorCode(e)));
        router.refresh();
      }
    });

  const openForm = (decision: Decision) => {
    setError(null);
    setText(note);
    setVehicleId("");
    setForm(decision);
    // Парк спрашиваем один раз и только для «Не та машина»: находок сотни, нажимают единицы.
    if (decision === "wrong_vehicle" && fleet.state === "idle") {
      setFleet({ state: "loading" });
      getFindingDetails(id)
        .then((r) => setFleet({ state: "ready", vehicles: r.ok && r.data?.assign ? r.data.assign.vehicles : [] }))
        // Парк не прочитался — решение «не та» вынести всё равно можно.
        .catch(() => setFleet({ state: "ready", vehicles: [] }));
    }
  };

  const pick = (decision: Decision) => {
    if (!hard && decision === "ok") save("ok", note);
    else openForm(decision);
  };

  const decisions: Decision[] = transactionId ? ["ok", "wrong_vehicle", "violation"] : ["ok", "violation"];
  const canName = form === "wrong_vehicle" && fleet.state === "ready" && fleet.vehicles.length > 0;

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
              loading={pending && !hard && d === "ok"}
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
            if (hard && !text.trim()) {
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
          {form === "wrong_vehicle" && fleet.state === "ready" && fleet.vehicles.length === 0 && transactionId && (
            // Машина у заправки уже стоит: другую называют в карточке заправки, там же и отмена.
            <p className="text-xs leading-snug text-muted-foreground">
              {t("fuelVerdictRebindHint")}{" "}
              <Link prefetch={false} href={`/fuel/transactions/${transactionId}`} className={buttonClasses("secondary", "mt-1 min-h-8 px-2.5 py-1 text-xs")}>
                {t("auditOpenTransaction")}
              </Link>
            </p>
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
              required={hard && !(canName && vehicleId)}
            />
            {hard && <p className="mt-1 text-[11px] text-muted-foreground">{t("fuelVerdictNoteHard")}</p>}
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
