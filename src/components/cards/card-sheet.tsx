"use client";

// Нижняя панель карточки топливной карты для пунктов меню «⋯» (?edit=1, ?pin=1,
// ?status=1) — по образцу VehicleStatusSheet: портал в body, закрытие —
// возврат на карточку без параметра.
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { useLeave } from "@/components/layout/use-leave";
import { createPortal } from "react-dom";
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";

const subscribeNoop = () => () => {};

export function CardSheet({
  title,
  basePath,
  children,
}: {
  title: string;
  /** Карточка без параметра панели — куда вернуться при закрытии. */
  basePath: string;
  children: ReactNode;
}) {
  const leave = useLeave();
  // Панель открыта переходом из меню «⋯» — закрывает её шаг назад, а не replace: тот клал
  // карточку в историю второй раз, и первое «Назад» с неё стояло на месте (17.10).
  const close = () => leave.back(basePath);
  const backdrop = useBackdropDismiss(close);
  // Портал в document.body на сервере не отрисовать (React #419) — ждём клиента.
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  if (!mounted) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60"
      {...backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)]"
        style={{ background: "var(--card)" }}
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-border" />
        <p className="mb-3 text-base font-semibold">{title}</p>
        {children}
      </div>
    </div>,
    document.body,
  );
}
