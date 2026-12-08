import test from "node:test";
import assert from "node:assert/strict";
import type { CommuteSuggestion } from "@shared/routes";
import { cardTone, toneReasonText, transferAlert } from "./card-tone";

const NOW = Date.parse("2026-04-10T07:00:00.000Z");
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const THRESHOLD = { thresholdSeconds: 300 };

/**
 * Two legs: the first leaves at minute 10 (+`delay`) and arrives at 30 (+`arrivalDelay`); the second leaves at
 * 30 + `plannedTransfer` (+`secondDelay`).
 */
function trip(options: { delay?: number; arrivalDelay?: number; plannedTransfer?: number; secondDelay?: number } = {}): CommuteSuggestion {
  const { delay = 0, plannedTransfer = 8, secondDelay = 0 } = options;
  const arrivalDelay = options.arrivalDelay ?? delay;
  const secondPlanned = at(30 + plannedTransfer);
  return {
    journey: {
      origin: "A",
      destination: "C",
      departure: at(10 + delay),
      arrival: at(60 + secondDelay),
      delay: delay || null,
      plannedDeparture: at(10),
      plannedArrival: at(60),
      lineName: "RE 7",
      legs: [
        { lineName: "RE 7", departure: at(10 + delay), plannedDeparture: at(10), delay: delay || null, arrival: at(30 + arrivalDelay), plannedArrival: at(30) },
        { lineName: "S 3", departure: at(30 + plannedTransfer + secondDelay), plannedDeparture: secondPlanned, delay: secondDelay || null },
      ],
    },
    walkTimeMinutes: 20,
    bikeTimeMinutes: 8,
    leaveHomeWalkTime: at(-10 + delay),
    leaveHomeBikeTime: at(2 + delay),
    arriveWalkMinutes: 12,
    arriveBikeMinutes: 5,
    arriveWalkTime: at(72),
    arriveBikeTime: at(65),
    finalDestinationType: "work",
  };
}

test("each role has its own colour while all is well", () => {
  assert.equal(cardTone(trip(), "next", THRESHOLD).tone, "plain");
  assert.equal(cardTone(trip(), "pinned", THRESHOLD).tone, "pinned");
  assert.equal(cardTone(trip(), "regular", THRESHOLD).tone, "regular");
  assert.equal(cardTone(trip(), "standIn", THRESHOLD).tone, "late");
});

test("a delay at or beyond the threshold turns your own connections orange, not the next one", () => {
  assert.equal(cardTone(trip({ delay: 4, arrivalDelay: 0 }), "regular", THRESHOLD).tone, "regular");
  assert.deepEqual(cardTone(trip({ delay: 5, arrivalDelay: 0 }), "regular", THRESHOLD), { tone: "late", reason: { kind: "delay", minutes: 5 } });
  assert.equal(cardTone(trip({ delay: 8, arrivalDelay: 0 }), "pinned", THRESHOLD).tone, "late");
  assert.equal(cardTone(trip({ delay: 8, arrivalDelay: 0 }), "next", THRESHOLD).tone, "plain");
});

test("a transfer that shrank to tight is orange, to at risk red, for every card", () => {
  assert.equal(transferAlert(trip({ arrivalDelay: 4 })), "tight");
  assert.equal(cardTone(trip({ arrivalDelay: 4 }), "next", THRESHOLD).tone, "late");
  assert.equal(transferAlert(trip({ arrivalDelay: 7 })), "risk");
  assert.deepEqual(cardTone(trip({ arrivalDelay: 7 }), "regular", THRESHOLD), { tone: "risk", reason: { kind: "transfer", status: "risk" } });
  // At risk outranks a stand-in and a delay.
  assert.equal(cardTone(trip({ delay: 9, arrivalDelay: 7 }), "standIn", THRESHOLD).tone, "risk");
});

test("a transfer planned short is how the connection always is, not an alert", () => {
  assert.equal(transferAlert(trip({ plannedTransfer: 3 })), "ok");
  assert.equal(cardTone(trip({ plannedTransfer: 3 }), "pinned", THRESHOLD).tone, "pinned");
  // A late second train makes the transfer longer: nothing to flag.
  assert.equal(transferAlert(trip({ arrivalDelay: 4, secondDelay: 4 })), "ok");
});

test("transfers behind you no longer count", () => {
  assert.equal(cardTone(trip({ arrivalDelay: 7 }), "regular", { ...THRESHOLD, fromLeg: 2 }).tone, "regular");
});

test("the reason reads as a few words; a stand-in has none", () => {
  assert.equal(toneReasonText({ kind: "delay", minutes: 8 }, "de"), "8 Min später");
  assert.equal(toneReasonText({ kind: "transfer", status: "tight" }, "de"), "Umstieg knapp");
  assert.equal(toneReasonText({ kind: "transfer", status: "risk" }, "en"), "Connection at risk");
  assert.equal(toneReasonText({ kind: "standIn" }, "de"), undefined);
  assert.equal(toneReasonText(undefined, "de"), undefined);
});
