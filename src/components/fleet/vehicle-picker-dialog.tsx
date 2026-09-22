"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";

export type PickerVehicle = {
  id: string;
  title: string;
  subtitle: string;
  haystack: string;
};

/**
 * «Добавить повреждения» со списка автопарка: модалка со всеми машинами и
 * живым поиском (тот же haystack-паттерн, что FleetSearchList); выбор машины
 * ведёт сразу в мастер осмотра (/fleet/[id]/damage?add=1). Строки приходят
 * с сервера пропсами — i18n в клиент не утекает.
 */
export function VehiclePickerDialog({
  vehicles,
  buttonLabel,
  buttonClassName,
  title,
  placeholder,
  empty,
  noResults,
}: {
  vehicles: PickerVehicle[];
  buttonLabel: string;
  buttonClassName?: string;
  title: string;
  placeholder: string;
  /** Машин в парке нет вовсе. */
  empty: string;
  /** Есть машины, но поиск ничего не нашёл. */
  noResults: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const router = useRouter();
  const query = q.trim().toLowerCase();
  const shown = query ? vehicles.filter((v) => v.haystack.includes(query)) : vehicles;

  const close = () => {
    setOpen(false);
    setQ("");
  };

  return (
    <>
      <Button variant="secondary" className={`px-3 ${buttonClassName ?? ""}`} onClick={() => setOpen(true)}>
        <AppIcon name="wrench" className="inline size-4 -translate-y-px" /> {buttonLabel}
      </Button>
      {open &&
        createPortal(
          <div className="fixed inset-0 h-[100dvh] z-[100] flex flex-col bg-black/60" onClick={close}>
            <div
              className="mx-auto mt-auto flex max-h-[85%] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-card shadow-lg sm:my-auto sm:rounded-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold">{title}</h2>
                <button
                  type="button"
                  onClick={close}
                  aria-label="✕"
                  className="rounded-lg px-2 py-1 text-sm text-muted-foreground hover:bg-muted"
                >
                  ✕
                </button>
              </div>
              <div className="px-3 pt-3">
                {/* Без autoFocus: мгновенная клавиатура закрывала пол-листа и
                    триггерила iOS-зум/репейнт-баг fixed-слоя (iPhone 12 Pro). */}
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={placeholder}
                  className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none ring-blue-500 focus:ring-2"
                />
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {shown.length ? (
                  shown.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => router.push(`/fleet/${v.id}/damage?add=1`)}
                      className="w-full rounded-xl border border-border p-3 text-left transition hover:bg-muted"
                    >
                      <p className="text-sm font-semibold">{v.title}</p>
                      <p className="text-xs text-muted-foreground">{v.subtitle}</p>
                    </button>
                  ))
                ) : (
                  <p className="rounded-xl bg-muted p-6 text-center text-sm text-muted-foreground">{query ? noResults : empty}</p>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
