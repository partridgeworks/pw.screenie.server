import ScreenTimeSessionModel, { screenTimeSession } from "@/lib/models/ScreenTimeSession";
import { getMongoose } from "@/lib/utils/mongo";
import logger from "@/lib/utils/serverLogger";
import mongoose from "mongoose";
import { SessionStatus } from "@/lib/constants/sessionConstants";
import { summariseSessions } from "@/lib/utils/sessions";

/**
 * Convert document to frontend-friendly type
 */
function toScreenTimeSession(doc: mongoose.Document): screenTimeSession {
  const obj = doc.toObject();
  return {
    _id: obj._id.toString(),
    childId: obj.childId.toString(),
    familyId: obj.familyId.toString(),
    startedAt: obj.startedAt,
    duration: obj.duration,
    // Records created before the status field existed are completed sessions.
    status: obj.status ?? SessionStatus.COMPLETED,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt
  };
}

/**
 * Find all session records for a child on a specific date in a family group
 * @param familyId - The family group ID
 * @param childId - The child user ID
 * @param dateString - The date in YYYY-MM-DD format
 * @returns Array of session records for that date
 */
export async function findSessionsByChildAndDate(
  familyId: string,
  childId: string,
  dateString: string
): Promise<screenTimeSession[]> {
  await getMongoose();

  // Parse the date string to get start and end of day
  const startOfDay = new Date(`${dateString}T00:00:00.000Z`);
  const endOfDay = new Date(`${dateString}T23:59:59.999Z`);

  const records = await ScreenTimeSessionModel.find({
    familyId: new mongoose.Types.ObjectId(familyId),
    childId: new mongoose.Types.ObjectId(childId),
    startedAt: {
      $gte: startOfDay,
      $lte: endOfDay
    }
  }).sort({ startedAt: 1 });

  return records.map(toScreenTimeSession);
}

/**
 * Record a session reported by a device, creating or updating as needed.
 *
 * A session is identified by (familyId, childId, startedAt), so reporting the same session again
 * updates the existing record instead of adding a second one. This makes device retries safe and
 * lets a device report a session as "active" when it starts and "completed" when it ends.
 *
 * Rules when a record already exists:
 * - A completed record is final. Later reports for it are ignored.
 * - An active record becomes completed when a completed report arrives, taking its duration.
 * - A repeated active report can only raise the duration, never lower it.
 *
 * @param familyId - The family group ID
 * @param childId - The child's user ID
 * @param startedAt - When the session started (identifies the session)
 * @param duration - Minutes. For an active report: the minimum that will be charged.
 * @param status - "active" or "completed"
 * @returns The stored session, and whether a new record was created
 */
export async function upsertScreenTimeSession(
  familyId: string,
  childId: string,
  startedAt: Date,
  duration: number,
  status: SessionStatus = SessionStatus.COMPLETED
): Promise<{ session: screenTimeSession; created: boolean }> {
  await getMongoose();

  const key = {
    familyId: new mongoose.Types.ObjectId(familyId),
    childId: new mongoose.Types.ObjectId(childId),
    startedAt
  };

  const existing = await ScreenTimeSessionModel.findOne(key);

  if (!existing) {
    logger.info(
      "[ScreenTimeSessions]",
      `Creating ${status} session for child ${childId} in family ${familyId} at ${startedAt.toISOString()}: ${duration} minutes`
    );
    const session = await ScreenTimeSessionModel.create({ ...key, duration, status });
    return { session: toScreenTimeSession(session), created: true };
  }

  const existingStatus: SessionStatus = existing.status ?? SessionStatus.COMPLETED;

  if (existingStatus === SessionStatus.COMPLETED) {
    // Final. A repeat of the completed report, or a late active report, changes nothing.
    return { session: toScreenTimeSession(existing), created: false };
  }

  if (status === SessionStatus.COMPLETED) {
    logger.info(
      "[ScreenTimeSessions]",
      `Completing session for child ${childId} at ${startedAt.toISOString()}: ${duration} minutes`
    );
    existing.duration = duration;
    existing.status = SessionStatus.COMPLETED;
    await existing.save();
  } else if (duration > existing.duration) {
    existing.duration = duration;
    await existing.save();
  }

  return { session: toScreenTimeSession(existing), created: false };
}

/**
 * Get total consumed minutes for a child on a specific date.
 * Sessions still in progress are counted up to the current time.
 *
 * @param familyId - The family group ID
 * @param childId - The child's user ID
 * @param dateString - The date in YYYY-MM-DD format
 * @param allowedMinutes - The day's effective allowance (null = unlimited), used to cap
 *   the estimate for sessions that never reported an end
 * @returns Total minutes consumed
 */
export async function getTotalConsumedMinutes(
  familyId: string,
  childId: string,
  dateString: string,
  allowedMinutes: number | null = null
): Promise<number> {
  const records = await findSessionsByChildAndDate(familyId, childId, dateString);
  return summariseSessions(records, new Date(), allowedMinutes).totalMinutes;
}
