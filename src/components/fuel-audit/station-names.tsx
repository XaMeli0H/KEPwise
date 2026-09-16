"use client";

// Короткие имена станций. В выписке станция называется «Sprint Tankstelle (AP) -
// Chausseestr. 1, 15745 Wildau» — в списке заправок такая строка нечитаема, поэтому
// человек даёт станции короткое имя («Wildau»), и оно показывается везде вместо длинного.
//
// Сохранение — явной кнопкой, а не по уходу из поля: сохранение «по blur» не видно
// глазами, и человек не знает, записалось ли (а если отказала запись, узнаёт об этом
// случайно). Кнопка появляется, только когда строка изменена, и после записи её место
// занимает подпись «сохранено» — состояние каждой строки читается без догадок.
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { setStationShortName } from "@/lib/actions/fuel-transactions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppIcon } from "@/components/ui/app-icon";

const SHORT_NAME_MAX = 40;

export type StationRowValue = { id: string; short_name: string; name_raw: string };

export function StationShortNames({ stations }: { stations: StationRowValue[] }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const uid = useId();
  const [pending, run] = useGuardedSubmit();
  // Что набрано, что сохранено и что отказало — по станции. Подпись «сохранено» держим
  // здесь: после router.refresh() она должна остаться у той строки, которую записали.
  const [values, setValues] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  // А вот САМО ЗНАЧЕНИЕ уступает свежим пропам. После записи и router.refresh() строка
  // приходит с сервера нормализованной (пробелы по краям обрезаны), и держать поверх неё
  // локальную копию значит показывать « Wildau » как сохранённое, хотя в базе «Wildau».
  // Набранное в других строках не теряется: уступают только те, где проп догнал набранное.
  // Правка состояния прямо в рендере по смене пропа — рекомендованный React способ (эффект
  // с setState запрещён правилом react-hooks/set-state-in-effect), см. invoice-form.tsx.
  const token = stations.map((s) => `${s.id}:${s.short_name}`).join("|");
  const [shownToken, setShownToken] = useState(token);
  if (shownToken !== token) {
    setShownToken(token);
    setValues((prev) => {
      const next: Record<string, string> = {};
      for (const s of stations) {
        const typed = prev[s.id];
        if (typed !== undefined && typed.trim() !== s.short_name) next[s.id] = typed;
      }
      return next;
    });
  }

  const valueOf = (s: StationRowValue) => values[s.id] ?? s.short_name;

  const save = (s: StationRowValue) => {
    // Пробелы по краям в имя не идут — ни в базу, ни в поле: сохранённым показывается
    // ровно то, что отправлено, а не то, что осталось набранным.
    const value = valueOf(s).trim();
    setValues((prev) => ({ ...prev, [s.id]: value }));
    setError(null);
    setSaved(null);
    setSavingId(s.id);
    run(async () => {
      try {
        const r = await setStationShortName(s.id, value);
        if (!r.ok) {
          setError({ id: s.id, text: tError(r.error) });
          return;
        }
        setSaved(s.id);
        // Имя видно не только здесь: список заправок и карточка показывают его же.
        router.refresh();
      } catch (e) {
        setError({ id: s.id, text: tError(errorCode(e)) });
      } finally {
        setSavingId(null);
      }
    });
  };

  return (
    <ul className="space-y-3">
      {stations.map((s) => {
        const value = valueOf(s);
        const dirty = value.trim() !== s.short_name;
        return (
          <li key={s.id}>
            <label htmlFor={`${uid}-${s.id}`} className="block text-xs leading-snug text-muted-foreground">
              {s.name_raw}
            </label>
            <div className="mt-1 flex items-start gap-2">
              <Input
                id={`${uid}-${s.id}`}
                value={value}
                onChange={(e) => {
                  setValues((prev) => ({ ...prev, [s.id]: e.target.value }));
                  if (saved === s.id) setSaved(null);
                }}
                placeholder={t("fuelStatementShortName")}
                maxLength={SHORT_NAME_MAX}
              />
              {dirty ? (
                <Button
                  type="button"
                  onClick={() => save(s)}
                  loading={pending && savingId === s.id}
                  disabled={pending}
                  className="shrink-0"
                >
                  {t("save")}
                </Button>
              ) : (
                saved === s.id && (
                  <p role="status" className="flex min-h-11 shrink-0 items-center text-xs text-success">
                    <AppIcon name="ok" className="mr-1 inline size-4" />
                    {t("fuelStationSaved")}
                  </p>
                )
              )}
            </div>
            {error?.id === s.id && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {error.text}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
