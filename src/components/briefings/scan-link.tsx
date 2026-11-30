"use client";

// Ссылка на скан или фото подписи в карточке ведомости. Не `<a target="_blank">`:
// KEPwise стоит у людей приложением (manifest `display: standalone`), и переход
// по подписанной ссылке хранилища уводит из окна приложения — на iPhone в
// просмотрщик без «назад», а в приложении Chrome на Mac окно при этом
// закрывалось (заявка владельца 13.10). Фото открываем внутри приложения на
// весь экран, PDF отдаём общим путём скачивания (`downloadFile`).
// На телефоне и в приложении оба — в просмотр внутри страницы (`openFile`); решает
// клик, а не рендер: на сервере устройства не знаем, иначе гидратация разойдётся.
import { useState, type ReactNode } from "react";
import { downloadFile, openFile } from "@/lib/download/client";
import { wantsInPageViewer } from "@/lib/viewer/where";
import { PhotoViewer } from "@/components/ui/photo-viewer";

export function ScanLink({
  url,
  pdf,
  name,
  children,
}: {
  url: string;
  /** PDF со сканера — скачивается; иначе фото — открывается на месте. */
  pdf: boolean;
  /** Имя файла при скачивании. */
  name?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (pdf) {
    return (
      <a
        href={url}
        className="underline"
        onClick={(e) => {
          // Ctrl/⌘-клик — человек сам просит вкладку (как в DownloadLink).
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          void (wantsInPageViewer() ? openFile(url, { name }) : downloadFile(url, { name }));
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (wantsInPageViewer()) void openFile(url, { name });
          else setOpen(true);
        }}
        className="underline"
      >
        {children}
      </button>
      {open && <PhotoViewer urls={[url]} startIndex={0} onClose={() => setOpen(false)} />}
    </>
  );
}
