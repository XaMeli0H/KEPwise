// Реестр инструментов ассистента. Чистая логика без I/O: описания для Claude
// и фильтрация по правам пользователя. Исполнение — в execute.ts.
// Инструментов удаления/архива/прав/настроек здесь НЕТ намеренно (см. спеку
// docs/superpowers/specs/2026-07-06-voice-assistant-design.md).

import type { ModuleAccess, ModuleKey } from "@/types/database";

export type AssistantTool = {
  name: string;
  /** Модуль, право на который нужно пользователю. */
  module: ModuleKey;
  /**
   * Доп. модули, чьи данные читает инструмент. Без права на них RLS отдал бы
   * пустоту, и агрегат выглядел бы как «нули» — честнее скрыть инструмент.
   */
  alsoRequires?: ModuleKey[];
  mode: "read" | "write";
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
};

const vehicleRef = {
  vehicle: {
    type: "string",
    description: "Номер парка (fleet_number, напр. B-01) или госномер — как назвал пользователь",
  },
} as const;

export const TOOLS: AssistantTool[] = [
  // ── чтение ──────────────────────────────────────────────────────────
  {
    name: "list_vehicles",
    module: "fleet",
    mode: "read",
    description: "Список активных авто: номер парка, госномер, марка/модель, статус, пробег.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_vehicle",
    module: "fleet",
    mode: "read",
    description: "Карточка одного авто по номеру парка или госномеру: статус, пробег, открытые задачи.",
    input_schema: { type: "object", properties: { ...vehicleRef }, required: ["vehicle"] },
  },
  {
    name: "list_inspections",
    module: "inspection",
    mode: "read",
    description: "Обзор обходов: когда последний, состояние, кто просрочен.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_fuel_overview",
    module: "fuel",
    mode: "read",
    description: "Топливо по авто: последний месяц, литры, расход, аномалии.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_vehicle_tasks",
    module: "fleet",
    mode: "read",
    description: "Открытые задачи на авто (что починить/сделать), с дедлайнами.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_employees",
    module: "hr",
    mode: "read",
    description: "Активные сотрудники: имя, водитель ли.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_complaints",
    module: "claims",
    mode: "read",
    description: "Жалобы/рекламации: статус, просроченные, суммы.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "complaints_stats",
    module: "claims",
    mode: "read",
    description:
      "Сводка жалоб: количество и суммы по водителям и типам — для вопросов «кто даёт больше всего жалоб».",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "vehicle_costs_summary",
    module: "fleet",
    alsoRequires: ["fuel", "maintenance"],
    mode: "read",
    description:
      "Экономика по каждому авто: затраты на ремонты, литры топлива, пробег за отслеживаемый период и стоимость ремонтов на километр — для вопросов «какая машина самая убыточная». Убыточность оценивай относительно пробега (costPerKm), а не только по абсолютным суммам.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_reminders",
    module: "fleet",
    mode: "read",
    description: "Лента «что требует внимания»: сервис, документы, обходы, задачи.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_leaves",
    module: "scheduling",
    mode: "read",
    description:
      "Отпуска и отсутствия: кто отсутствует сейчас и кто уходит в ближайшее время (сотрудник, тип, даты, статус).",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "pqkep_summary",
    module: "compliance",
    mode: "read",
    description:
      "Статистика PQ-KEP (соответствие GLS): парк по классам (N1/N2/…), персонал по типам занятости, у каких водителей нет действующего KEP-Ausweis.",
    input_schema: { type: "object", properties: {} },
  },
  // ── запись (только предложения; пишет пользователь кнопкой на карточке) ──
  {
    name: "propose_add_inspection",
    module: "inspection",
    mode: "write",
    description:
      "Предложить запись обхода авто. Вызывать только когда пользователь явно попросил записать обход и назвал авто.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        inspectedOn: { type: "string", description: "Дата YYYY-MM-DD; сегодня, если не сказано иное" },
        odometer: { type: "number", description: "Пробег, км (необязательно)" },
        condition: { type: "number", description: "Состояние 1–10 (необязательно)" },
        equipment: {
          type: "object",
          description:
            "Оснащение: ключи driver_folder, cargo_net, warning_triangle, first_aid_kit, hand_truck, fire_extinguisher, safety_shoes, safety_vest со значениями true/false. Не спрошенное у пользователя не выдумывать — опускать.",
        },
        notes: { type: "string", description: "Заметки (необязательно)" },
      },
      required: ["vehicle", "inspectedOn"],
    },
  },
  {
    name: "propose_add_fuel_entry",
    module: "fuel",
    mode: "write",
    description: "Предложить запись топлива за месяц: авто, месяц, пробег, литры.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        periodMonth: { type: "string", description: "Месяц YYYY-MM" },
        odometer: { type: "number" },
        liters: { type: "number" },
        comment: { type: "string" },
      },
      required: ["vehicle", "periodMonth", "odometer", "liters"],
    },
  },
  {
    name: "propose_record_odometer",
    module: "fleet",
    mode: "write",
    description: "Предложить обновление пробега авто.",
    input_schema: {
      type: "object",
      properties: { ...vehicleRef, odometer: { type: "number" }, comment: { type: "string" } },
      required: ["vehicle", "odometer"],
    },
  },
  {
    name: "propose_create_vehicle_task",
    module: "fleet",
    mode: "write",
    description: "Предложить задачу на авто (шины/мойка/документы/прочее) с дедлайном.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        title: { type: "string" },
        description: { type: "string" },
        taskType: {
          type: "string",
          enum: ["tires", "prepare_sale", "cleaning", "inspection_prep", "document", "other"],
          description: "Тип задачи; сомневаешься — other",
        },
        dueDate: { type: "string", description: "YYYY-MM-DD (необязательно)" },
      },
      required: ["vehicle", "title", "taskType"],
    },
  },
  {
    name: "propose_add_repair",
    module: "maintenance",
    mode: "write",
    description: "Предложить запись ремонта: авто, дата, что делали, стоимость работ.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        occurredOn: { type: "string", description: "YYYY-MM-DD" },
        description: { type: "string", description: "Что делали" },
        laborCost: { type: "number", description: "Стоимость работ, EUR" },
        severity: { type: "string", enum: ["minor", "major"], description: "Серьёзность; сомневаешься — minor" },
        isExternal: { type: "boolean", description: "Внешний сервис?" },
        serviceName: { type: "string", description: "Название сервиса, если внешний" },
        odometer: { type: "number" },
      },
      required: ["vehicle", "occurredOn", "description", "laborCost"],
    },
  },
  {
    name: "propose_add_complaint",
    module: "claims",
    mode: "write",
    description: "Предложить регистрацию жалобы/рекламации (посылка, дата, тип, описание, сумма).",
    input_schema: {
      type: "object",
      properties: {
        parcelNumber: { type: "string" },
        occurredOn: { type: "string", description: "YYYY-MM-DD" },
        type: { type: "string", enum: ["damage", "loss", "delay", "other"] },
        description: { type: "string" },
        value: { type: "number", description: "Сумма ущерба, EUR" },
        driver: { type: "string", description: "Имя водителя, если назван (необязательно)" },
      },
      required: ["occurredOn", "type", "description", "value"],
    },
  },
  {
    name: "propose_add_leave",
    module: "scheduling",
    mode: "write",
    description:
      "Предложить отсутствие сотрудника (отпуск/за свой счёт/прочее): имя, тип, даты. Больничные сюда не относятся.",
    input_schema: {
      type: "object",
      properties: {
        employee: { type: "string", description: "Имя сотрудника, как назвал пользователь" },
        leaveType: { type: "string", enum: ["vacation", "unpaid", "other"] },
        startsOn: { type: "string", description: "YYYY-MM-DD" },
        endsOn: { type: "string", description: "YYYY-MM-DD" },
        note: { type: "string" },
      },
      required: ["employee", "leaveType", "startsOn", "endsOn"],
    },
  },
  {
    name: "propose_add_vehicle",
    module: "fleet",
    mode: "write",
    description:
      "Предложить добавление нового авто в автопарк. Вызывать только когда пользователь явно просит добавить машину и назвал номер парка, госномер, марку и модель — недостающее спроси, не выдумывай.",
    input_schema: {
      type: "object",
      properties: {
        fleetNumber: { type: "string", description: "Номер парка, напр. B-07" },
        plateNumber: { type: "string", description: "Госномер" },
        make: { type: "string", description: "Марка" },
        model: { type: "string", description: "Модель" },
        year: { type: "number", description: "Год выпуска (необязательно)" },
        fuelType: {
          type: "string",
          enum: ["diesel", "petrol", "electric"],
          description: "Топливо; не сказано — diesel",
        },
        vehicleClass: {
          type: "string",
          enum: ["N1", "N2", "N3", "M1", "other"],
          description: "Класс; не сказано — N1 (фургон до 3,5 т)",
        },
        odometer: { type: "number", description: "Текущий пробег, км (необязательно)" },
      },
      required: ["fleetNumber", "plateNumber", "make", "model"],
    },
  },
];

/**
 * Инструменты, доступные пользователю: чтение при view|edit, запись при edit.
 * Админ-байпас (владелец/admin=edit/платформенный) — весь реестр.
 */
export function filterTools(
  tools: AssistantTool[],
  access: ModuleAccess,
  adminBypass: boolean,
): AssistantTool[] {
  if (adminBypass) return tools;
  const canRead = (m: ModuleKey) => access[m] === "view" || access[m] === "edit";
  return tools.filter((t) => {
    const main = t.mode === "read" ? canRead(t.module) : access[t.module] === "edit";
    return main && (t.alsoRequires ?? []).every(canRead);
  });
}
