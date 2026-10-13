"use client";

// Ссылка на скан или фото подписи в карточке ведомости. Не `<a target="_blank">`:
// KEPwise стоит у людей приложением (manifest `display: standalone`), и переход
// по подписанной ссылке хранилища уводит из окна приложения — на iPhone в
// просмотрщик без «назад», а в приложении Chrome на Mac окно при этом
// закрывалось (заявка владельца 13.10). Фото открываем внутри приложения на
// весь экран, PDF отдаём общим путём скачивания (`downloadFile`).
import { useState, type ReactNode } from "react";
import { DownloadLink } from "@/components/download/download-link";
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
      <DownloadLink href={url} name={name} className="underline">
        {children}
      </DownloadLink>
    );
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="underline">
        {children}
      </button>
      {open && <PhotoViewer urls={[url]} startIndex={0} onClose={() => setOpen(false)} />}
    </>
  );
}
