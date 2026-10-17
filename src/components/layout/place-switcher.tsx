"use client";

// Панель «где я работаю» из шапки (27.09): сверху фирмы аккаунта, ниже —
// локации активной фирмы, в которые человек может войти (основная тоже).
// Каждый раздел — только когда в нём больше одного пункта (`placeSwitchOptions`).
//
// Одно нажатие — и смена: без подтверждения и без «Применить» (просьба
// владельца). Действия те же, что у переключателей в «Инструментах»
// (`switchCompany`, `switchDepot`): те же проверки членства на сервере, тот же
// cookie. Отличие одно — передаём текущую страницу, и сервер оставляет на ней,
// если она есть в новом месте.
//
// «Все локации» (07.10) — первым пунктом раздела локаций: общий вид только для
// чтения по всем депо (`switchToAllLocations`). В общем виде отмечен он, а не
// активная локация: нажать на неё — значит выйти из общего вида в неё.
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { switchCompany, switchDepot, switchToAllLocations } from "@/lib/actions/depots";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { AppIcon } from "@/components/ui/app-icon";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";
import type { PlaceSwitchOptions } from "@/lib/auth/place-switch";

export type CompanyLite = { id: string; name: string };

/** Ключ пункта «Все локации» для отметки «идёт смена» — не id организации. */
const ALL = "all";

export function PlaceSheet({
  open,
  onClose,
  show,
  companies,
  depots,
  activeId,
  companyId,
  companyName,
  pathname,
  unreadCompanies = {},
  allActive = false,
  headIsCompany = false,
}: {
  open: boolean;
  onClose: () => void;
  show: PlaceSwitchOptions;
  companies: CompanyLite[];
  depots: DepotInfo[];
  /** Активная организация — локация (или сама компания, если это основная). */
  activeId: string | null;
  /** Компания активной локации — отмечается текущей в списке фирм. */
  companyId: string | null;
  companyName: string | null;
  pathname: string;
  /** Непрочитанное в чате по фирмам (202, Р6): у другой фирмы — своя красная точка. */
  unreadCompanies?: Record<string, number>;
  /** Открыт общий вид «Все локации» — отмечен он, а не активная локация. */
  allActive?: boolean;
  /** Головная у этого человека показывает всю фирму — подписываем это под её названием. */
  headIsCompany?: boolean;
}) {
  const { t, tError } = useI18n();
  const [pending, start] = useTransition();
  const [target, setTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Фокус в панель при открытии, Esc закрывает (пока смена не пошла).
  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pending, onClose]);

  const backdrop = useBackdropDismiss(pending ? undefined : onClose);
  if (!open) return null;

  function go(id: string, action: (id: string, stayOn: string) => Promise<unknown>) {
    setError(null);
    setTarget(id);
    start(async () => {
      try {
        await action(id, pathname);
      } catch (e) {
        const code = errorCode(e);
        // redirect() из действия — это не ошибка, а переход в новое место.
        if (code?.startsWith("NEXT_REDIRECT")) return;
        setTarget(null);
        setError(tError(code));
      }
    });
  }

  const title = show.companies && show.depots ? t("placeSwitch") : show.companies ? t("companySwitch") : t("depotSwitch");
  const companyActiveId = companyId ?? activeId;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex h-[100dvh] items-end justify-center bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      {...backdrop}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] outline-none"
        aria-busy={pending}
      >
        <p className="mb-3 text-sm font-semibold">{title}</p>

        {show.companies && (
          <section aria-labelledby="place-companies" className="mb-4">
            <h2 id="place-companies" className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t("placeCompanies")}
            </h2>
            <div className="space-y-2">
              {companies.map((c) => (
                <PlaceRow
                  key={c.id}
                  label={c.name}
                  icon="globe"
                  current={c.id === companyActiveId}
                  busy={pending && target === c.id}
                  disabled={pending}
                  currentLabel={t("companyCurrent")}
                  unread={c.id !== companyActiveId && (unreadCompanies[c.id] ?? 0) > 0}
                  onPick={() => go(c.id, switchCompany)}
                />
              ))}
            </div>
          </section>
        )}

        {show.depots && (
          <section aria-labelledby="place-depots">
            <h2 id="place-depots" className="mb-1.5 truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t("depots")}
              {companyName ? ` · ${companyName}` : ""}
            </h2>
            <div className="space-y-2">
              {show.all && (
                <PlaceRow
                  label={t("allLocTitle")}
                  icon="grid"
                  current={allActive}
                  busy={pending && target === ALL}
                  disabled={pending}
                  currentLabel={t("companyCurrent")}
                  // С query страницы (/qa 08.10, U4): сервер оставит из него только
                  // фильтры списков (allScopeLanding), и чипы локации и стадии не пропадут.
                  onPick={() => go(ALL, (_id, stayOn) => switchToAllLocations(stayOn + window.location.search))}
                />
              )}
              {depots.map((d) => (
                <PlaceRow
                  key={d.id}
                  label={depotLabel(d, t("depotHead"))}
                  hint={d.isHead && headIsCompany ? t("depotHeadWholeCompany") : undefined}
                  icon="grid"
                  current={!allActive && d.id === activeId}
                  busy={pending && target === d.id}
                  disabled={pending}
                  currentLabel={t("companyCurrent")}
                  onPick={() => go(d.id, switchDepot)}
                />
              ))}
            </div>
          </section>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="mt-3 min-h-11 w-full rounded-full border border-border text-sm text-muted-foreground disabled:opacity-60"
        >
          {t("cancel")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

function PlaceRow({
  label,
  hint,
  icon,
  current,
  busy,
  disabled,
  currentLabel,
  unread = false,
  onPick,
}: {
  unread?: boolean;
  label: string;
  /** Мелкая строка под названием («вся фирма» у головной). */
  hint?: string;
  icon: "globe" | "grid";
  current: boolean;
  busy: boolean;
  disabled: boolean;
  currentLabel: string;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled || current}
      aria-current={current ? "true" : undefined}
      aria-busy={busy || undefined}
      onClick={onPick}
      className={`relative flex min-h-12 w-full items-center gap-2 overflow-hidden rounded-xl border px-3 text-left text-sm ${
        current
          ? "border-accent bg-accent/10 font-medium"
          : busy
            ? "border-accent"
            : "border-border hover:bg-muted disabled:opacity-60"
      }`}
    >
      {busy && <span aria-hidden="true" className="pointer-events-none absolute inset-0 animate-pulse bg-accent/15" />}
      {busy ? (
        <span
          aria-hidden="true"
          className="size-4 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent"
        />
      ) : (
        <AppIcon name={current ? "ok" : icon} className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint && <span className="block truncate text-xs font-normal text-muted-foreground">{hint}</span>}
      </span>
      {unread && <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-red-600" />}
      {current && <span className="shrink-0 text-xs text-muted-foreground">{currentLabel}</span>}
    </button>
  );
}
