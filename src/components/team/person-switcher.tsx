"use client";

import { useRouter } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { InitialsAvatar } from "@/components/ui/initials-avatar";

/**
 * «Чьи права» во вкладке «Права» (вариант 1): карточка человека с аватаром, по
 * нажатию — список команды. Внутри обычный <select> на всю карточку: на
 * телефоне открывается родной список, клавиатура и читалка работают как есть.
 */
export function PersonSwitcher({
  label,
  people,
  current,
}: {
  label: string;
  people: { userId: string; name: string }[];
  current: string;
}) {
  const router = useRouter();
  const me = people.find((p) => p.userId === current);
  return (
    <div className="relative flex min-h-14 items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2 shadow-sm">
      {me && <InitialsAvatar name={me.name} seed={me.userId} size={36} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{me?.name ?? "—"}</span>
        <span className="block text-xs text-muted-foreground">{label}</span>
      </span>
      <AppIcon name="chevron" className="size-4 shrink-0 text-muted-foreground" />
      <select
        aria-label={label}
        value={current}
        // Заменяем адрес, а не копим историю (01.10): «назад» — на прежний экран.
        onChange={(e) => router.replace(`/settings/team/rights?user=${e.target.value}`, { scroll: false })}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {people.map((p) => (
          <option key={p.userId} value={p.userId}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
