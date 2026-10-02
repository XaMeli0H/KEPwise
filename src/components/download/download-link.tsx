"use client";

// Ссылка на файл (/api/…). Не <Link>: предзагрузка и RSC-запрос запускали маршрут
// дважды (журнал выгрузок, см. section-menu.tsx). Не голая <a>: на iPhone с
// экрана «Домой» переход по вложению запирает человека в просмотрщике без
// «назад» (02.10). Клик — downloadFile; href — для «открыть в новой вкладке».
import type { ReactNode } from "react";
import { downloadFile } from "@/lib/download/client";

export function DownloadLink({
  href,
  name,
  className,
  children,
}: {
  href: string;
  /** Имя файла, если сервер его не скажет (вложение чата, архив импорта). */
  name?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={className}
      onClick={(e) => {
        // Ctrl/⌘-клик — человек сам просит вкладку.
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        void downloadFile(href, { name });
      }}
    >
      {children}
    </a>
  );
}
