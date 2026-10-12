"use client";

// Рамка окна «Что нового»: прячет окно в момент отправки формы, не дожидаясь сервера.
// Действие «Понятно» пишет профиль и перерисовывает всю оболочку — на облаке это больше
// секунды, и всё это время окно стояло без признака, что нажатие принято: его жали два-три
// раза (12.10). Окно не размонтируется, а скрывается: действие формы ещё выполняется.
// Запись не прошла (нет сети) — окно вернётся при следующей загрузке, заметка не потеряна.
import { useState, type ReactNode } from "react";
import { ModalInert } from "./modal-inert";

export function WhatsNewFrame({ children }: { children: ReactNode }) {
  const [closed, setClosed] = useState(false);
  return (
    <div
      className={
        closed
          ? "whats-new-dialog hidden"
          : "whats-new-dialog fixed inset-0 z-[80] flex h-[100dvh] items-center justify-center bg-black/45 p-4"
      }
      hidden={closed}
      role="dialog"
      aria-modal="true"
      aria-labelledby="whats-new-title"
      onSubmit={() => setClosed(true)}
    >
      {!closed && <ModalInert />}
      {children}
    </div>
  );
}
