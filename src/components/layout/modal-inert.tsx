"use client";

// Пока серверное окно («Что нового») открыто, страница под ним недоступна ни с
// клавиатуры, ни для экранного диктора: оболочке ставится `inert`. Без этого Tab уходил
// на страницу под окном, а `aria-modal` обещал обратное (ревью стыков 11.10).
import { useEffect } from "react";

export function ModalInert() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".app-root");
    if (!root) return;
    root.setAttribute("inert", "");
    return () => root.removeAttribute("inert");
  }, []);
  return null;
}
