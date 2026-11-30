import test from "node:test";
import assert from "node:assert/strict";
import type { CommuteSuggestion } from "@shared/routes";
import {
  berlinWeekday,
  centredSlice,
  gainMinutes,
  isRegular,
  noLongerRuns,
  normaliseDays,
  recordRegular,
  regularDepartureOn,
  regularTrainFor,
  resolveRegular,
  shouldCentre,
  type RegularTrain,
} from "./regular-train";

// Tuesday, 1 December 2026, Berlin (CET, UTC+1). Minutes count from Berlin midnight.
const MIDNIGHT = Date.parse("2026-12-01T00:00:00+01:00");
const at = (minutes: number) => new Date(MIDNIGHT + minutes * 60_000).toISOString();
const clock = (hh: number, mm: number) => hh * 60 + mm;
const NOW = MIDNIGHT + clock(6, 58) * 60_000;
const BOTH = ["walk", "bike"] as const;

/** One-train connection: planned departure (minutes), delay, ride time; walk 11 min, bike 6 min before the train. */
function conn(line: string, planned: number, delay = 0, ride = 29, extraLeg?: string): CommuteSuggestion {
  const departure = planned + delay;
  const arrival = departure + ride + (extraLeg ? 10 : 0);
  const legs = [
    { lineName: line, departure: at(departure), plannedDeparture: at(planned), delay, arrival: at(departure + ride) },
    ...(extraLeg ? [{ lineName: extraLeg, departure: at(departure + ride + 2), plannedDeparture: at(departure + ride + 2), delay: 0, arrival: at(arrival) }] : []),
  ];
  return {
    journey: {
      origin: "Lindenau",
      destination: "Hafenstadt",
      departure: at(departure),
      arrival: at(arrival),
      delay,
      plannedDeparture: at(planned),
      plannedArrival: at(planned + ride),
      lineName: line,
      legs,
    },
    walkTimeMinutes: 10,
    bikeTimeMinutes: 5,
    leaveHomeWalkTime: at(departure - 11),
    leaveHomeBikeTime: at(departure - 6),
    arriveWalkMinutes: 7,
    arriveBikeMinutes: 3,
    arriveWalkTime: at(arrival + 7),
    arriveBikeTime: at(arrival + 3),
    finalDestinationType: "work",
  };
}

const RE7: RegularTrain = { lineName: "RE 7", departure: "07:12", days: [1, 2, 3, 4, 5] };

test("berlinWeekday counts Monday as 1 and Sunday as 7, in Berlin time", () => {
  assert.equal(berlinWeekday(NOW), 2);
  assert.equal(berlinWeekday(Date.parse("2026-12-06T12:00:00Z")), 7);
  // 23:30 UTC on Sunday is already Monday in Berlin.
  assert.equal(berlinWeekday(Date.parse("2026-12-06T23:30:00Z")), 1);
});

test("regularTrainFor keeps the first train's line and planned Berlin departure, not the delayed one", () => {
  assert.deepEqual(regularTrainFor(conn("RE 7", clock(7, 12), 16), [5, 1, 3, 1]), { lineName: "RE 7", departure: "07:12", days: [1, 3, 5] });
  assert.deepEqual(normaliseDays([7, 0, 8, 2]), [2, 7]);
});

test("isRegular matches line, planned time and weekday", () => {
  assert.ok(isRegular(conn("RE 7", clock(7, 12), 9), RE7));
  assert.ok(!isRegular(conn("RB 48", clock(7, 12)), RE7));
  assert.ok(!isRegular(conn("RE 7", clock(7, 32)), RE7));
  assert.ok(!isRegular(conn("RE 7", clock(7, 12)), { ...RE7, days: [1, 3] }));
  assert.ok(!isRegular(conn("RE 7", clock(7, 12)), undefined));
});

test("regularDepartureOn is today's planned departure, across DST", () => {
  assert.equal(regularDepartureOn(RE7, NOW), "2026-12-01T06:12:00.000Z");
  assert.equal(regularDepartureOn(RE7, Date.parse("2026-07-01T04:00:00Z")), "2026-07-01T05:12:00.000Z");
});

test("resolveRegular: on time, it is active and not late", () => {
  const regular = conn("RE 7", clock(7, 12));
  const result = resolveRegular([conn("RB 48", clock(7, 2)), regular, conn("RB 48", clock(7, 22))], RE7, [...BOTH], NOW);
  assert.deepEqual(result, { state: "active", suggestion: regular, delayMinutes: 0, late: false });
});

test("resolveRegular: a late regular train with an earlier train leaving at its time suggests that one", () => {
  const regular = conn("RE 7", clock(7, 12), 16);
  const earlier = conn("RE 7", clock(6, 52), 19); // leaves 07:11, arrives 07:40 instead of 07:57
  const list = [earlier, conn("RB 48", clock(7, 2), 17, 36), regular, conn("RB 48", clock(7, 22), 12, 36)];
  const result = resolveRegular(list, RE7, [...BOTH], NOW);
  assert.equal(result.state, "active");
  if (result.state !== "active") return;
  assert.equal(result.late, true);
  assert.equal(result.delayMinutes, 16);
  assert.equal(result.better, earlier);
  assert.equal(gainMinutes(regular, earlier), 17);
});

