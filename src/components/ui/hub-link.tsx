import Link from "next/link";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";

// Живой пункт страницы-хаба: ведёт в уже существующий раздел приложения.
export function HubLink({
  href,
  icon,
  title,
  desc,
  descClassName,
  titleClassName,
  chevronClassName,
}: {
  href: string;
  icon: AppIconName;
  title: string;
  desc?: string;
  /** Доп. классы описания: в узкой строке разделов («Мастерская» на ПК) оно в одну строку. */
  descClassName?: string;
  /** Доп. классы названия: в той же узкой строке оно переносится, а не режется до «Оборудо…». */
  titleClassName?: string;
  /** Доп. классы стрелки: в узкой строке её нет — ширина нужна названию. */
  chevronClassName?: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-2xl bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99]"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
        <AppIcon name={icon} className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-medium text-foreground ${titleClassName ?? ""}`}>{title}</span>
        {desc && <span className={`mt-0.5 block text-xs text-muted-foreground ${descClassName ?? ""}`}>{desc}</span>}
      </span>
      <AppIcon name="chevron" className={`size-4 -rotate-90 text-muted-foreground ${chevronClassName ?? ""}`} />
    </Link>
  );
}
