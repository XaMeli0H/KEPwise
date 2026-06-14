export interface AuditEventInput {
  organizationId: string;
  actorId: string;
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
  actor_id: string;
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
