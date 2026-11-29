"use client";

// Фото в шапке карточки сотрудника — по нажатию крупно (спек 2026-11-28 § 6.7). Снимок 400×400
// показывается в собственном размере, не растягивается. Не загрузилось — те же инициалы, но
// без кнопки: открывать нечего.
import { useState } from "react";
import { InitialsAvatar } from "@/components/ui/initials-avatar";
import { PhotoImg } from "@/components/ui/photo-img";
import { PhotoViewer } from "@/components/ui/photo-viewer";
import { useI18n } from "@/lib/i18n/context";

export function EmployeePhotoZoom({ src, name, seed }: { src: string; name: string; seed: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const initials = <InitialsAvatar name={name} seed={seed} size={96} />;
  if (broken) return initials;
  return (
    <>
      <button type="button" aria-label={t("photoOpen")} onClick={() => setOpen(true)} className="shrink-0 rounded-full">
        <PhotoImg
          src={src}
          alt={name}
          loading="eager"
          className="size-24 shrink-0 rounded-full object-cover"
          brokenView={initials}
          onBroken={() => setBroken(true)}
        />
      </button>
      {open && <PhotoViewer urls={[src]} startIndex={0} onClose={() => setOpen(false)} />}
    </>
  );
}
