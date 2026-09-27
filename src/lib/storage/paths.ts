export const STORAGE_BUCKETS = {
  vehiclePhotos: "vehicle-photos",
  damagePhotos: "damage-photos",
  documents: "documents",
  invoices: "invoices",
  // Исходники импорта. Путь здесь длиннее общего правила —
  // <орг>/<лист>/<загрузка>/<файл>, — его строит сам импорт: политика бакета
  // проверяет право на лист по второму сегменту.
  imports: "imports",
  // Подписи-улики (передачи автопарка, инструктажи): бакет заведён в 044,
  // до сих пор каждый вызов писал голую строку "signatures". Путь строит
  // сервер из organization_id сессии, никогда из формы.
  signatures: "signatures",
  // Чат фирмы (202): <company>/<user>/<файл>, приватный, 15 МБ.
  chat: "chat",
} as const;

export type StorageBucket =
  (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];

// The organization id MUST be the first path segment: the storage.objects RLS
// policy authorizes on (storage.foldername(name))[1] == caller's org.
export function buildStoragePath(
  organizationId: string,
  entityId: string,
  filename: string,
): string {
  // Dots are kept for file extensions. Object storage treats keys as opaque
  // strings, so a literal ".." carries no traversal meaning at the storage
  // layer. Fall back to "_" so an all-unsafe/empty name never yields a bare
  // trailing slash.
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_") || "_";
  return `${organizationId}/${entityId}/${safeName}`;
}
