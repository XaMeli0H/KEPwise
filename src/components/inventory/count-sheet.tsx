"use client";

// Нижняя шторка экранов пересчёта: «Нет в списке — добавить», подпись,
// «Unterschrift nicht möglich», причины. Как CardSheet, но закрывается
// состоянием экрана, а не адресом: экран счёта держит неотправленную очередь,
// и уход по адресу её бы не трогал, но перерисовка списка на телефоне в
// подвале — лишний запрос.
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const subscribeNoop = () => () => {};

export function CountSheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  // Портал в document.body на сервере не отрисовать — ждём клиента.
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const backdrop = useBackdropDismiss(onClose);
  if (!mounted) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60 lg:items-center"
      {...backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)] lg:rounded-3xl"
        style={{ background: "var(--card)" }}
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-border lg:hidden" />
        <p className="mb-3 text-base font-semibold">{title}</p>
        {children}
      </div>
    </div>,
    document.body,
  );
}
