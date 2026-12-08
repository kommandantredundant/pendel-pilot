import type { CommuteSuggestion } from "@shared/routes";
import { transferStatus, type TransferStatus } from "./plan";
import { t, type Language } from "./i18n";

/**
 * The frame colour of a connection card. The frame says only two things: whose connection it is and whether it is
 * disrupted. How urgent leaving is shows in the countdown alone.
 *
 * - `plain`: nothing special
 * - `pinned`: a remembered connection, all fine (blue)
 * - `regular`: the regular train, all fine (violet)
 * - `late`: disrupted but still possible: late beyond the threshold, a transfer that got tight, or a stand-in for a
 *   cancelled regular train (orange)
 * - `risk`: probably no longer works as planned: a transfer at risk (red)
 * - `better`: better than your plan: a faster train instead of the late regular one (green)
 */
export type CardTone = "plain" | "pinned" | "regular" | "late" | "risk" | "better";

/** Why a card is `late` or `risk`, for the title. */
export type ToneReason = { kind: "delay"; minutes: number } | { kind: "transfer"; status: Exclude<TransferStatus, "ok"> } | { kind: "standIn" };

/** What a card stands for: just the next connection, a remembered one, the regular train, or its stand-in today. */
export type CardRole = "next" | "pinned" | "regular" | "standIn";

const RANK: Record<TransferStatus, number> = { ok: 0, tight: 1, risk: 2 };
const ms = (iso: string) => Date.parse(iso);

/** Delay of the first train in minutes (never negative). */
export function delayMinutes(suggestion: CommuteSuggestion): number {
  return Math.max(0, suggestion.journey.legs[0]?.delay ?? suggestion.journey.delay ?? 0);
}

/**
 * The worst transfer from leg `fromLeg` on that real-time data made worse than planned. A transfer planned short is
 * how the connection always is; only one that shrank is a change worth flagging.
 */
export function transferAlert(suggestion: CommuteSuggestion, fromLeg = 1): TransferStatus {
  const { legs } = suggestion.journey;
  let worst: TransferStatus = "ok";
  for (let i = Math.max(1, fromLeg); i < legs.length; i++) {
    const before = legs[i - 1];
    const after = legs[i];
    if (!before.arrival) continue;
    const now = transferStatus(Math.floor((ms(after.departure) - ms(before.arrival)) / 60_000));
    const plannedArrival = before.plannedArrival ?? before.arrival;
    const planned = transferStatus(Math.floor((ms(after.plannedDeparture) - ms(plannedArrival)) / 60_000));
    if (RANK[now] > RANK[planned] && RANK[now] > RANK[worst]) worst = now;
  }
  return worst;
}

/**
 * Frame colour of a card. Transfers count for every card; a delay only for your own connections (there is no "usual"
 * to measure the next connection against). `fromLeg` skips transfers already behind you while en route.
 */
export function cardTone(
  suggestion: CommuteSuggestion,
  role: CardRole,
  { thresholdSeconds, fromLeg = 1 }: { thresholdSeconds: number; fromLeg?: number }
): { tone: CardTone; reason?: ToneReason } {
  const transfer = transferAlert(suggestion, fromLeg);
  if (transfer === "risk") return { tone: "risk", reason: { kind: "transfer", status: "risk" } };
  if (role === "standIn") return { tone: "late", reason: { kind: "standIn" } };
  if (role !== "next") {
    const minutes = delayMinutes(suggestion);
    if (minutes * 60 >= thresholdSeconds) return { tone: "late", reason: { kind: "delay", minutes } };
  }
  if (transfer === "tight") return { tone: "late", reason: { kind: "transfer", status: "tight" } };
  return { tone: role === "pinned" ? "pinned" : role === "regular" ? "regular" : "plain" };
}

/** Why a card is orange or red, in a few words ("8 min late", "Tight transfer"); none for a stand-in, whose title says so. */
export function toneReasonText(reason: ToneReason | undefined, language: Language): string | undefined {
  if (!reason || reason.kind === "standIn") return undefined;
  if (reason.kind === "delay") return t("tone.delay", language).replace("{minutes}", String(reason.minutes));
  return t(`tone.transfer.${reason.status}`, language);
}

/** Border and ring of a card. */
export const TONE_FRAME: Record<CardTone, string> = {
  plain: "border-border/70",
  pinned: "border-primary/70 ring-1 ring-primary/40",
  regular: "border-regular/70 ring-1 ring-regular/40",
  late: "border-late/70 ring-1 ring-late/40",
  risk: "border-hurry/70 ring-1 ring-hurry/40",
  better: "border-success/70 ring-1 ring-success/40",
};

/** Title and icon colour of a card, matching its frame. */
export const TONE_TEXT: Record<CardTone, string> = {
  plain: "text-muted-foreground",
  pinned: "text-primary",
  regular: "text-regular",
  late: "text-late",
  risk: "text-hurry",
  better: "text-success",
};

/** A table row drawn with the frame of the card it stands for (outline inside, so the row height stays the same). */
export const TONE_ROW: Record<CardTone, string> = {
  plain: "",
  pinned: "bg-primary-tint outline-solid outline-2 -outline-offset-2 outline-primary/70",
  regular: "bg-regular-tint outline-solid outline-2 -outline-offset-2 outline-regular/70",
  late: "bg-late/10 outline-solid outline-2 -outline-offset-2 outline-late/70",
  risk: "bg-hurry/10 outline-solid outline-2 -outline-offset-2 outline-hurry/70",
  better: "bg-success/10 outline-solid outline-2 -outline-offset-2 outline-success/70",
};
