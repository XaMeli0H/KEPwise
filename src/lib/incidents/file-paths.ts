// Файлы раздела «ДТП и штрафы» в бакете documents — проверка пути без I/O.
//
// Ссылки на эти файлы подписывает служебный ключ (M6, 27.09): после переезда
// машины в другое депо штраф и ДТП переезжают вместе с ней, а файлы остаются под
// префиксом СТАРОЙ организации — и политика бакета не давала ссылку людям нового
// депо. Служебный ключ политику не спрашивает, поэтому граница — здесь: путь
// обязан лежать в папке ИМЕННО этой записи, и первый сегмент (организация)
// сверяется со списком локаций своей компании у вызывающего.
export type IncidentFileKind = "fines" | "accidents";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Организация из пути (первый сегмент) или null, если путь не той записи. */
export function incidentFileOrg(path: string, kind: IncidentFileKind, entityId: string): string | null {
  if (typeof path !== "string" || path.length > 500) return null;
  const m = path.match(new RegExp(`^(${UUID})/incidents/(fines|accidents)/(${UUID})/([^/]+)$`, "i"));
  if (!m) return null;
  if (m[2] !== kind || m[3].toLowerCase() !== entityId.toLowerCase()) return null;
  const name = m[4];
  if (name === "." || name === ".." || name.includes("..")) return null;
  return m[1].toLowerCase();
}
