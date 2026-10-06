"use client";

// Форма старта пересчёта (спек 6.3, п. 1): область, вид и дата отчёта, слепой
// счёт (включён), указание считающим (готовый текст). По умолчанию — одно
// место с подсказкой, что короткий пересчёт по месту блокирует меньше
// (решение 13). Мест ещё нет — только «вся локация»: обход новой фирмы, места
// заводятся прямо на экране счёта.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { startCount } from "@/lib/actions/inventory-counts";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import { INV_METHOD_KEY } from "@/components/inventory/count-labels";
import { COUNT_METHODS, type CountMethod } from "@/types/inventory";

type Scope = "one" | "some" | "all";

export function CountStartForm({
  places,
  defaultInstruction,
}: {
  /** Неархивные места с числом вещей на них. */
  places: { id: string; name: string; items: number }[];
  defaultInstruction: string;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const empty = places.length === 0;
  const [scope, setScope] = useState<Scope>(empty ? "all" : "one");
  const [one, setOne] = useState(() => (places.find((p) => p.items > 0) ?? places[0])?.id ?? "");
  const [some, setSome] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [method, setMethod] = useState<CountMethod>("stichtag");
  const [day, setDay] = useState(localToday);
  const [blind, setBlind] = useState(true);
  const [instruction, setInstruction] = useState(defaultInstruction);
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const placeIds = scope === "all" ? null : scope === "one" ? (one ? [one] : []) : some;
    if (placeIds && placeIds.length === 0) {
      setError(t("invCountPickPlaces"));
      return;
    }
    start(async () => {
      try {
        const { id } = await startCount({
          title: title.trim(),
          method,
          referenceDate: day || null,
          placeIds,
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

  const scopeBtn = (s: Scope, label: string) => (
    <button
      key={s}
      type="button"
      aria-pressed={scope === s}
      onClick={() => setScope(s)}
      className={`min-h-11 rounded-xl border px-2 text-sm ${
        scope === s ? "border-accent bg-accent/10 font-semibold" : "border-border"
      }`}
    >
      {label}
    </button>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{t("invCountScope")}</legend>
        {empty ? (
          <p className="rounded-xl bg-accent/10 p-3 text-sm">{t("invCountWalkHint")}</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              {scopeBtn("one", t("invCountScopeOne"))}
              {scopeBtn("some", t("invCountScopeSome"))}
              {scopeBtn("all", t("invCountScopeAll"))}
            </div>
            {scope === "one" && (
              <select value={one} onChange={(e) => setOne(e.target.value)} className={sheetField} aria-label={t("invPlace")}>
                {places.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.items})
                  </option>
                ))}
              </select>
            )}
            {scope === "some" && (
              <ul className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
                {places.map((p) => (
                  <li key={p.id}>
                    <label className="flex min-h-10 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={some.includes(p.id)}
                        onChange={(e) =>
                          setSome((list) => (e.target.checked ? [...list, p.id] : list.filter((x) => x !== p.id)))
                        }
                      />
                      <span className="min-w-0 flex-1">{p.name}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">{p.items}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className={`text-xs ${scope === "all" ? "text-warning" : "text-muted-foreground"}`}>
              {t(scope === "all" ? "invCountAllHint" : "invCountShortHint")}
            </p>
          </>
        )}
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
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={sheetField} />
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
