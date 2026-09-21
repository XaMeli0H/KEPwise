"use client";

// Обход одометра за месяц (спек § 7, экран 4): список машин, поле на строку, один
// «Сохранить обход» на весь список.
//
// Почему одна кнопка, а не сохранение по строке: обход — это проход по стоянке с
// телефоном, сорок отдельных подтверждений превратили бы его в сорок ожиданий сети.
// Пустые строки пропускаются молча — «не дошёл до этой машины» не ошибка.
//
// Чип «ок / проверь / пусто» считается ЗДЕСЬ, до отправки: опечатка в одометре поднимает
// пробег машины навсегда (триггер 157 берёт максимум живых точек), и починить её можно
// только аннулированием. Дешевле показать сомнение до нажатия.
//
// «Проверь» ничего не блокирует (решение 30): показание меньше прошлого сохраняется
// намеренно, потому что именно вводом такую ошибку и чинят.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { interpolate } from "@/lib/i18n/interpolate";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { saveOdometerRound, voidOdometerEntry } from "@/lib/actions/fuel-odometer";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import {
  readingChip,
  shiftMonth,
  sourceLabelKey,
  type ChipLimits,
  type ChipResult,
} from "@/lib/fuel-audit/odometer-round";
// Только тип: сам модуль серверный (читает базу), и в браузер он не уезжает.
import type { RoundEntry, RoundVehicle } from "@/lib/fuel-audit/odometer-query";

const BASE_PATH = "/fuel/odometer";

export function OdometerRound({
  month,
  maxMonth,
  vehicles,
  limits,
  tz,
  canEdit,
}: {
  month: string;
  /** Текущий месяц в поясе организации: дальше него обход не предлагается. */
  maxMonth: string;
  vehicles: RoundVehicle[];
  limits: ChipLimits;
  tz: string;
  canEdit: boolean;
}) {
  const { t, tError, locale } = useI18n();
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; warn: boolean } | null>(null);
  const [pending, run] = useGuardedSubmit();

  /** Чипы считаем разом: строк десятки, и пересчёт на каждое нажатие клавиши того стоит. */
  const chips = useMemo(() => {
    const map = new Map<string, ChipResult>();
    for (const v of vehicles) map.set(v.id, readingChip(values[v.id] ?? "", v.base, v.liters, limits));
    return map;
  }, [vehicles, values, limits]);

  // «Не записаны» — машины без живой точки за этот месяц и без числа в поле. Счётчик
  // живой: человек видит, сколько осталось, не пролистывая список до конца.
  const missing = vehicles.filter(
    (v) => !v.entries.some((e) => !e.voidedAt) && chips.get(v.id)?.status === "empty",
  ).length;

  const save = () =>
    run(async () => {
      setError(null);
      setStatus(null);
      const rows = vehicles
        .filter((v) => (values[v.id] ?? "").trim() !== "")
        .map((v) => ({ vehicleId: v.id, odometer: values[v.id] }));
      if (rows.length === 0) {
        setError(t("odoNothingToSave"));
        return;
      }
      try {
        const r = await saveOdometerRound(month, rows);
        if (r.ok) {
          setValues({});
          setStatus({ text: interpolate(t("odoRoundSaved"), { n: r.saved ?? 0 }), warn: false });
          router.refresh();
          return;
        }
        // Часть обхода уже в базе. Сказать «не вышло» значит соврать: человек вернулся бы
        // и вписал те же показания второй раз, получив по две точки на одну минуту.
        if (r.error === "odoRoundPartial") {
          setStatus({
            text: `${tError(r.error)} · ${interpolate(t("odoRoundSaved"), { n: r.saved ?? 0 })}`,
            warn: true,
          });
          router.refresh();
          return;
        }
        setError(tError(r.error));
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });

  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const arrow =
    "flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground";

  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-card p-3 shadow-sm">
        <div className="flex items-center gap-2">
          <Link replace href={`${BASE_PATH}?m=${prev}`} aria-label={t("fuelPeriodPrev")} className={arrow} scroll={false}>
            ‹
          </Link>
          <div className="min-w-0 flex-1 text-center">
            <p className="text-sm font-medium tabular-nums">{monthLabel(month, locale)}</p>
            <p className={`text-xs ${missing > 0 ? "text-warning" : "text-success"}`}>
              {missing > 0 ? interpolate(t("odoRoundMissing"), { n: missing }) : t("odoRoundAllDone")}
            </p>
          </div>
          {/* Будущий месяц не предлагаем вовсе: действие его отвергает, и пустой октябрь
              с отказом при сохранении обманул бы дважды. */}
          {next <= maxMonth ? (
            <Link replace href={`${BASE_PATH}?m=${next}`} aria-label={t("fuelPeriodNext")} className={arrow} scroll={false}>
              ›
            </Link>
          ) : (
            <span className={`${arrow} opacity-30`} aria-hidden>
              ›
            </span>
          )}
        </div>
        <div className="mt-2">
          <Label htmlFor="round-month">{t("odoRoundMonth")}</Label>
          <Input
            id="round-month"
            type="month"
            value={month}
            max={maxMonth}
            onChange={(e) => {
              const m = e.target.value;
              if (m && m <= maxMonth) router.replace(`${BASE_PATH}?m=${m}`, { scroll: false });
            }}
          />
        </div>
      </div>

      {!canEdit && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t("odoRoundViewOnly")}</p>
      )}

      {vehicles.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t("odoRoundNoVehicles")}</p>
      ) : (
        <ul className="space-y-2">
          {vehicles.map((v) => (
            <li key={v.id} className="rounded-2xl bg-card p-3 shadow-sm">
              <VehicleRow
                vehicle={v}
                chip={chips.get(v.id)!}
                value={values[v.id] ?? ""}
                onChange={(text) => setValues((prev) => ({ ...prev, [v.id]: text }))}
                canEdit={canEdit}
                tz={tz}
              />
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className={`text-sm ${status.warn ? "text-warning" : "text-muted-foreground"}`}>
          {status.text}
        </p>
      )}

      {canEdit && vehicles.length > 0 && (
        // Кнопка НЕ липкая, хотя соблазн был: внизу экрана уже стоят панель разделов и
        // баннер установки, и плавающая кнопка легла прямо поверх карточки машины,
        // навсегда закрыв её показание (проверка на 390 px, 20.09).
        <Button onClick={save} loading={pending} disabled={pending} className="w-full">
          {t("odoRoundSave")}
        </Button>
      )}
    </div>
  );
}

