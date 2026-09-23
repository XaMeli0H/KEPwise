import type { HealthStatus } from "@/types/database";

export function calcKmUntilService(
  currentOdometer: number,
  lastServiceOdometer: number,
  serviceIntervalKm: number,
): number {
  return lastServiceOdometer + serviceIntervalKm - currentOdometer;
}

export function calcHealthStatus(
  currentOdometer: number,
  lastServiceOdometer: number,
  serviceIntervalKm: number,
): HealthStatus {
  // Пока первое ТО не внесено (пробег последнего ТО нулевой), сигнала нет:
  // иначе `0 + интервал − пробег` даёт огромный минус и красный статус у машины,
  // про сервис которой ничего не известно. Та же правка сделана в базе (173),
  // и эти два правила обязаны совпадать.
  if ((lastServiceOdometer ?? 0) <= 0) return "green";
  const km = calcKmUntilService(
    currentOdometer,
    lastServiceOdometer,
    serviceIntervalKm,
  );
  if (km <= 500) return "red";
  if (km <= 2000) return "yellow";
  return "green";
}

export const HEALTH_COLORS: Record<HealthStatus, string> = {
  green: "bg-emerald-500",
  yellow: "bg-amber-400",
  red: "bg-red-500",
};

export const HEALTH_LABELS: Record<HealthStatus, { de: string; ru: string }> = {
  green: { de: "OK", ru: "OK" },
  yellow: { de: "Bald fällig", ru: "Скоро сервис" },
  red: { de: "Dringend", ru: "Срочно" },
};
