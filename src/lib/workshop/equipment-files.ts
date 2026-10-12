// Документы покупки оборудования мастерской (256): где лежат и что из журнала показывать.
//
// Папка — на головной организации фирмы, как и сам предмет: `documents/<фирма>/workshop/
// equipment/<предмет>/`. Тот же путь проверяет CHECK таблицы и политика хранилища —
// поэтому правило одно и живёт здесь, а не в каждом вызове.
import type { WorkshopEquipmentFile } from "@/types/database";

/** Папка файлов предмета в бакете documents (кончается на «/»). */
export function equipmentFileFolder(companyId: string, equipmentId: string): string {
  return `${companyId}/workshop/equipment/${equipmentId}/`;
}

export type EquipmentFileRow = {
  id: string;
  name: string;
  /** День загрузки в поясе фирмы, ISO. */
  on: string;
  authorName: string;
};

/** Журнал → строки для экрана, по порядку загрузки: новый файл не заменяет прежний. */
export function equipmentFileRows(
  journal: WorkshopEquipmentFile[],
  day: (createdAt: string) => string,
  author: (userId: string) => string,
): EquipmentFileRow[] {
  return journal.map((f) => ({
    id: f.id,
    name: f.file_name,
    on: day(f.created_at),
    authorName: author(f.recorded_by),
  }));
}
