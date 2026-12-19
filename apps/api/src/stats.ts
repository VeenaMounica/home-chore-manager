/**
 * Household stats, framed around load taken off people's minds rather than
 * scorekeeping: what got handled, how it was shared, what's on track, and
 * where the schedule doesn't match real life.
 */
import { addDays, rhythmOf, type Interval, type IntervalUnit, type LocalDate } from "@homechore/core";

export interface MemberCount {
  userId: string;
  displayName: string | null;
  count: number;
}

export interface RhythmSuggestion {
  choreId: string;
  title: string;
  interval: Interval;
  suggested: Interval;
  typicalDays: number;
}

export interface HouseholdStats {
  today: LocalDate;
  days: number;
  /** First day counted (inclusive). */
  since: LocalDate;
  handled: number;
  onTime: number;
  byMember: MemberCount[];
  /** Active chores right now, and how many of them are overdue. */
  active: number;
  overdue: number;
  suggestions: RhythmSuggestion[];
}

/** How far back rhythm detection looks, independent of the stats window. */
const RHYTHM_LOOKBACK_DAYS = 365;

export async function computeStats(db: D1Database, householdId: string, today: LocalDate, days: number): Promise<HouseholdStats> {
  const since = addDays(today, -(days - 1));
  const [totals, members, chores, history] = await db.batch([
    db
      .prepare(
        `SELECT COUNT(*) AS handled, COALESCE(SUM(completed_on <= due_date), 0) AS onTime
           FROM completions WHERE household_id = ? AND completed_on BETWEEN ? AND ?`,
      )
      .bind(householdId, since, today),
    db
      .prepare(
        `SELECT u.id AS userId, u.display_name AS displayName,
                (SELECT COUNT(*) FROM completions c
                  WHERE c.household_id = m.household_id AND c.completed_by = u.id
                    AND c.completed_on BETWEEN ? AND ?) AS count
           FROM household_members m JOIN users u ON u.id = m.user_id
          WHERE m.household_id = ?
          ORDER BY m.role DESC, u.email`,
      )
      .bind(since, today, householdId),
    db
      .prepare(
        `SELECT id, title, interval_unit, interval_count, next_due_date FROM chores
          WHERE household_id = ? AND is_active = 1 ORDER BY title`,
      )
      .bind(householdId),
    db
      .prepare(
        `SELECT c.chore_id, c.completed_on FROM completions c JOIN chores ch ON ch.id = c.chore_id
          WHERE c.household_id = ? AND ch.is_active = 1 AND c.completed_on >= ?
          ORDER BY c.completed_on`,
      )
      .bind(householdId, addDays(today, -RHYTHM_LOOKBACK_DAYS)),
  ]);

  const t = (totals!.results[0] ?? { handled: 0, onTime: 0 }) as { handled: number; onTime: number };
  const choreRows = chores!.results as {
    id: string;
    title: string;
    interval_unit: IntervalUnit;
    interval_count: number;
    next_due_date: string;
  }[];

  const datesByChore = new Map<string, LocalDate[]>();
  for (const row of history!.results as { chore_id: string; completed_on: string }[]) {
    const list = datesByChore.get(row.chore_id) ?? [];
    list.push(row.completed_on);
    datesByChore.set(row.chore_id, list);
  }

  const suggestions: RhythmSuggestion[] = [];
  for (const ch of choreRows) {
    const interval = { unit: ch.interval_unit, count: ch.interval_count };
    const r = rhythmOf(datesByChore.get(ch.id) ?? [], interval);
    if (r.suggestion && r.typicalDays !== null) {
      suggestions.push({ choreId: ch.id, title: ch.title, interval, suggested: r.suggestion, typicalDays: r.typicalDays });
    }
  }

  return {
    today,
    days,
    since,
    handled: t.handled,
    onTime: t.onTime,
    byMember: members!.results as MemberCount[],
    active: choreRows.length,
    overdue: choreRows.filter((c) => c.next_due_date < today).length,
    suggestions,
  };
}
