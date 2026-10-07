// Ссылка строки дашборда. «Все локации» (07.10): вход в депо (`/locations/open`) —
// только обычной `<a>`: это GET с побочным эффектом (меняет локацию), полный переход
// перерисует шапку, а предзагрузка `<Link>` молча переключила бы депо. Остальные
// адреса — `<Link prefetch={false}>`, как прежде. Без хуков: рисуется и на сервере
// (DeadlineStrip), и в клиентских карточках.
import Link from "next/link";
import type { ReactNode } from "react";

export function DashLink({ href, className, title, children }: { href: string; className?: string; title?: string; children: ReactNode }) {
  if (href.startsWith("/locations/open")) {
    return (
      <a href={href} className={className} title={title}>
        {children}
      </a>
    );
  }
  return (
    <Link prefetch={false} href={href} className={className} title={title}>
      {children}
    </Link>
  );
}
