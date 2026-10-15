// src/lib/personnel/job-roles.ts — должности сотрудников: список и подписи.
//
// До 086 у сотрудника был только флаг «водитель», и весь остальной штат
// выглядел одинаково. Список закрытый (check-constraint в БД), поэтому
// единственное место, где он описан для интерфейса, — здесь.
import { JOB_ROLES, type JobRole } from "@/types/database";

export const JOB_ROLE_KEY: Record<JobRole, string> = {
  driver: "jobRoleDriver",
  foreman: "jobRoleForeman",
  supervisor: "jobRoleSupervisor",
  dispatcher: "jobRoleDispatcher",
  fleet_manager: "jobRoleFleetManager",
  transport_manager: "jobRoleTransportManager",
  mechanic: "jobRoleMechanic",
  warehouse: "jobRoleWarehouse",
  accountant: "jobRoleAccountant",
  hr: "jobRoleHr",
  office: "jobRoleOffice",
  management: "jobRoleManagement",
  other: "jobRoleOther",
};

/** Порядок в выпадающем списке — как в БД: водитель первым, «другое» последним. */
export const JOB_ROLE_ORDER = JOB_ROLES;

export function isJobRole(value: unknown): value is JobRole {
  return typeof value === "string" && (JOB_ROLES as string[]).includes(value);
}
