"use client";

// Станции фирмы и их короткие имена (05.10). Имя составляется само при загрузке выписки
// или счёта (station-name.ts), а здесь его поправляют — до этого переименовать станцию
// было негде, и предпросмотр требовал придумать имя сразу, на каждую новую станцию.
//
// Свёрнуто по умолчанию: экран «Договорные цены» про цены, а имена правят редко.
// Пустое поле законно — тогда на экранах снова составленное имя (оно же в подсказке поля).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { renameStation } from "@/lib/actions/fuel-prices";
import { autoShortName, STATION_SHORT_MAX } from "@/lib/fuel-audit/station-name";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type StationNameRow = { id: string; name_raw: string; short_name: string };

export function StationNames({ stations }: { stations: StationNameRow[] }) {
  const { t } = useI18n();
  if (stations.length === 0) return null;
  // Порядок — по названию из файла (так отдаёт сервер), а не по короткому имени: иначе
  // после сохранения строка уезжает на другое место, и человек теряет её из виду.
  const sorted = stations;
  return (
    <details className="group rounded-2xl bg-card p-4 shadow-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold">
        <span>
          {t("fuelStationsTitle")} <span className="font-normal text-muted-foreground">· {stations.length}</span>
        </span>
        <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">›</span>
      </summary>
      <p className="mt-1 text-xs leading-snug text-muted-foreground">{t("fuelStationsHint")}</p>
      <ul className="mt-3 divide-y divide-border">
        {sorted.map((s) => (
          <StationNameRowEdit key={s.id} station={s} label={t("fuelStatementShortName")} />
        ))}
      </ul>
    </details>
  );
}

function StationNameRowEdit({ station, label }: { station: StationNameRow; label: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState(station.short_name);
  const [saved, setSaved] = useState(station.short_name);
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);
  const [pending, run] = useGuardedSubmit();
  const dirty = value.trim() !== saved;

  const save = () =>
    run(async () => {
      setMessage(null);
      try {
        const r = await renameStation(station.id, value);
        if (!r.ok) {
          setMessage({ text: tError(r.error), warn: true });
          return;
        }
        setSaved(value.trim());
        setValue(value.trim());
        setMessage({ text: t("fuelStationSaved"), warn: false });
        router.refresh();
      } catch (e) {
        setMessage({ text: tError(errorCode(e)), warn: true });
      }
    });

  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <p className="text-xs leading-snug break-words text-muted-foreground">{station.name_raw}</p>
      <form
        className="mt-1 flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty) save();
        }}
      >
        <Input
          aria-label={`${label}: ${station.name_raw}`}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setMessage(null);
          }}
          placeholder={autoShortName(station.name_raw)}
          maxLength={STATION_SHORT_MAX}
          className="min-w-0 flex-1"
        />
        {dirty && (
          <Button type="submit" loading={pending} className="shrink-0">
            {t("save")}
          </Button>
        )}
      </form>
      {message && (
        <p role={message.warn ? "alert" : "status"} className={`mt-1 text-xs ${message.warn ? "text-danger" : "text-success"}`}>
          {message.text}
        </p>
      )}
    </li>
  );
}
