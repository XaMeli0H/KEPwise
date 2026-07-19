"use client";

import { useState } from "react";
import Image from "next/image";

// Отчёт о повреждениях: свёрнут — превью в рамке телефона, по кнопке
// разворачивается в полный документ без рамки (видны все подписи и фото).
export function ReportPreview({
  src,
  alt,
  expandLabel,
  collapseLabel,
}: {
  src: string;
  alt: string;
  expandLabel: string;
  collapseLabel: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="w-full">
      {open ? (
        <div className="overflow-hidden rounded-2xl bg-white shadow-2xl shadow-black/40">
          {/* Высота отчёта зависит от локали — h-auto сохраняет пропорции файла. */}
          <Image
            src={src}
            alt={alt}
            width={780}
            height={2812}
            sizes="(min-width: 1024px) 440px, 100vw"
            className="h-auto w-full"
          />
        </div>
      ) : (
        <div className="mx-auto w-[270px] rounded-[2.75rem] border-[10px] border-[#0a1122] bg-white shadow-[0_30px_60px_-15px_rgba(2,6,23,0.6),0_0_60px_-10px_rgba(37,99,235,0.35)] sm:w-[290px]">
          <div className="relative h-[540px] overflow-hidden rounded-[2.1rem]">
            <Image
              src={src}
              alt={alt}
              width={780}
              height={2812}
              sizes="290px"
              className="h-auto w-full"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-white to-transparent"
            />
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mx-auto mt-4 block w-full max-w-xs rounded-full border border-white/20 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/15"
      >
        {open ? `${collapseLabel} ▴` : `${expandLabel} ▾`}
      </button>
    </div>
  );
}
