"use client";

// Форма старта пересчёта фирмы (спек 2026-10-08 § 6; спек 6.3, п. 1): места, вид и дата
// отчёта, слепой счёт (включён), указание считающим (готовый текст).
//
// Места: «Все мои места» — места-локации, которые человек видит (по умолчанию отмечены
// локации, где он состоит); место-локация включает свои комнаты, а без неё комнаты
// отмечаются по одной — короткий пересчёт по месту блокирует меньше (решение 13). Общие
// места фирмы — отдельным блоком, по умолчанию не отмечены. В базу уходит развёрнутый
// список (`expandPlaceIds`): место-локация + её комнаты + общие; пусто нельзя.
// Уровень локации у фирмы с одной локацией не показываем: её место — это «Все мои места».
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { startCount } from "@/lib/actions/inventory-counts";
import { expandPlaceIds, type PlaceRow } from "@/lib/inventory/place-tree";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import { INV_METHOD_KEY } from "@/components/inventory/count-labels";
import { COUNT_METHODS, type CountMethod } from "@/types/inventory";
import { DateField } from "@/components/ui/date-field";

/** Место в форме: полная подпись и число не списанных вещей (у места-локации — с комнатами). */
export type StartPlace = { id: string; label: string; items: number };
/**
 * Место-локация, которую человек видит: `mine` — он в ней состоит (отмечена сразу).
 * У комнат `label` — короткое имя: они стоят под своей локацией.
 */
export type StartLocation = StartPlace & { mine: boolean; rooms: StartPlace[] };

export function CountStartForm({
  multiLocation,
  locations,
  shared,
  rows,
  empty,
  defaultInstruction,
}: {
  multiLocation: boolean;
  locations: StartLocation[];
  shared: StartPlace[];
  /** Неархивные видимые места — для развёртки места-локации в комнаты. */
  rows: PlaceRow[];
  /** Реестр пуст: первый пересчёт обходом, места заводятся прямо при счёте. */
  empty: boolean;
  defaultInstruction: string;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(locations.filter((l) => l.mine).map((l) => l.id)),
  );
  const [title, setTitle] = useState("");
  const [method, setMethod] = useState<CountMethod>("stichtag");
  const [day, setDay] = useState(localToday);
  const [blind, setBlind] = useState(true);
  const [instruction, setInstruction] = useState(defaultInstruction);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allMine = locations.length > 0 && locations.every((l) => selected.has(l.id));
  const someMine = locations.some((l) => selected.has(l.id) || l.rooms.some((r) => selected.has(r.id)));
  const setAllMine = (on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const l of locations) {
        if (on) next.add(l.id);
        else next.delete(l.id);
        for (const r of l.rooms) next.delete(r.id);
      }
      return next;
    });
  // Всё видимое — Inventursperre на всё, что человек видит: предупреждаем сильнее.
  const everything = allMine && shared.every((p) => selected.has(p.id));
  const expanded = useMemo(() => expandPlaceIds([...selected], rows), [selected, rows]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (expanded.length === 0) {
      setError(t("invCountPickPlaces"));
      return;
    }
    start(async () => {
      try {
        const { id } = await startCount({
          title: title.trim(),
          method,
          referenceDate: day || null,
          placeIds: expanded,
          blind,
          instruction: instruction.trim(),
        });
        // replace: форма старта не остаётся в истории — «назад» со счёта ведёт
        // в список пересчётов, а не в пустую форму (своей ссылки «‹» больше нет).
        router.replace(`/inventory/counts/${id}/count`);
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const row = "flex min-h-10 items-center gap-2 text-sm";
  const count = (n: number) => <span className="text-xs tabular-nums text-muted-foreground">{n}</span>;
  const roomList = (l: StartLocation) =>
    l.rooms.length > 0 && (
      <ul className={multiLocation ? "ml-6 space-y-0.5" : "space-y-0.5"}>
        {l.rooms.map((r) => {
          const covered = selected.has(l.id);
          return (
            <li key={r.id}>
              <label className={`${row} ${covered ? "text-muted-foreground" : ""}`}>
                <input
                  type="checkbox"
                  checked={covered || selected.has(r.id)}
                  disabled={covered}
                  onChange={(e) => toggle(r.id, e.target.checked)}
                />
                <span className="min-w-0 flex-1 break-words">{r.label}</span>
                {count(r.items)}
              </label>
            </li>
          );
        })}
      </ul>
    );

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{t("invCountScope")}</legend>
        {empty && <p className="rounded-xl bg-accent/10 p-3 text-sm">{t("invCountWalkHint")}</p>}
        <div className="max-h-80 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
          <label className={`${row} font-medium`}>
            <input
              type="checkbox"
              checked={allMine}
              ref={(el) => {
                if (el) el.indeterminate = !allMine && someMine;
              }}
              onChange={(e) => setAllMine(e.target.checked)}
            />
            <span className="min-w-0 flex-1">{t("invCountMyPlaces")}</span>
            {!multiLocation && locations[0] && count(locations[0].items)}
          </label>
          {multiLocation ? (
            <ul className="space-y-1">
              {locations.map((l) => (
                <li key={l.id}>
                  <label className={`${row} ml-6`}>
                    <input type="checkbox" checked={selected.has(l.id)} onChange={(e) => toggle(l.id, e.target.checked)} />
                    <span className="min-w-0 flex-1 break-words">{l.label}</span>
                    {count(l.items)}
                  </label>
                  {roomList(l)}
                </li>
              ))}
            </ul>
          ) : (
            locations[0] && <div className="ml-6">{roomList(locations[0])}</div>
          )}
          {shared.length > 0 && (
            <div className="mt-2 border-t border-border pt-2">
              <p className="px-0.5 text-xs font-medium text-muted-foreground">{t("invCountSharedPlaces")}</p>
              <ul className="space-y-0.5">
                {shared.map((p) => (
                  <li key={p.id}>
                    <label className={row}>
                      <input type="checkbox" checked={selected.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                      <span className="min-w-0 flex-1 break-words">{p.label}</span>
                      {count(p.items)}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <p className={`text-xs ${everything ? "text-warning" : "text-muted-foreground"}`}>
          {t(everything ? "invCountAllHint" : "invCountShortHint")}
        </p>
      </fieldset>

      <label className={sheetLabel}>
        {t("invCountTitleLabel")}
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          placeholder={t("invCountTitlePlaceholder")}
          className={sheetField}
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className={sheetLabel}>
          {t("invCountMethod")}
          <select value={method} onChange={(e) => setMethod(e.target.value as CountMethod)} className={sheetField}>
            {COUNT_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(INV_METHOD_KEY[m])}
              </option>
            ))}
          </select>
        </label>
        <label className={sheetLabel}>
          {t("invCountReferenceDate")}
          <DateField value={day} onChange={(e) => setDay(e.target.value)} className={sheetField} />
        </label>
      </div>

      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} className="mt-1 size-4" />
        <span>
          <span className="block font-medium">{t("invCountBlind")}</span>
          <span className="block text-xs text-muted-foreground">{t("invCountBlindHint")}</span>
        </span>
      </label>

      <label className={sheetLabel}>
        {t("invCountInstruction")}
        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          rows={4}
          maxLength={4000}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-base"
        />
      </label>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invCountStartTitle")} />
    </form>
  );
}
