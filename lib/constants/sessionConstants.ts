/**
 * Status of a screen time session record.
 *
 * - "active": the device reported that the session has started and is still running.
 * - "completed": the device reported the final duration.
 *
 * Records created before this field existed have no status and are treated as completed.
 */
export const SessionStatus = {
  ACTIVE: "active",
  COMPLETED: "completed"
} as const;

export type SessionStatus = (typeof SessionStatus)[keyof typeof SessionStatus];

export const SESSION_STATUSES: SessionStatus[] = [SessionStatus.ACTIVE, SessionStatus.COMPLETED];
