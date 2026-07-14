"use client";

// Замена useTransition для форм, создающих записи (топливо, ремонты, жалобы,
// авто, аккаунты…). Синхронный ref-замок не пускает повторный вызов, пока
// предыдущий не завершился — блокирует «залп» кликов в один тик, который
// проскакивает мимо disabled={pending} (тот применяется только на ре-рендере).
// Возвращает тот же кортеж [pending, run], что и useTransition, — в местах
// вызова достаточно заменить объявление хука.

import { useRef, useTransition } from "react";

export function useGuardedSubmit() {
  const [pending, start] = useTransition();
  const locked = useRef(false);

  const run = (fn: () => void | Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    start(async () => {
      try {
        await fn();
      } finally {
        locked.current = false;
      }
    });
  };

  return [pending, run] as const;
}
