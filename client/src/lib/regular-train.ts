import type { CommuteSuggestion } from "@shared/routes";
import { DEFAULT_REGULAR_SECONDS, type RegularTrain } from "@shared/client-schema";
import type { TravelMode } from "./glance";
import { berlinClock, berlinDate, berlinIso, PLAN_TIME_ZONE, reachableBy } from "./plan";

/**
 * The regular train ("Stammzug"): the train someone usually takes in one direction. Everything here works on the
 * connections a view has loaded anyway; it needs no extra provider request.
 */

export type { RegularTrain };

/** A better train has to arrive at least this much earlier than the regular train. */
export const BETTER_MIN_GAIN_MINUTES = 3;
/** Planner centres on the regular train from this long before its planned departure. */
export const CENTRE_BEFORE_MINUTES = 60;
/** The regular train counts as no longer running after it was missing on this many days in a row. */
export const GONE_AFTER_DAYS = 3;
/** Weekdays a new regular train applies on: Monday to Friday. */
export const DEFAULT_REGULAR_DAYS = [1, 2, 3, 4, 5];

const MINUTE = 60_000;
const ms = (iso: string) => Date.parse(iso);

export interface RegularOptions {
  /** Delay (s) from which the regular train counts as late. */
  thresholdSeconds?: number;
  /** How far (s) from the regular departure another train may leave to count as "at your usual time". */
  windowSeconds?: number;
}

export type RegularResolution =
  /** No regular train set for this direction. */
  | { state: "none" }
  /** Not today (weekday not ticked), or its departure has passed. */
  | { state: "off" }
  /** The load did not reach its departure; nothing can be said yet. */
  | { state: "unknown" }
  /** Listed and still reachable. `better` only while it is late. */
  | { state: "active"; suggestion: CommuteSuggestion; delayMinutes: number; late: boolean; better?: CommuteSuggestion }
  /** Listed, its leave time has passed and it has not arrived yet: followed until it arrives (you may be on it). */
  | { state: "enroute"; suggestion: CommuteSuggestion }
  /**
   * Missing from a load that covered its departure: cancelled today or gone from the timetable (Transitous leaves
   * cancelled trips out). `fallback` is the reachable connection that arrives first.
   */
  | { state: "cancelled"; fallback?: CommuteSuggestion };

/** ISO weekday (1 = Monday … 7 = Sunday) of an instant in Berlin. */
export function berlinWeekday(instant: number): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: PLAN_TIME_ZONE, weekday: "short" }).format(new Date(instant));
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(name) + 1;
}

function firstLeg(suggestion: CommuteSuggestion) {
  return suggestion.journey.legs[0];
}

function plannedFirstDeparture(suggestion: CommuteSuggestion): string {
  return firstLeg(suggestion)?.plannedDeparture ?? suggestion.journey.plannedDeparture;
}

function firstLineName(suggestion: CommuteSuggestion): string {
  return firstLeg(suggestion)?.lineName ?? suggestion.journey.lineName;
}

/** The regular train for a connection: its first train's line and planned departure (Berlin time). */
export function regularTrainFor(suggestion: CommuteSuggestion, days: number[] = DEFAULT_REGULAR_DAYS): RegularTrain {
  return {
    lineName: firstLineName(suggestion),
    departure: berlinClock(ms(plannedFirstDeparture(suggestion))),
    days: normaliseDays(days),
  };
}

/** Weekdays sorted and without duplicates. */
export function normaliseDays(days: number[]): number[] {
  return [...new Set(days)].filter((day) => day >= 1 && day <= 7).sort((a, b) => a - b);
}

export function isActiveOn(train: RegularTrain, instant: number): boolean {
  return train.days.includes(berlinWeekday(instant));
}

/** Identity of a regular train, e.g. to notice that it was replaced. */
export function regularKey(train: RegularTrain): string {
  return `${train.lineName}@${train.departure}`;
}

/** Whether a connection starts with the regular train, on a day the regular train applies. */
export function isRegular(suggestion: CommuteSuggestion, train: RegularTrain | undefined): boolean {
  if (!train) return false;
  const planned = ms(plannedFirstDeparture(suggestion));
  return firstLineName(suggestion) === train.lineName && berlinClock(planned) === train.departure && isActiveOn(train, planned);
}

/** Planned departure of the regular train on the Berlin day of `now`, ISO 8601. */
export function regularDepartureOn(train: RegularTrain, now: number): string {
  return berlinIso(berlinDate(now), train.departure);
}

function delayOf(suggestion: CommuteSuggestion): number {
  return Math.max(0, firstLeg(suggestion)?.delay ?? suggestion.journey.delay ?? 0);
}

/** Earlier arrival first, then fewer transfers. */
function byArrival(a: CommuteSuggestion, b: CommuteSuggestion): number {
  return ms(a.journey.arrival) - ms(b.journey.arrival) || a.journey.legs.length - b.journey.legs.length;
}

