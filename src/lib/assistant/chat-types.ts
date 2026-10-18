// Общие типы обмена виджет ↔ /api/assistant. Без I/O.

export type ChatRole = "user" | "assistant";

export type ChatMessage = {
  role: ChatRole;
  content: string;
};

/** Предложение записи: рендерится карточкой, исполняется кликом пользователя. */
export type AssistantProposal = {
  /** id tool_use — уникален в рамках разговора. */
  id: string;
  action:
    | "add_inspection"
    | "record_odometer"
    | "create_vehicle_task"
    | "add_repair"
    | "record_done_work"
    | "add_complaint"
    | "add_warenschaden"
    | "add_leave"
    | "add_vehicle"
    | "report_breakdown"
    | "start_repair"
    | "complete_repair"
    | "set_task_status"
    | "update_complaint_status"
    | "add_employee"
    | "add_sick_leave"
    | "end_sick_leave"
    | "set_leave_status"
    | "create_tour"
    | "add_vehicle_document"
    | "add_employee_document";
  /** Локализованные пары «подпись → значение» для карточки (сервер собирает). */
  fields: { label: string; value: string }[];
  /** Аргументы для server action (уже с uuid вместо номеров/имён). */
  payload: Record<string, unknown>;
  /** Ссылка рядом с полями — например, на уже заведённую жалобу с той же задачей Auftraggeber. */
  link?: { href: string; label: string };
};

export type AssistantApiError =
  | "not_configured"
  | "ai_limit_reached"
  | "usage_unavailable"
  | "failed";
