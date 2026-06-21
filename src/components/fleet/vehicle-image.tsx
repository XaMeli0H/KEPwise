// src/components/fleet/vehicle-image.tsx
//
// СЛОТ ПОД ФОТО АВТОМОБИЛЯ (зафиксировано на будущее).
//
// Сейчас проект на стадии гипотезы и мы НЕ платим за библиотеку рендеров машин,
// поэтому компонент по умолчанию ничего не рисует (возвращает null) — карточка
// остаётся чистой, текстовой, без иконок-силуэтов.
//
// Когда купим лицензию на изображения (варианты, которые мы оценивали:
// CarImages API — бесплатно 5k/мес, либо imagin.studio enterprise), достаточно:
//   1. положить ключ в переменную окружения  NEXT_PUBLIC_VEHICLE_IMAGE_KEY
//   2. (при необходимости) поправить buildImageUrl() под формат провайдера
// и реальные прозрачные PNG-рендеры автоматически встанут в это же место во всех
// карточках — выкатывается клиентам обычным обновлением, без переделки вёрстки.
//
// Формат URL ниже соответствует imagin.studio и проверен на наших фургонах
// (Sprinter, Transporter, Transit, Ducato, Master) — это образец, не активный код:
// без ключа ветка с <img> не выполняется.

const IMAGE_KEY = process.env.NEXT_PUBLIC_VEHICLE_IMAGE_KEY;

function buildImageUrl(make: string, model: string, year: number | null): string {
  const params = new URLSearchParams({
    customer: IMAGE_KEY ?? "",
    make: make.toLowerCase(),
    modelFamily: model.toLowerCase(),
    angle: "23",
    zoomType: "fullscreen",
  });
  if (year) params.set("modelYear", String(year));
  return `https://cdn.imagin.studio/getimage?${params.toString()}`;
}

export function hasVehicleImages(): boolean {
  return Boolean(IMAGE_KEY);
}

export function VehicleImage({
  make,
  model,
  year,
  className = "",
}: {
  make: string;
  model: string;
  year: number | null;
  className?: string;
}) {
  // Нет ключа → нет картинки. Карточка остаётся текстовой (см. шапку файла).
  if (!IMAGE_KEY || !make) return null;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={buildImageUrl(make, model, year)}
      alt={`${make} ${model}`}
      loading="lazy"
      className={`max-h-full max-w-full object-contain drop-shadow-lg ${className}`}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.display = "none";
      }}
    />
  );
}
