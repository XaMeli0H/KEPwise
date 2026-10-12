// Общие кирпичики экранов статистики кабинета: шапка, плитка-цифра, аватар с
// инициалами, переключатель дня. Серверные — без своих запросов, всё приходит
// пропсами; единственная живая часть — кнопка «Обновить сейчас».
import Link from "next/link";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { OnlineRefresh } from "@/components/platform/online-refresh";
import { DateField } from "@/components/ui/date-field";

export function StatsHeader({
  icon,
  title,
  subtitle,
}: {
  icon: AppIconName;
  title: string;
  subtitle?: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
          <AppIcon name={icon} className="size-5" />
        </span>
        <h1 className="min-w-0 flex-1 truncate text-xl font-semibold leading-tight">{title}</h1>
        {/* Сами раз в десять минут + «Обновить сейчас» (решение владельца 13.09). */}
        <OnlineRefresh />
      </div>
      {subtitle && <p className="mt-1.5 text-xs text-muted-foreground">{subtitle}</p>}
    </div>
  );
}

export function StatTile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: "success";
}) {
  return (
    <div className="flex min-h-22 flex-col justify-between rounded-2xl bg-card p-3 shadow-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={`mt-1 text-2xl font-semibold leading-none tabular-nums ${tone === "success" ? "text-success" : ""}`}>
        {value}
      </span>
      {sub && <span className="mt-1 truncate text-xs tabular-nums text-muted-foreground">{sub}</span>}
    </div>
  );
}

/** «Petru Coordinator» → «PC», «iulia@firma.de» → «I». */
export function initials(name: string): string {
  const words = name.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
  return (words.slice(0, 2).map((w) => w[0]).join("") || "?").toUpperCase();
}

export function Avatar({ name, online = false }: { name: string; online?: boolean }) {
  return (
    <span className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-semibold text-accent">
      {initials(name)}
      {online && <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full bg-success ring-2 ring-card" aria-hidden />}
    </span>
  );
}

/** Сегментированный переключатель на ссылках: 7/30 дней, 24 ч/7 дней. */
export function Segmented({ items }: { items: { href: string; label: string; active: boolean }[] }) {
  return (
    <div className="inline-flex rounded-full bg-muted p-0.5">
      {items.map((it) => (
        <Link
          key={it.href}
          href={it.href}
          replace
          scroll={false}
          prefetch={false}
          aria-current={it.active ? "true" : undefined}
          className={`flex min-h-9 items-center rounded-full px-3 text-xs font-medium ${
            it.active ? "bg-accent text-accent-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {it.label}
        </Link>
      ))}
    </div>
  );
}

/**
 * «‹ дата ›»: соседние дни ссылками, в середине — обычное поле даты с именем
 * `day`. Живёт внутри AutoSubmitForm: смена даты сразу уводит на новый адрес.
 * Стрелка за границей окна не ссылка — там данных уже (или ещё) нет.
 */
export function DayStepper({
  day,
  prev,
  next,
  min,
  max,
  hrefFor,
  prevLabel,
  nextLabel,
  dayLabel,
}: {
  day: string;
  /** Соседние дни — считаются снаружи (shiftDayIso), здесь только сравнение с границами. */
  prev: string;
  next: string;
  min?: string;
  max?: string;
  hrefFor: (day: string) => string;
  prevLabel: string;
  nextLabel: string;
  dayLabel: string;
}) {
  const arrow = "flex size-9 shrink-0 items-center justify-center rounded-full";
  const step = (target: string, ok: boolean, label: string, rotate: string) =>
    ok ? (
      <Link href={hrefFor(target)} replace scroll={false} prefetch={false} aria-label={label} title={label} className={`${arrow} text-foreground hover:bg-card`}>
        <AppIcon name="chevron" className={`size-4 ${rotate}`} />
      </Link>
    ) : (
      <span className={`${arrow} text-muted-foreground/40`} aria-hidden>
        <AppIcon name="chevron" className={`size-4 ${rotate}`} />
      </span>
    );
  return (
    <div className="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5">
      {step(prev, !min || prev >= min, prevLabel, "rotate-90")}
      <DateField
        name="day"
        aria-label={dayLabel}
        defaultValue={day}
        key={day}
        min={min}
        max={max}
        className="min-h-9 min-w-0 rounded-full bg-transparent px-1 text-center text-sm font-medium tabular-nums text-foreground"
      />
      {step(next, !max || next <= max, nextLabel, "-rotate-90")}
    </div>
  );
}
