"use client";

// Защита от iOS ghost click: если fixed-слой (баннер, модалка) убрать из DOM
// мгновенно по тапу, Safari может отправить «второй» клик по элементу, который
// оказался под пальцем. Поэтому закрытие двухфазное: closing — слой ещё
// смонтирован (прозрачный, но перехватывает клики), затем closed — размонтирован.

import { useCallback, useEffect, useState } from "react";

export type DelayedClosePhase = "open" | "closing" | "closed";

export function useDelayedClose(initial: "open" | "closed", delayMs = 400) {
  const [phase, setPhase] = useState<DelayedClosePhase>(initial);

  useEffect(() => {
    if (phase !== "closing") return;
    const id = window.setTimeout(() => setPhase("closed"), delayMs);
    return () => window.clearTimeout(id);
  }, [phase, delayMs]);

  const open = useCallback(() => setPhase("open"), []);
  const close = useCallback(
    () => setPhase((p) => (p === "open" ? "closing" : p)),
    [],
  );

  return { phase, open, close };
}
