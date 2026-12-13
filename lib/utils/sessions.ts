import type { screenTimeSession } from "@/lib/models/ScreenTimeSession";
import { SessionStatus } from "@/lib/constants/sessionConstants";

/**
 * How a session should be presented.
 *
 * - "completed": the device reported the final duration.
 * - "in-progress": the device reported a start, and it is still plausible that the session is running.
 * - "unconfirmed": the device reported a start but never an end, and the session can no longer be
 *   running (the allowance would have run out, or a later session has started). The duration shown
 *   is an estimate.
 */
export type SessionViewState = "completed" | "in-progress" | "unconfirmed";

export interface SessionView {
  session: screenTimeSession;
  /** Minutes to count for this session: the reported duration, or an estimate for an active one */
  minutes: number;
  state: SessionViewState;
}

export interface SessionSummary {
  views: SessionView[];
  totalMinutes: number;
  /** True if any session is still in progress (totals will keep changing) */
  hasInProgress: boolean;
}

const MINUTE_MS = 60 * 1000;

/** No session runs longer than a day, whatever else is known. */
const MAX_SESSION_MINUTES = 24 * 60;

/**
 * Work out how many minutes each session counts for, as of `now`.
 *
 * The device is the authority on screen time. It always reports a finished session, and may also
 * report a session as "active" shortly after it starts. Nothing here relies on that early report:
 * a session that only ever arrives as completed is handled exactly as before.
 *
 * For an active session the duration is estimated as the time elapsed since it started, but never:
 * - less than the duration the device reported (the minimum it will charge),
 * - more than 24 hours,
 * - past the start of the next session (the device runs one session at a time),
 * - more than what was left of the day's allowance (the device stops the timer when it runs out).
 *
 * If one of those limits cuts the estimate short, the session cannot still be running and
 * is marked "unconfirmed".
 *
 * @param sessions Sessions for one child on one day, in any order
 * @param now Current time
 * @param allowedMinutes The day's effective allowance, or null for unlimited
 */
export function summariseSessions(
  sessions: screenTimeSession[],
  now: Date,
  allowedMinutes: number | null
): SessionSummary {
  const sorted = [...sessions].sort(
    (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
  );

  const views: SessionView[] = [];
  let totalMinutes = 0;

  sorted.forEach((session, index) => {
    if (session.status !== SessionStatus.ACTIVE) {
      views.push({ session, minutes: session.duration, state: "completed" });
      totalMinutes += session.duration;
      return;
    }

    const startMs = new Date(session.startedAt).getTime();
    const elapsed = Math.max(0, Math.floor((now.getTime() - startMs) / MINUTE_MS));

    // Limits beyond which the session cannot still be running.
    let limit = MAX_SESSION_MINUTES;
    const next = sorted[index + 1];
    if (next) {
      const untilNext = Math.floor((new Date(next.startedAt).getTime() - startMs) / MINUTE_MS);
      limit = Math.min(limit, Math.max(0, untilNext));
    }
    if (allowedMinutes !== null) {
      limit = Math.min(limit, Math.max(0, allowedMinutes - totalMinutes));
    }

    const cutShort = elapsed >= limit;
    const estimate = Math.max(session.duration, Math.min(elapsed, limit));

    views.push({
      session,
      minutes: estimate,
      state: cutShort ? "unconfirmed" : "in-progress"
    });
    totalMinutes += estimate;
  });

  return {
    views,
    totalMinutes,
    hasInProgress: views.some((view) => view.state === "in-progress")
  };
}
