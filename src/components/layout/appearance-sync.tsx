"use client";

// Кука оформления догоняет профиль (244, Р1–Р2). Что делать, решил сервер
// (`syncStep` в оболочке) по куке запроса и профилю; здесь — только вызов:
// • adopt — разовый перенос старых кук этого устройства (вид не меняется);
// • sync  — выбор сделан на другом устройстве, кука истекла или человек новый:
//   кука по профилю и перерисовка (скрипт в <head> применит новый вид сам).
// Ни одного ожидания в оболочке: всё после отрисовки.
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { adoptLegacyAppearance, syncAppearanceCookie } from "@/lib/actions/appearance";
import type { SyncStep } from "@/lib/appearance/look";

export function AppearanceSync({ step }: { step: SyncStep }) {
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (!step || done.current) return;
    done.current = true;
    const run = step === "adopt" ? adoptLegacyAppearance() : syncAppearanceCookie();
    run.then(() => {
      if (step === "sync") router.refresh();
    }).catch(() => {
      /* следующая страница попробует снова — вид при этом прежний */
    });
  }, [step, router]);

  return null;
}
