import test from "node:test";
import assert from "node:assert/strict";
import type { CommuteSuggestion } from "@shared/routes";
import { journeyPhase, shouldFollow } from "./en-route";

const BASE = Date.parse("2026-12-01T07:00:00Z");
const at = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();
const NOW = (minutes: number) => BASE + minutes * 60_000;
const BOTH = ["walk", "bike"] as const;

/** Leave on foot at 0 (bike at 5), first train 10–30, transfer, second train 36–50. */
function twoLegs(options: { secondArrival?: boolean } = {}): CommuteSuggestion {
  return {
    journey: {
      origin: "A",
      destination: "C",
      departure: at(10),
      arrival: at(50),
      delay: 0,
      plannedDeparture: at(10),
      plannedArrival: at(50),
      lineName: "RE 7",
      legs: [
        { lineName: "RE 7", departure: at(10), plannedDeparture: at(10), delay: 0, platform: "3", arrival: at(30), destination: "B" },
        { lineName: "S 3", departure: at(36), plannedDeparture: at(36), delay: 0, platform: "5", ...(options.secondArrival === false ? {} : { arrival: at(50) }), origin: "B" },
      ],
    },
    walkTimeMinutes: 10,
    bikeTimeMinutes: 5,
    leaveHomeWalkTime: at(0),
    leaveHomeBikeTime: at(5),
    arriveWalkMinutes: 5,
    arriveBikeMinutes: 2,
    arriveWalkTime: at(55),
    arriveBikeTime: at(52),
    finalDestinationType: "work",
  };
}

test("before the leave time has passed (hurrying included) the leave countdown applies", () => {
  assert.deepEqual(journeyPhase(twoLegs(), [...BOTH], NOW(-5)), { kind: "before" });
  // Bike leave 5, 5 min routing: hurrying works for 30 s.
  assert.deepEqual(journeyPhase(twoLegs(), [...BOTH], NOW(5.4)), { kind: "before" });
});

test("after leaving: waiting for the train, riding with the transfer ahead, changing, last leg, arrived", () => {
  const s = twoLegs();
  assert.deepEqual(journeyPhase(s, ["walk"], NOW(3)), { kind: "board", legIndex: 0, at: at(10) });
  assert.deepEqual(journeyPhase(s, [...BOTH], NOW(12)), {
    kind: "ride",
    legIndex: 0,
    at: at(30),
    next: { legIndex: 1, at: at(36), minutes: 6, status: "ok" },
  });
  assert.deepEqual(journeyPhase(s, [...BOTH], NOW(32)), { kind: "board", legIndex: 1, at: at(36) });
  assert.deepEqual(journeyPhase(s, [...BOTH], NOW(40)), { kind: "ride", legIndex: 1, at: at(50) });
  assert.deepEqual(journeyPhase(s, [...BOTH], NOW(50)), { kind: "arrived" });
});

test("a last leg without its own arrival runs until the connection arrives", () => {
  assert.deepEqual(journeyPhase(twoLegs({ secondArrival: false }), [...BOTH], NOW(40)), { kind: "ride", legIndex: 1, at: at(50) });
});

test("following starts 10 min before the planned departure and gives up after 4 h", () => {
  assert.equal(shouldFollow(at(10), NOW(-1)), false);
  assert.equal(shouldFollow(at(10), NOW(0)), true);
  assert.equal(shouldFollow(at(10), NOW(10 + 239)), true);
  assert.equal(shouldFollow(at(10), NOW(10 + 240)), false);
  assert.equal(shouldFollow(undefined, NOW(0)), false);
});
