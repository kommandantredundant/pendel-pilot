import type { CommuteSuggestion } from "@shared/routes";
import type { TravelMode } from "./glance";
import { reachableBy, transferStatus, type TransferStatus } from "./plan";

/**
 * Following a connection once you are on your way: a remembered or usual connection stays in Glance from its leave
 * time until it arrives, showing the next step instead of a leave countdown.
 */

/** Glance starts loading a followed connection from its planned departure this long before it leaves. */
export const FOLLOW_FROM_MINUTES = 10;
/** A followed connection is given up this long after its planned departure, whatever the data says. */
export const FOLLOW_MAX_MINUTES = 4 * 60;

export type JourneyPhase =
  /** Still before leaving: the usual leave countdown applies. */
  | { kind: "before" }
  /** Waiting for leg `legIndex` to leave (at the first station, or at a transfer). `at`: its departure. */
  | { kind: "board"; legIndex: number; at: string }
  /**
   * On leg `legIndex` until `at`. `next` is the transfer after it: the next leg, its departure and the minutes in
   * between; none on the last leg.
   */
  | { kind: "ride"; legIndex: number; at: string; next?: { legIndex: number; at: string; minutes: number; status: TransferStatus } }
  /** Arrived at the destination station. */
  | { kind: "arrived" };

const ms = (iso: string) => Date.parse(iso);

/** Where you are on a connection at `now`, from its (real-time) leg times. */
export function journeyPhase(suggestion: CommuteSuggestion, modes: TravelMode[], now: number): JourneyPhase {
  if (reachableBy(suggestion, modes, now)) return { kind: "before" };
  const { legs, arrival } = suggestion.journey;
  if (now >= ms(arrival)) return { kind: "arrived" };
  if (legs.length === 0) return { kind: "ride", legIndex: 0, at: arrival };

  for (let index = 0; index < legs.length; index++) {
    const leg = legs[index];
    if (now < ms(leg.departure)) return { kind: "board", legIndex: index, at: leg.departure };
    const last = index === legs.length - 1;
    // Without its own arrival a leg runs until the next one leaves (or the connection arrives).
    const end = leg.arrival ?? (last ? arrival : legs[index + 1].departure);
    if (now < ms(end)) {
      if (last) return { kind: "ride", legIndex: index, at: end };
      const following = legs[index + 1];
      const minutes = Math.floor((ms(following.departure) - ms(end)) / 60_000);
      return { kind: "ride", legIndex: index, at: end, next: { legIndex: index + 1, at: following.departure, minutes, status: transferStatus(minutes) } };
    }
  }
  return { kind: "arrived" };
}

/** Whether a connection with this planned departure is worth loading for following at `now`. */
export function shouldFollow(plannedDeparture: string | undefined, now: number): boolean {
  if (!plannedDeparture) return false;
  const planned = ms(plannedDeparture);
  return now >= planned - FOLLOW_FROM_MINUTES * 60_000 && now < planned + FOLLOW_MAX_MINUTES * 60_000;
}
