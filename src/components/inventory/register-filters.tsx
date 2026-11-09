// Поиск и чипы реестра (спек 8): вид, категория, место, «мало», «пропала»,
// «без наклейки», «списанные». Фильтр живёт в адресе и ЗАМЕНЯЕТ его, а не
// кладёт в историю (решение 01.10, filter-history): «назад» ведёт на прежний
// экран, а не на прежний чип.
"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { INV_CATEGORY_KEY } from "@/lib/inventory/labels";
import { AppIcon } from "@/components/ui/app-icon";
import { ITEM_CATEGORIES } from "@/types/inventory";

const TOGGLES = ["low", "missing", "nolabel"] as const;

export function RegisterFilters({ places }: { places: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(params.get("q") ?? "");

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    // Итоги действий (перенос, удаление) — разовые плашки, с фильтром не живут.
    next.delete("moved");
    next.delete("deleted");
    const qs = next.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  const kind = params.get("kind");
  const disposed = params.get("status") === "disposed";
  const anyFilter =
    Boolean(kind || params.get("cat") || params.get("place") || params.get("q") || disposed) ||
    TOGGLES.some((k) => params.get(k) === "1");

  const chip = (active: boolean) =>
    `inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;
  const select =
    "h-8 shrink-0 rounded-full border border-border bg-card px-3 text-xs font-medium text-muted-foreground";

  return (
    <div className={`space-y-2 transition-opacity ${pending ? "opacity-60" : ""}`} aria-busy={pending || undefined}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q: q.trim() || null });
        }}
        className="relative"
      >
        <AppIcon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            // Стёр поиск крестиком — список сразу полный, без лишнего Enter.
            if (e.target.value === "" && params.get("q")) go({ q: null });
          }}
          placeholder={t("invSearchPlaceholder")}
          enterKeyHint="search"
          className="min-h-11 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm"
        />
      </form>

      <div className="no-scrollbar -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1">
        <button type="button" onClick={() => go({ kind: kind === "piece" ? null : "piece" })} className={chip(kind === "piece")}>
          {t("invKindPiece")}
        </button>
        <button type="button" onClick={() => go({ kind: kind === "stock" ? null : "stock" })} className={chip(kind === "stock")}>
          {t("invKindStock")}
        </button>
        <button type="button" onClick={() => go({ low: params.get("low") === "1" ? null : "1" })} className={chip(params.get("low") === "1")}>
          {t("invLow")}
        </button>
        <button
          type="button"
          onClick={() => go({ missing: params.get("missing") === "1" ? null : "1" })}
          className={chip(params.get("missing") === "1")}
        >
          {t("invStatusMissing")}
        </button>
        <button
          type="button"
          onClick={() => go({ nolabel: params.get("nolabel") === "1" ? null : "1" })}
          className={chip(params.get("nolabel") === "1")}
        >
          {t("invNoLabel")}
        </button>
        <button type="button" onClick={() => go({ status: disposed ? null : "disposed" })} className={chip(disposed)}>
          {t("invFilterDisposed")}
        </button>
        <select
          value={params.get("cat") ?? ""}
          onChange={(e) => go({ cat: e.target.value || null })}
          className={`${select} ${params.get("cat") ? "border-accent text-foreground" : ""}`}
          aria-label={t("invCategory")}
        >
          <option value="">{t("invAllCategories")}</option>
          {ITEM_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(INV_CATEGORY_KEY[c])}
            </option>
          ))}
        </select>
        {places.length > 1 && (
          <select
            value={params.get("place") ?? ""}
            onChange={(e) => go({ place: e.target.value || null })}
            className={`${select} ${params.get("place") ? "border-accent text-foreground" : ""}`}
            aria-label={t("invPlace")}
          >
            <option value="">{t("invAllPlaces")}</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {anyFilter && (
          <button
            type="button"
            onClick={() => {
              setQ("");
              start(() => router.replace(pathname, { scroll: false }));
            }}
            className="inline-flex h-8 shrink-0 items-center px-2 text-xs font-medium text-accent"
          >
            {t("invResetFilters")}
          </button>
        )}
      </div>
    </div>
  );
}
