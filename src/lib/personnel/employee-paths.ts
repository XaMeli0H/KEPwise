// Папки файлов сотрудника в бакете documents — граница служебного ключа.
//
// Переезд человека в другое депо (move_employee_to_location) переписывает
// organization_id у его строк, но не у файлов: документ, фото и скан
// Krankenschein остаются под префиксом СТАРОГО депо. Поэтому путь сверяется не
// с текущей организацией строки, а со списком локаций компании — и ровно с
// папкой ЭТОГО сотрудника, одним именем без вложенных папок:
//
//   <локация компании>/employee-docs/<сотрудник>/<имя>   — документы, скан увольнения
//   <локация компании>/sick-notes/<сотрудник>/<имя>      — сканы Krankenschein (186)
//   <локация компании>/employees/<сотрудник>/<имя>       — фото
//
// Без I/O: проверяется тестом.
import { isOwnedObjectPath } from "@/lib/storage/owned-path";

export type EmployeeFileFolder = "employee-docs" | "sick-notes" | "employees";

/** Путь — файл ЭТОГО сотрудника в своей папке под одной из локаций компании. */
export function isCompanyEmployeePath(
  path: string,
  companyOrgIds: readonly string[],
  employeeId: string,
  folder: EmployeeFileFolder,
): boolean {
  if (!employeeId) return false;
  const first = path.split("/")[0];
  if (!first || !companyOrgIds.includes(first)) return false;
  return isOwnedObjectPath(path, `${first}/${folder}/${employeeId}/`);
}

/** Все папки сотрудника под всеми локациями компании — для стирания по ст. 17 DSGVO. */
export function employeeFolders(companyOrgIds: readonly string[], employeeId: string): string[] {
  const folders: EmployeeFileFolder[] = ["employee-docs", "sick-notes", "employees"];
  return companyOrgIds.flatMap((org) => folders.map((f) => `${org}/${f}/${employeeId}`));
}
