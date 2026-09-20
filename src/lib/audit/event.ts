export interface AuditEventInput {
  organizationId: string;
  /**
   * Кто совершил действие. `null` — действие программы (ночное довершение
   * назначенного увольнения): у задачи пользователя нет. Такое событие пишется
   * ТОЛЬКО служебным ключом, который RLS обходит; политика вставки для живых
   * людей по-прежнему требует `actor_id = auth.uid()`, то есть подделать
   * «системное» событие из браузера нельзя.
   */
  actorId: string | null;
  entityType: string;
  entityId?: string | null;
  action: string;
  payload?: Record<string, unknown>;
}

// Insert payload for the audit_log table. actor_id is non-null here because the
// RLS policy requires actor_id = auth.uid() on insert — an event is always
// written by a live user. The readable row type (AuditLog) allows actor_id null,
// since the column is "on delete set null" once that user is removed.
export interface AuditEventRow {
  organization_id: string;
  /** `null` — событие программы; пишется только служебным ключом (см. выше). */
  actor_id: string | null;
  entity_type: string;
  entity_id: string | null;
  action: string;
  payload: Record<string, unknown>;
}

export function buildAuditEvent(input: AuditEventInput): AuditEventRow {
  return {
    organization_id: input.organizationId,
    actor_id: input.actorId,
    entity_type: input.entityType,
    entity_id: input.entityId ?? null,
    action: input.action,
    payload: input.payload ?? {},
  };
}
