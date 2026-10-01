"use client";

// Прокрутка к полю по #якорю после перехода. Next при клиентском переходе на
// адрес с новым query и хешем прокручивает раньше, чем отрисована форма, —
// ссылка «Steuer-ID fehlt» из блока Personalfragebogen открывала форму с
// самого верха. Здесь — после монтирования: поле в центр экрана и фокус.

import { useEffect } from "react";

export function ScrollToHash() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      el.focus({ preventScroll: true });
    }
  }, []);
  return null;
}
