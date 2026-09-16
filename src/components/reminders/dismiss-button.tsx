"use client";

// Крестик у информационной строки напоминаний: прячет её у этого человека,
// у остальных она остаётся. Отметка живёт в базе (миграция 152), поэтому
// «скрыл на телефоне» действует и на компьютере.
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { dismissReminder } from "@/lib/actions/reminders";

export function DismissButton({ reminderKey, label }: { reminderKey: string; label: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={pending}
      onClick={() => {
        startTransition(async () => {
          await dismissReminder(reminderKey);
          router.refresh();
        });
      }}
      className="shrink-0 rounded-full p-2 text-muted-foreground hover:bg-muted disabled:opacity-50"
    >
      <span aria-hidden className="block text-base leading-none">
        ✕
      </span>
    </button>
  );
}
