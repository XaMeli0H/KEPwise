"use client";

// Фото человека. Видно сразу — так его отдаёт сервер, и фото из кэша встаёт вместе с первым
// кадром страницы. Плавно появляется только то, что в самом деле ещё грузится. До 11.11 фото
// было скрыто, пока страница не оживёт и не придёт onLoad: даже закэшированные лица вплывали
// по одному через секунду после открытия (замер: скелетон уходит на 0,2 с, лица — на 0,8–1,1 с).
// При ошибке загрузки (фото удалили, адрес протух, сеть) уступает место запасному виду —
// инициалам, а не значку битой картинки. Место под фото задаёт className (size-9/12/16/24),
// так что раскладка при загрузке не прыгает.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function PhotoImg({
  src,
  alt,
  className,
  brokenView = null,
  loading = "lazy",
}: {
  src: string;
  alt: string;
  className: string;
  /** Что показать, если фото не загрузилось (не `fallback`: это слово — у <Suspense>, сторож loading-marker). */
  brokenView?: ReactNode;
  loading?: "lazy" | "eager";
}) {
  const ref = useRef<HTMLImageElement>(null);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  // До первой отрисовки на клиенте: ещё грузится — прячем и покажем плавно по onLoad; уже
  // готова (кэш) — не трогаем. Ошибка могла случиться до того, как страница ожила, — onError
  // тогда уже не придёт, узнаём по нулевой ширине.
  useLayoutEffect(() => {
    const img = ref.current;
    if (!img) return;
    if (!img.complete) setWaiting(true);
    else if (img.naturalWidth === 0) setFailed(true);
    else setWaiting(false);
  }, [src]);
  if (failed) return <>{brokenView}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt={alt}
      loading={loading}
      decoding="async"
      onLoad={() => setWaiting(false)}
      onError={() => setFailed(true)}
      className={`${className} transition-opacity duration-200 ${waiting ? "opacity-0" : "opacity-100"}`}
    />
  );
}
