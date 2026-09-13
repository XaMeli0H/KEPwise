"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** «Сейчас онлайн» обновляется сам раз в 30 секунд, пока вкладка видима. */
export function OnlineRefresh({ everyMs = 30_000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(id);
  }, [router, everyMs]);
  return null;
}
