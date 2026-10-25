"use client";

// Фото человека: появляется плавно, а не «выскакивает» (25.10), и при ошибке
// загрузки (фото удалили, адрес протух, сеть) уступает место запасному виду —
// инициалам, а не значку битой картинки. Место под фото задаёт className
// (size-9/12/16/24), так что раскладка при загрузке не прыгает.
import { useEffect, useRef, useState, type ReactNode } from "react";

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
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  // Из кэша картинка готова до того, как подписка onLoad встанет: `complete` — без анимации.
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth > 0) setLoaded(true);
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
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      className={`${className} transition-opacity duration-200 ${loaded ? "opacity-100" : "opacity-0"}`}
    />
  );
}
