import Image from "next/image";

// Рамка «окно на компьютере» для широкого кадра лендинга: полоска заголовка с тремя
// точками и скруглённый экран — в пару к PhoneFrame. Кадр — 2880×1800 (1440×900 @2x).
export function DesktopFrame({ src, alt, sizes }: { src: string; alt: string; sizes: string }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-[#0a1122] bg-[#0a1122] shadow-[0_30px_60px_-15px_rgba(2,6,23,0.45),0_0_60px_-10px_rgba(37,99,235,0.25)]">
      <div aria-hidden className="flex h-7 items-center gap-1.5 px-3">
        <span className="size-2.5 rounded-full bg-slate-600" />
        <span className="size-2.5 rounded-full bg-slate-600" />
        <span className="size-2.5 rounded-full bg-slate-600" />
      </div>
      <Image src={src} alt={alt} width={2880} height={1800} sizes={sizes} className="w-full" />
    </div>
  );
}