test("resolveRegular: no suggestion below the threshold, outside the window, or without a real gain", () => {
  const earlier = conn("RE 7", clock(6, 52), 19);
  // +4 is below the default +5.
  const mild = resolveRegular([earlier, conn("RE 7", clock(7, 12), 4)], RE7, [...BOTH], NOW);
  assert.ok(mild.state === "active" && !mild.late && !mild.better);
  // With a +3 threshold the same delay counts, but the earlier train (07:11) would have to arrive 3 min earlier.
  const low = resolveRegular([earlier, conn("RE 7", clock(7, 12), 4)], RE7, [...BOTH], NOW, { thresholdSeconds: 180 });
  assert.ok(low.state === "active" && low.late);
  assert.equal(low.state === "active" && low.better, earlier);
  // A train leaving 07:19 is outside ±5 but inside ±10.
  const late = conn("RE 7", clock(7, 12), 20);
  const rb = conn("RB 48", clock(7, 2), 17, 20);
  assert.ok(!(resolveRegular([rb, late], RE7, [...BOTH], NOW) as { better?: unknown }).better);
  assert.equal((resolveRegular([rb, late], RE7, [...BOTH], NOW, { windowSeconds: 600 }) as { better?: unknown }).better, rb);
  // Leaving at the usual time but arriving only 2 min earlier is not better.
  const close = conn("RB 48", clock(7, 10), 0, 45);
  assert.ok(!(resolveRegular([close, conn("RE 7", clock(7, 12), 10, 35)], RE7, [...BOTH], NOW) as { better?: unknown }).better);
});

test("resolveRegular: missing from a load that reached past it means cancelled, with the first arrival as fallback", () => {
  const slow = conn("RE 7", clock(7, 32), 0, 29); // arrives 08:01
  const fast = conn("RB 48", clock(7, 22), 0, 36); // arrives 07:58
  assert.deepEqual(resolveRegular([conn("RB 48", clock(7, 2)), slow, fast], RE7, [...BOTH], NOW), { state: "cancelled", fallback: fast });
});

test("resolveRegular: a load that stops before it says nothing; after its time or on other days it is off", () => {
  assert.deepEqual(resolveRegular([conn("RB 48", clock(7, 2))], RE7, [...BOTH], NOW), { state: "unknown" });
  const later = NOW + 20 * 60_000; // 07:18, train not listed any more
  assert.deepEqual(resolveRegular([conn("RB 48", clock(7, 32))], RE7, [...BOTH], later), { state: "off" });
  assert.deepEqual(resolveRegular([conn("RE 7", clock(7, 12))], { ...RE7, days: [6, 7] }, [...BOTH], NOW), { state: "off" });
  assert.deepEqual(resolveRegular([], undefined, [...BOTH], NOW), { state: "none" });
});

test("resolveRegular: listed but out of reach is en route until it arrives; the earliest arrival stands for it", () => {
  const regular = conn("RE 7", clock(7, 12));
  const leftNow = NOW + 12 * 60_000; // 07:10, bike leave was 07:06
  assert.deepEqual(resolveRegular([regular], RE7, [...BOTH], leftNow), { state: "enroute", suggestion: regular });
  // Arrives 07:41.
  assert.deepEqual(resolveRegular([regular], RE7, [...BOTH], MIDNIGHT + clock(7, 41) * 60_000), { state: "off" });
  const viaTransfer = conn("RE 7", clock(7, 12), 0, 20, "S 3"); // arrives 07:42
  const direct = conn("RE 7", clock(7, 12), 0, 35); // arrives 07:47
  const result = resolveRegular([direct, viaTransfer], RE7, [...BOTH], NOW);
  assert.equal(result.state === "active" && result.suggestion, viaTransfer);
});

test("shouldCentre from 60 min before the regular departure while it is active", () => {
  const active = resolveRegular([conn("RE 7", clock(7, 12))], RE7, [...BOTH], NOW);
  assert.ok(shouldCentre(active, RE7, NOW));
  const early = MIDNIGHT + clock(6, 0) * 60_000;
  assert.ok(!shouldCentre(resolveRegular([conn("RE 7", clock(7, 12))], RE7, [...BOTH], early), RE7, early));
  assert.ok(!shouldCentre({ state: "cancelled" }, RE7, NOW));
});

test("centredSlice keeps the index in the middle and clamps at both ends", () => {
  const list = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  assert.deepEqual(centredSlice(list, 5, 5), [3, 4, 5, 6, 7]);
  assert.deepEqual(centredSlice(list, 1, 5), [0, 1, 2, 3, 4]);
  assert.deepEqual(centredSlice(list, 9, 4), [6, 7, 8, 9]);
  assert.deepEqual(centredSlice(list.slice(0, 3), 2, 5), [0, 1, 2]);
});

test("a regular train missing on three days is reported as no longer running; seeing it resets", () => {
  const cancelled = { state: "cancelled" } as const;
  const day = (n: number) => NOW + n * 24 * 60 * 60_000;
  let status = recordRegular(undefined, RE7, cancelled, day(0));
  status = recordRegular(status, RE7, cancelled, day(0)); // same day counts once
  status = recordRegular(status, RE7, cancelled, day(1));
  assert.ok(!noLongerRuns(status, RE7));
  status = recordRegular(status, RE7, cancelled, day(2));
  assert.ok(noLongerRuns(status, RE7));
  // Another regular train starts afresh.
  assert.ok(!noLongerRuns(status, { ...RE7, departure: "07:32" }));
  status = recordRegular(status, RE7, resolveRegular([conn("RE 7", clock(7, 12))], RE7, [...BOTH], NOW), day(3));
  assert.deepEqual(status.missing, []);
});
