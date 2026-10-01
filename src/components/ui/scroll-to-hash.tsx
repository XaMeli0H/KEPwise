"use client";

// Прокрутка к полю по #якорю после перехода. Next при клиентском переходе на
// адрес с новым query и хешем прокручивает раньше, чем отрисована форма, —
// ссылка «Steuer-ID fehlt» из блока Personalfragebogen открывала форму с
// самого верха. Здесь — после монтирования: поле в центр экрана и фокус.

import { useEffect } from "react";

/**
 * id из хеша адреса. Битая %-последовательность (`#%E0`, ручная правка адреса)
 * бросает URIError внутри useEffect и роняет страницу в границу ошибок —
 * поэтому при сбое берём хеш как есть: такого id всё равно не найдётся.
 */
export function hashTargetId(hash: string): string {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function ScrollToHash() {
  useEffect(() => {
    const id = hashTargetId(window.location.hash);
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
