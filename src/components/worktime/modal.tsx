"use client";

// Окно поверх экрана «Рабочего времени»: шаблон, перенос дней, редактор дня из
// таблицы, причина правки. Портал в body и высота в dvh — по тем же причинам, что у
// useConfirm (src/components/ui/confirm-dialog.tsx): position: fixed внутри карточки
// со «стеклом» и панель браузера на iOS иначе уводят кнопки за край экрана.
import { useEffect, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Открытые окна по порядку: Esc закрывает только верхнее (окно причины поверх
// редактора дня не должно закрыть оба).
const openModals: string[] = [];

export function WtModal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Шире обычного — редактор дня на ПК. */
  wide?: boolean;
}) {
  const titleId = useId();
  useEffect(() => {
    openModals.push(titleId);
    return () => {
      const at = openModals.lastIndexOf(titleId);
      if (at >= 0) openModals.splice(at, 1);
    };
  }, [titleId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openModals[openModals.length - 1] === titleId) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, titleId]);

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex h-[100dvh] items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className={`max-h-[85dvh] w-full ${wide ? "max-w-2xl" : "max-w-sm"} overflow-y-auto rounded-2xl border border-border bg-card p-4 shadow-lg`}
      >
        <h2 id={titleId} className="mb-3 text-base font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export const modalButton = "min-h-11 rounded-lg border border-border px-3 text-sm text-muted-foreground hover:bg-muted";
export const modalPrimary =
  "min-h-11 rounded-lg bg-accent px-3 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50";
