import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CommuteSuggestion } from "@shared/routes";
import { DEFAULT_REGULAR_SECONDS, type InsertSettings, type RegularTrain } from "@shared/client-schema";
import { SETTINGS_QUERY_KEY, useSettings } from "@/hooks/use-settings";
import { loadSettings, updateStoredSettings } from "@/lib/settings-storage";
import type { TravelMode } from "@/lib/glance";
import { berlinDate } from "@/lib/plan";
import {
  isActiveOn,
  noLongerRuns,
  recordRegular,
  regularDepartureOn,
  resolveRegular,
  type RegularResolution,
  type RegularStatus,
} from "@/lib/regular-train";

export type Direction = "work" | "home";

const TRAIN_FIELD = { work: "regularTrainWork", home: "regularTrainHome" } as const;

export function regularTrainOf(settings: InsertSettings | null | undefined, direction: Direction): RegularTrain | undefined {
  return settings?.[TRAIN_FIELD[direction]];
}

/**
 * Planned departure of today's regular train for a load from now to reach (ISO 8601), read from storage at fetch
 * time; `extraMinutes` reaches further, e.g. for the planner to show trains after it. Undefined when it is not
 * today or already over.
 */
export function regularThrough(direction: Direction, extraMinutes = 0, now = Date.now()): string | undefined {
  const train = regularTrainOf(loadSettings(), direction);
  if (!train || !isActiveOn(train, now)) return undefined;
  const planned = Date.parse(regularDepartureOn(train, now));
  if (planned <= now) return undefined;
  return new Date(planned + extraMinutes * 60_000).toISOString();
}

/** The later of two instants (ISO 8601), either of which may be missing. */
export function latest(a: string | undefined, b: string | undefined): string | undefined {
  if (!a || !b) return a ?? b;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/** The regular trains and their settings, written straight to the stored profile. */
export function useRegularTrains() {
  const { data: settings } = useSettings();
  const queryClient = useQueryClient();

  const update = useCallback(
    (change: (settings: InsertSettings) => InsertSettings) => {
      updateStoredSettings(change);
      queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });
    },
    [queryClient]
  );

  const set = useCallback(
    (direction: Direction, train: RegularTrain | undefined) =>
      update((current) => {
        const next: Record<string, unknown> = { ...current };
        if (train) next[TRAIN_FIELD[direction]] = train;
        else delete next[TRAIN_FIELD[direction]];
        return next as InsertSettings;
      }),
    [update]
  );

  return {
    train: (direction: Direction) => regularTrainOf(settings, direction),
    thresholdSeconds: settings?.regularDelayThresholdSeconds ?? DEFAULT_REGULAR_SECONDS,
    windowSeconds: settings?.regularWindowSeconds ?? DEFAULT_REGULAR_SECONDS,
    set,
    setThreshold: (seconds: number) => update((current) => ({ ...current, regularDelayThresholdSeconds: seconds })),
    setWindow: (seconds: number) => update((current) => ({ ...current, regularWindowSeconds: seconds })),
  };
}

// --- What is known about each regular train on this device (for "no longer runs") -------------------

interface StoredStatus {
  work?: RegularStatus;
  home?: RegularStatus;
}

// Device-local, like the remembered connection in Glance: it is an observation, not a preference.
const STATUS_KEY = "pendelpilot.regular.status.v1";
const STATUS_EVENT = "pendelpilot:regular-status";
let statusMemory: StoredStatus | undefined;

function readStatus(): StoredStatus {
  if (statusMemory) return statusMemory;
  try {
    const parsed = JSON.parse(localStorage.getItem(STATUS_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as StoredStatus) : {};
  } catch {
    return {};
  }
}

function writeStatus(direction: Direction, status: RegularStatus): void {
  const current = readStatus();
  if (JSON.stringify(current[direction]) === JSON.stringify(status)) return;
  const next = { ...current, [direction]: status };
  try {
    localStorage.setItem(STATUS_KEY, JSON.stringify(next));
  } catch {
    statusMemory = next;
  }
  window.dispatchEvent(new Event(STATUS_EVENT));
}

function useStatus(direction: Direction): RegularStatus | undefined {
  const [status, setStatus] = useState(() => readStatus()[direction]);
  useEffect(() => {
    const sync = () => setStatus(readStatus()[direction]);
    sync();
    window.addEventListener(STATUS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(STATUS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [direction]);
  return status;
}

/** Whether the regular train of a direction seems to be gone from the timetable (missing on several days). */
export function useRegularGone(direction: Direction, train: RegularTrain | undefined): boolean {
  return noLongerRuns(useStatus(direction), train);
}

/**
 * The regular train of a direction judged on a load from now. Loads with an error are not judged. With `record`,
 * a day on which it was missing (or seeing it again) is noted for "no longer runs".
 */
export function useRegularResolution(
  direction: Direction,
  journeys: CommuteSuggestion[] | undefined,
  modes: TravelMode[],
  now: number,
  { enabled = true, record = true }: { enabled?: boolean; record?: boolean } = {}
): { train: RegularTrain | undefined; resolution: RegularResolution; gone: boolean } {
  const regular = useRegularTrains();
  const train = regular.train(direction);
  const gone = useRegularGone(direction, train);
  const modesKey = modes.join(",");

  const resolution = useMemo<RegularResolution>(
    () =>
      enabled && journeys
        ? resolveRegular(journeys, train, modes, now, { thresholdSeconds: regular.thresholdSeconds, windowSeconds: regular.windowSeconds })
        : train
          ? { state: "unknown" }
          : { state: "none" },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, journeys, train, modesKey, now, regular.thresholdSeconds, regular.windowSeconds]
  );

  // Judged once per load, not on every tick: only "cancelled" and "seen" change what is stored.
  const observed = resolution.state === "cancelled" ? "cancelled" : resolution.state === "active" || resolution.state === "enroute" ? "seen" : undefined;
  useEffect(() => {
    if (!record || !train || !observed) return;
    writeStatus(direction, recordRegular(readStatus()[direction], train, resolution, Date.now()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, train, observed, direction, journeys]);

  return { train, resolution, gone };
}

// --- "Not on it today" ------------------------------------------------------------------------------

// Device-local: hiding a usual connection that is followed after its leave time, for the rest of the day.
const DISMISSED_KEY = "pendelpilot.regular.dismissed.v1";
const DISMISSED_EVENT = "pendelpilot:regular-dismissed";
let dismissedMemory: Partial<Record<Direction, string>> | undefined;

function readDismissed(): Partial<Record<Direction, string>> {
  if (dismissedMemory) return dismissedMemory;
  try {
    const parsed = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Whether the usual connection of a direction was hidden for today ("Not on it?"), and the way to hide it. */
export function useRegularDismissed(direction: Direction, now: number): { dismissed: boolean; dismiss: () => void } {
  const [stored, setStored] = useState(() => readDismissed()[direction]);
  useEffect(() => {
    const sync = () => setStored(readDismissed()[direction]);
    window.addEventListener(DISMISSED_EVENT, sync);
    return () => window.removeEventListener(DISMISSED_EVENT, sync);
  }, [direction]);
  const dismiss = useCallback(() => {
    const next = { ...readDismissed(), [direction]: berlinDate(Date.now()) };
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      dismissedMemory = next;
    }
    window.dispatchEvent(new Event(DISMISSED_EVENT));
  }, [direction]);
  return { dismissed: stored === berlinDate(now), dismiss };
}
