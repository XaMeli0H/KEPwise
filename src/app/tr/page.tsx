// Языковая версия лендинга по адресу /tr (спек 2026-11-24-site-locale-urls).
// Язык задаёт адрес: перенаправлений здесь нет, кука и браузер его не меняют.
// Шесть одинаковых файлов вместо одного `[locale]`: динамический сегмент в корне
// ловил бы любой неизвестный адрес и ломал правило линтера о внутренних ссылках.
// Полноту набора сверяет `src/lib/landing/paths.test.ts`.
import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/landing-page";
import { landingMetadata } from "@/lib/landing/metadata";

export const metadata: Metadata = landingMetadata("tr");

export default function Page() {
  return <LandingPage locale="tr" />;
}
