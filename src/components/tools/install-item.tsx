"use client";

// Обёртка «Установить приложение» для страницы «Инструменты»: раньше пункт жил
// в шите «Ещё» и закрывал его перед нативным диалогом; на странице закрывать
// нечего — передаём no-op.
import { InstallMenuItem } from "@/components/pwa/InstallMenuItem";

const noop = () => {};

export function ToolsInstallItem() {
  return <InstallMenuItem closeSheet={noop} />;
}
