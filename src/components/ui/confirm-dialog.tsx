"use client";

// Стилизованное подтверждение вместо системного window.confirm() (выбивался из
// дизайна PWA). API повторяет нативный: `await confirm(message)` → Promise<boolean>.
// Использование:
//   const { confirm, dialog } = useConfirm();
//   onClick={async () => { if (!(await confirm(t("..."))) ) return; ...doAction }}
//   return (<> ...кнопка... {dialog} </>);

import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";

type Pending = { message: string; confirmLabel?: string; resolve: (v: boolean) => void };

export function useConfirm() {
  const { t } = useI18n();
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback(
    // `confirmLabel` — своя подпись кнопки («Удалить» вместо «Подтвердить»).
    (message: string, confirmLabel?: string) =>
      new Promise<boolean>((resolve) => setPending({ message, confirmLabel, resolve })),
    [],
  );

  const settle = (value: boolean) => {
    setPending((p) => {
      p?.resolve(value);
      return null;
    });
  };

  // Портал в body обязателен, а не украшение. В «стеклянной» теме каждая
  // карточка списка получает content-visibility: auto (перф: браузер не блюрит
  // карточки за экраном), а это делает карточку точкой отсчёта для
  // position: fixed. Диалог живёт внутри строки списка, поэтому «на весь экран»
  // растягивался по строке: затемнение накрывало кусок списка, а окно с
  // кнопками уезжало за её край — на телефоне (16.09, удаление отпуска).
  // Тот же случай уже лечили порталом в signature-pad.tsx.
  // document трогаем только когда pending !== null, а это бывает лишь после
  // клика на клиенте — серверному рендеру портал не достаётся.
  const dialog = pending ? (
    createPortal(
    // Окно ПО ЦЕНТРУ на всех размерах и высота в `dvh`, а не «прижать к низу».
    //
    // 22.09, прод: «удалить аккаунт» на телефоне выглядело зависшим экраном. На iOS
    // `position: fixed` считается от ЛАЙАУТ-вьюпорта, он выше видимого на высоту
    // панели браузера, поэтому прижатое к низу окно уезжало под неё: затемнение
    // накрывало страницу (касания по ней больше не работали), а «Подтвердить» и
    // «Отмена» оставались за кадром. Касание по самому окну гасится
    // `stopPropagation`, так что и закрыть его тычком было нельзя — тупик.
    //
    // `h-[100dvh]` — динамическая высота: она равна видимой части, а не лайаут-
    // вьюпорту. Центр остаётся на экране при любой панели. `inset-0` оставлен
    // подложкой на случай браузера без `dvh`.
    <div
      className="fixed inset-0 z-[80] flex h-[100dvh] items-center justify-center bg-black/40 p-4"
      onClick={() => settle(false)}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="max-h-[80dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-lg lg:p-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* На телефоне — как алерт iOS (спек Liquid Glass, этап 3): текст по центру,
            две равные капсулы, подтверждение насыщенным красным (светлый --danger тёмной
            темы под белым текстом не проходит по контрасту). С lg — прежнее окно
            (решение владельца 11.10: ПК не меняем). */}
        <p className="text-center text-sm text-foreground lg:text-left">{pending.message}</p>
        <div className="mt-4 flex gap-2 lg:justify-end">
          <button
            type="button"
            onClick={() => settle(false)}
            className="min-h-11 flex-1 rounded-full bg-foreground/[0.08] px-3 text-sm font-medium text-foreground hover:bg-foreground/[0.12] lg:min-h-9 lg:flex-none lg:rounded-lg lg:border lg:border-border lg:bg-transparent lg:font-normal lg:text-muted-foreground lg:hover:bg-muted"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => settle(true)}
            className="min-h-11 flex-1 rounded-full bg-red-600 px-3 text-sm font-semibold text-white hover:bg-red-700 lg:min-h-9 lg:flex-none lg:rounded-lg lg:bg-danger lg:font-medium lg:hover:bg-danger lg:hover:opacity-90"
          >
            {pending.confirmLabel ?? t("confirm")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
    )
  ) : null;

  return { confirm, dialog };
}
