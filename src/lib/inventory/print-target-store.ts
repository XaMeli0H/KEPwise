// Куда печатаем наклейки — выбор, который помнит устройство (спек 2026-10-07-ptouch-labels § 5, § 8).
// Ключ — по компании: у человека в двух фирмах профиль одной не подставится под другую.
// Хранилище передаётся снаружи (localStorage в браузере, Map в тесте). Приватный режим
// Safari бросает на setItem/getItem — выбор тогда просто не запоминается.
import { isLabelFormat, type LabelFormat } from "./label-sheet";

export type StoredTarget = { kind: "sheet"; format: LabelFormat } | { kind: "tape"; profileId: string };

export function storageKey(companyId: string): string {
  return `kepwise.inv.printTarget.${companyId}`;
}

function parse(raw: string | null): StoredTarget | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as { kind?: unknown; format?: unknown; profileId?: unknown };
  if (o.kind === "sheet" && isLabelFormat(o.format)) return { kind: "sheet", format: o.format };
  if (o.kind === "tape" && typeof o.profileId === "string" && o.profileId) return { kind: "tape", profileId: o.profileId };
  return null;
}

export function readStoredTarget(storage: Pick<Storage, "getItem">, companyId: string): StoredTarget | null {
  try {
    return parse(storage.getItem(storageKey(companyId)));
  } catch {
    return null;
  }
}

export function writeStoredTarget(storage: Pick<Storage, "setItem">, companyId: string, t: StoredTarget): void {
  try {
    storage.setItem(storageKey(companyId), JSON.stringify(t));
  } catch {
    // Хранилище закрыто — выбор живёт до перезагрузки страницы.
  }
}

/** Выбор по умолчанию на экране наклеек: сохранённый (если профиль ещё есть) → первый профиль → sheet 70x37. */
export function defaultTarget(stored: StoredTarget | null, profiles: { id: string }[]): StoredTarget {
  if (stored?.kind === "sheet") return stored;
  if (stored?.kind === "tape" && profiles.some((p) => p.id === stored.profileId)) return stored;
  if (profiles.length) return { kind: "tape", profileId: profiles[0].id };
  return { kind: "sheet", format: "70x37" };
}

