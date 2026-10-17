// Точка регламента не имеет собственного id (ключ — машина + пункт), а след источника
// пробега хранит uuid записи. Берём стабильный uuid из пары: повторная правка той же
// точки пишет новый след под тем же ключом, и читатель берёт последний.
import { createHash } from "node:crypto";

export function servicePointRecordId(vehicleId: string, itemId: string): string {
  const h = createHash("sha1").update(`service_point:${vehicleId}:${itemId}`).digest("hex");
  const hex = h.slice(0, 32).split("");
  hex[12] = "5"; // версия 5
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16); // вариант RFC 4122
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}