/** «сентябрь 2026» на языке человека — месяц в заголовке читается словом, а не «2026-09». */
function monthLabel(month: string, locale: string): string {
  // Полдень UTC: любой пояс остаётся внутри того же дня, и месяц не съезжает на соседний.
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
    month: "long",
    year: "numeric",
  }).format(new Date(`${month}-15T12:00:00Z`));
}

function VehicleRow({
  vehicle,
  chip,
  value,
  onChange,
  canEdit,
  tz,
}: {
  vehicle: RoundVehicle;
  chip: ChipResult;
  value: string;
  onChange: (text: string) => void;
  canEdit: boolean;
  tz: string;
}) {
  const { t, locale } = useI18n();
  const unitKey = vehicle.electric ? "fuelKwhPer100" : "fuelPer100";

  const chipClass =
    chip.status === "ok"
      ? "bg-success/15 text-success"
      : chip.status === "check"
        ? "bg-warning/15 text-warning"
        : "bg-muted text-muted-foreground";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <p className="text-sm font-semibold">
          {vehicle.plateNumber} <span className="font-normal text-muted-foreground">№ {vehicle.fleetNumber}</span>
        </p>
        {vehicle.archived && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            {t("archivedLabel")}
          </span>
        )}
      </div>

      <p className="text-xs text-muted-foreground tabular-nums">
        {vehicle.base
          ? `${t("odoRoundLast")}: ${formatNumber(vehicle.base.odometer, locale, 0)} km · ${formatDate(vehicle.base.recordedAt, tz, locale)}`
          : t("odoRoundNoLast")}
      </p>

      {/* Прошлой точки нет, а счётчик в карточке заполнен — предлагаем его одним
          касанием. САМИ не подставляем (решение 30 и правило журнала): подтверждённое
          человеком число — показание, подставленное программой — выдумка. Но и молчать
          нельзя: без первой точки расход у фирмы не начинает считаться никогда, а
          набирать шесть цифр по памяти на стоянке человек не станет. Подпись говорит,
          откуда число, чтобы его проверили по одометру, а не приняли на веру. */}
      {canEdit && !vehicle.base && vehicle.cardOdometer != null && value.trim() === "" && (
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => onChange(String(vehicle.cardOdometer))}
            className="min-h-11 text-xs font-medium text-accent underline tabular-nums"
          >
            {interpolate(t("odoRoundUseCard"), { v: formatNumber(vehicle.cardOdometer, locale, 0) })}
          </button>
          <p className="text-[11px] text-muted-foreground">{t("odoRoundCardHint")}</p>
        </div>
      )}

      {vehicle.entries.length > 0 && (
        <div className="rounded-xl border border-border p-2">
          <p className="mb-1 text-[11px] font-medium text-muted-foreground">{t("odoRoundEntered")}</p>
          <ul className="space-y-1.5">
            {vehicle.entries.map((e) => (
              <li key={e.id}>
                <EntryLine entry={e} canEdit={canEdit} tz={tz} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {canEdit && (
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Label htmlFor={`odo-${vehicle.id}`}>{t("odometer")}</Label>
            <Input
              id={`odo-${vehicle.id}`}
              // Не type="number": разряды пишут пробелом и точкой («123 456»), а числовое
              // поле их не принимает и молча оставляет строку пустой.
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={value}
              onChange={(ev) => onChange(ev.target.value)}
              className="tabular-nums"
            />
          </div>
          <span className={`mb-1.5 shrink-0 rounded-full px-2 py-1 text-[11px] font-medium ${chipClass}`}>
            {chip.status === "ok" ? t("odoChipOk") : chip.status === "check" ? t("odoChipCheck") : t("odoChipEmpty")}
          </span>
        </div>
      )}

      {chip.status === "check" && chip.reasonKey && (
        <p role="status" className="text-xs text-warning">
          {chip.reasonKey === "odoCheckConsumption" && chip.consumption != null
            ? interpolate(t("odoCheckConsumption"), {
                v: `${formatNumber(chip.consumption, locale, 1)} ${t(unitKey)}`,
              })
            : t(chip.reasonKey)}
        </p>
      )}
      {chip.status === "ok" && chip.km != null && (
        <p className="text-xs text-muted-foreground tabular-nums">
          +{formatNumber(chip.km, locale, 0)} km
          {chip.consumption != null ? ` · ${formatNumber(chip.consumption, locale, 1)} ${t(unitKey)}` : ""}
        </p>
      )}
    </div>
  );
}

function EntryLine({ entry, canEdit, tz }: { entry: RoundEntry; canEdit: boolean; tz: string }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <p className={`text-xs tabular-nums ${entry.voidedAt ? "text-muted-foreground line-through" : ""}`}>
          {formatNumber(entry.odometer, locale, 0)} km · {formatDate(entry.recordedAt, tz, locale)}
        </p>
        <p className="text-[11px] text-muted-foreground">
          {t(sourceLabelKey(entry.source))}
          {entry.authorName ? ` · ${entry.authorName}` : ""}
        </p>
      </div>

      {entry.voidedAt ? (
        <p className="text-[11px] text-muted-foreground">
          {t("fuelTxVoided")}
          {entry.voidReason ? `: ${entry.voidReason}` : ""}
        </p>
      ) : canEdit && entry.canVoid ? (
        open ? (
          <VoidEntryForm id={entry.id} onClose={() => setOpen(false)} />
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="min-h-11 text-[11px] font-medium text-danger underline"
          >
            {t("fuelTxVoid")}
          </button>
        )
      ) : canEdit ? (
        // Причина видна СРАЗУ, а не отказом после нажатия: показание из акта передачи
        // или от телематики — доказательство (решение 31), и человек должен понимать
        // это до того, как начнёт искать пропавшую кнопку.
        <p className="text-[11px] text-muted-foreground">{t("odoNotVoidable")}</p>
      ) : null}
    </div>
  );
}

function VoidEntryForm({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, run] = useGuardedSubmit();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("fuelVoidReasonRequired"));
      return;
    }
    if (pending || confirming) return;
    setError(null);
    // Подтверждение — ДО перехода: окно внутри `run` попадает в тот же переход, а переход
    // ждёт ответа из окна, и кнопка крутится вечно (поймано на аннулировании заправки).
    setConfirming(true);
    let confirmed = false;
    try {
      confirmed = await confirm(t("fuelTxVoidHint"));
    } finally {
      setConfirming(false);
    }
    if (!confirmed) return;
    run(async () => {
      try {
        const r = await voidOdometerEntry(id, reason);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        onClose();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-2 rounded-xl border border-danger/40 p-2">
      <p className="text-[11px] leading-snug text-muted-foreground">{t("fuelTxVoidHint")}</p>
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={300}
        placeholder={t("reasonLabel")}
        aria-label={t("reasonLabel")}
        autoFocus
        required
      />
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={onClose}
          disabled={pending || confirming}
          className="shrink-0"
        >
          {t("cancel")}
        </Button>
        <Button type="submit" variant="danger" loading={pending} disabled={pending || confirming} className="flex-1">
          {t("fuelTxVoid")}
        </Button>
      </div>
      {dialog}
    </form>
  );
}