/**
 * What the regular train does today, judged on one load from now (in Glance plus the load from its own departure, so
 * it stays listed after it has left). Several connections may start with the regular train (different transfers
 * afterwards); the one arriving first stands for it.
 */
export function resolveRegular(
  suggestions: CommuteSuggestion[],
  train: RegularTrain | undefined,
  modes: TravelMode[],
  now: number,
  { thresholdSeconds = DEFAULT_REGULAR_SECONDS, windowSeconds = DEFAULT_REGULAR_SECONDS }: RegularOptions = {}
): RegularResolution {
  if (!train) return { state: "none" };
  if (!isActiveOn(train, now)) return { state: "off" };
  const planned = ms(regularDepartureOn(train, now));
  const reachable = (suggestion: CommuteSuggestion) => reachableBy(suggestion, modes, now);

  const matches = suggestions
    .filter((suggestion) => isRegular(suggestion, train) && ms(plannedFirstDeparture(suggestion)) === planned)
    .sort(byArrival);
  const regular = matches.find(reachable) ?? matches[0];

  if (!regular) {
    // Gone by (on time it would have left already), or not loaded far enough to tell. Meant for loads from now:
    // they start before the planned departure, so reaching past it means it would have been listed.
    if (planned <= now) return { state: "off" };
    if (!suggestions.some((suggestion) => ms(suggestion.journey.departure) >= planned)) return { state: "unknown" };
    const fallback = suggestions.filter(reachable).sort(byArrival)[0];
    return { state: "cancelled", ...(fallback ? { fallback } : {}) };
  }

  if (!reachable(regular)) {
    return now < ms(regular.journey.arrival) ? { state: "enroute", suggestion: regular } : { state: "off" };
  }

  const delayMinutes = delayOf(regular);
  const late = delayMinutes * 60 >= thresholdSeconds;
  if (!late) return { state: "active", suggestion: regular, delayMinutes, late };

  // Another train now leaving about when the regular one should, and getting there clearly earlier.
  const latestArrival = ms(regular.journey.arrival) - BETTER_MIN_GAIN_MINUTES * MINUTE;
  const better = suggestions
    .filter(
      (suggestion) =>
        !isRegular(suggestion, train) &&
        reachable(suggestion) &&
        Math.abs(ms(suggestion.journey.departure) - planned) <= windowSeconds * 1000 &&
        ms(suggestion.journey.arrival) <= latestArrival
    )
    .sort(byArrival)[0];
  return { state: "active", suggestion: regular, delayMinutes, late, ...(better ? { better } : {}) };
}

/** Minutes the better train arrives earlier than the regular train. */
export function gainMinutes(regular: CommuteSuggestion, better: CommuteSuggestion): number {
  return Math.round((ms(regular.journey.arrival) - ms(better.journey.arrival)) / MINUTE);
}

/**
 * Planner: centre on the regular train from {@link CENTRE_BEFORE_MINUTES} before its planned departure until it has
 * left (it then is no longer "active"), on its weekdays only.
 */
export function shouldCentre(resolution: RegularResolution, train: RegularTrain | undefined, now: number): boolean {
  if (!train || resolution.state !== "active") return false;
  return now >= ms(regularDepartureOn(train, now)) - CENTRE_BEFORE_MINUTES * MINUTE;
}

/**
 * `rows` consecutive entries of `list` with `index` as close to the middle as the list allows; the whole list when it
 * is not longer than `rows`.
 */
export function centredSlice<T>(list: T[], index: number, rows: number): T[] {
  if (list.length <= rows || index < 0) return list.slice(0, rows);
  const start = Math.min(Math.max(0, index - Math.floor((rows - 1) / 2)), list.length - rows);
  return list.slice(start, start + rows);
}

// --- No longer running ---------------------------------------------------------------------------

/** Days (Berlin, YYYY-MM-DD) on which a load covered the regular train's departure but did not list it. */
export interface RegularStatus {
  key: string;
  missing: string[];
}

/**
 * Update what is known about a regular train after a load: a day it was missing is added, seeing it clears the list.
 * A replaced regular train starts afresh.
 */
export function recordRegular(status: RegularStatus | undefined, train: RegularTrain, resolution: RegularResolution, now: number): RegularStatus {
  const key = regularKey(train);
  const missing = status?.key === key ? status.missing : [];
  if (resolution.state === "active" || resolution.state === "enroute") return { key, missing: [] };
  if (resolution.state !== "cancelled") return { key, missing };
  const today = berlinDate(now);
  return { key, missing: missing.includes(today) ? missing : [...missing, today].slice(-GONE_AFTER_DAYS) };
}

/** Missing on {@link GONE_AFTER_DAYS} days without being seen in between: probably gone from the timetable. */
export function noLongerRuns(status: RegularStatus | undefined, train: RegularTrain | undefined): boolean {
  return !!train && status?.key === regularKey(train) && status.missing.length >= GONE_AFTER_DAYS;
}
