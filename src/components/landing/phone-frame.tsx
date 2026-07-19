import Image from "next/image";

// CSS-рамка смартфона для скриншотов приложения (лендинг): скругления и
// тень с лёгким синим свечением, без «чёлки». Скриншоты — 780×1688 (390×844 @2x).
export function PhoneFrame({
  src,
  alt,
  priority = false,
  sizes,
  className = "",
}: {
  src: string;
  alt: string;
  priority?: boolean;
  sizes: string;
  className?: string;
}) {
  return (
    <div
      className={`rounded-[2.75rem] border-[10px] border-[#0a1122] bg-[#0a1122] shadow-[0_30px_60px_-15px_rgba(2,6,23,0.6),0_0_60px_-10px_rgba(37,99,235,0.35)] ${className}`}
    >
      <Image
        src={src}
        alt={alt}
        width={780}
        height={1688}
        priority={priority}
        sizes={sizes}
        className="w-full rounded-[2.1rem]"
      />
    </div>
  );
}
