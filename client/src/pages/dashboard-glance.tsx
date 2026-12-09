import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { AlertTriangle, ArrowRight, Bike, Bookmark, CalendarClock, ChevronRight, Footprints, RefreshCw } from "lucide-react";
import type { CommuteSuggestion } from "@shared/routes";
import { useFollowJourneys, useJourneysWithRefresh } from "@/hooks/use-transport";
import { useSettings } from "@/hooks/use-settings";
import { rememberedDeparture, useGlancePin } from "@/hooks/use-glance-pin";
import { latest, regularThrough, useRegularDismissed, useRegularResolution, useRegularTrains } from "@/hooks/use-regular-train";
import { fill, RegularHint, trainLabel, useRegularDialog } from "@/components/regular-train";
import { Button } from "@/components/ui/button";
import { isActiveOn, isRegular, regularDepartureOn } from "@/lib/regular-train";
import { journeyPhase, shouldFollow, type JourneyPhase } from "@/lib/en-route";
import { mergeSuggestions } from "@/lib/plan";
import { useLongPress } from "@/hooks/use-long-press";
import { ErrorDisplay } from "@/components/error-display";
import { DepartureTime, LinePill } from "@/components/journey-card";
import { cn } from "@/components/layout";
import { Skeleton } from "@/components/ui/skeleton";
import { useLanguage } from "@/lib/language-context";
import { t } from "@/lib/i18n";
import {
  arriveTime,
  countedModes,
  leaveTime,
  lineSummary,
  minutesOverdue,
  minutesUntil,
  modeStatus,
  otherMode,
  selectGlance,
  TRAVEL_MODES,
  urgencyFor,
  type ModePreference,
  type TravelMode,
  type Urgency,
} from "@/lib/glance";
import { lossIsRecent, pinDeparture, pinKey, resolvePin } from "@/lib/glance-pin";
import { cardTone, toneReasonText, TONE_FRAME, TONE_ROW, TONE_TEXT, type CardRole, type CardTone, type ToneReason } from "@/lib/card-tone";

const URGENCY_CLASS: Record<Urgency, string> = {
  relaxed: "text-foreground",
  soon: "text-soon",
  now: "text-hurry",
};

/** Re-render on a short interval so countdowns stay current between data refreshes. */
function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const ModeIcon = ({ mode, className }: { mode: TravelMode; className?: string }) =>
  mode === "walk" ? <Footprints className={className} aria-hidden /> : <Bike className={className} aria-hidden />;

/**
 * Glance: a one-handed "do I need to hurry?" view. Always plans for now; the countdown follows the
 * mode preferred for this direction (or shows both when spontaneous), and controls sit in the thumb zone.
 */
export function DashboardGlance({ destination }: { destination: "work" | "home" }) {
  const { language } = useLanguage();
  const { data: settings } = useSettings();
  // Every load reaches the remembered connection and today's regular train, so both are part of what Glance loads.
  const { data: journeys, isLoading, isError, error, refresh, lastUpdated } = useJourneysWithRefresh(
    destination,
    "now",
    "arrival",
    "",
    () => latest(rememberedDeparture(destination), regularThrough(destination))
  );
  const now = useNow();
  const remembered = useGlancePin(destination);

  const preference: ModePreference =
    (destination === "work" ? settings?.stationModeFromHome : settings?.stationModeFromWork) ?? "both";
  const modes = countedModes(preference);

  // Following: the remembered connection, else today's usual connection, stays until it arrives. From shortly before
  // it leaves, it is also loaded from its own departure, since a load from now no longer lists a train that has left.
  const regularTrains = useRegularTrains();
  const regularTrain = regularTrains.train(destination);
  const notOnIt = useRegularDismissed(destination, now);
  const pinDep = remembered.current ? pinDeparture(remembered.current) : undefined;
  const regularDep =
    regularTrain && isActiveOn(regularTrain, now) && !notOnIt.dismissed ? regularDepartureOn(regularTrain, now) : undefined;
  const followDep = pinDep ?? regularDep;
  const [arrivedFor, setArrivedFor] = useState<string>();
  const followEnabled = shouldFollow(followDep, now) && followDep !== arrivedFor;
  const follow = useFollowJourneys(destination, followDep, followEnabled);
  const followed = followEnabled ? follow.data : undefined;
  const all = journeys && followed ? mergeSuggestions(journeys, followed) : journeys;

  // Only judge the remembered connection on loaded data; on an error it is kept.
  const resolution =
    all && !isError ? resolvePin(all, remembered.current, preference, now, { departedLoaded: !!followed }) : undefined;
  const regular = useRegularResolution(destination, isError ? undefined : all, modes, now);
  const regularDialog = useRegularDialog(destination);

  // A remembered connection that broke (no longer listed) is dropped with a hint; one that arrived, silently.
  const pinOver = resolution?.state === "lost" ? "lost" : resolution?.state === "done" ? "done" : undefined;
  useEffect(() => {
    if (!pinOver || !remembered.current) return;
    remembered.markLost(pinOver === "lost" && lossIsRecent(remembered.current, Date.now()));
  }, [pinOver, remembered]);
  // The usual connection has arrived: stop loading it from its departure.
  const regularOver = !pinDep && regular.resolution.state === "off" && !!followed;
  useEffect(() => {
    if (regularOver && followDep) setArrivedFor(followDep);
  }, [regularOver, followDep]);

  if (!settings) return null;
  // The list and "next" come from the load from now only; trains that have left are not part of it.
  const selection = journeys ? selectGlance(journeys, preference, now) : undefined;
  const pinned =
    resolution?.state === "active" || resolution?.state === "enroute" ? resolution.suggestion : undefined;
  const regularEnroute =
    regular.resolution.state === "enroute" && !notOnIt.dismissed ? regular.resolution.suggestion : undefined;
  // The usual connection leads while it can be made and, once you are on your way, until it arrives; if it does not
  // run today, the connection arriving first takes over. A remembered connection (e.g. "Take this one") comes first.
  const regularHero =
    regular.resolution.state === "active"
      ? regular.resolution.suggestion
      : regularEnroute ??
        (regular.resolution.state === "cancelled" ? regular.resolution.fallback : undefined);
  const hero = pinned ?? regularHero ?? selection?.next;
  const enroute = pinned ? resolution?.state === "enroute" : !!regularEnroute && hero === regularEnroute;
  // Taken another connection while the regular train runs: say how the regular train is doing and offer the way back.
  const regularActive = regular.resolution.state === "active" ? regular.resolution : undefined;
  const showBack = !!pinned && !!regularActive && pinKey(regularActive.suggestion) !== pinKey(pinned);
  const heroKind: CardRole = pinned
    ? "pinned"
    : hero && hero === regularHero
      ? regular.resolution.state === "cancelled" ? "standIn" : "regular"
      : "next";
  const heroPhase = hero && enroute ? journeyPhase(hero, modes, now) : undefined;
  // While en route, transfers already behind you no longer count.
  const fromLeg = heroPhase && (heroPhase.kind === "board" || heroPhase.kind === "ride") ? heroPhase.legIndex + 1 : 1;
  const heroTone = hero ? cardTone(hero, heroKind, { thresholdSeconds: regularTrains.thresholdSeconds, fromLeg }) : undefined;
  const arrivalMode: TravelMode = preference === "both" ? "bike" : preference;
  const arrivalOf = (suggestion: CommuteSuggestion) => format(parseISO(arriveTime(suggestion, arrivalMode)), "HH:mm");
  // The list stays exactly as it is when a connection is remembered (no rows moving or appearing);
  // the remembered row is only highlighted.
  const later = selection?.later ?? [];
  const pinnedKey = pinned ? pinKey(pinned) : undefined;
  const toggle = (suggestion: CommuteSuggestion) =>
    pinKey(suggestion) === pinnedKey ? remembered.unpin() : remembered.pin(suggestion);
  const refreshAll = () => {
    refresh();
    if (followEnabled) follow.refetch();
  };
  // While following, the next connection you can still make, in case you are not on the followed one.
  const nextUp = enroute && selection?.next && hero && pinKey(selection.next) !== pinKey(hero) ? selection.next : undefined;

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold flex items-center justify-center gap-1.5 flex-wrap text-center">
        <span className="sr-only">{t(destination === "work" ? 'dashboard.work.title' : 'dashboard.home.title', language)}:</span>
        <span>{destination === "work" ? settings.homeStationName : settings.workStationName}</span>
        <ArrowRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span>{destination === "work" ? settings.workStationName : settings.homeStationName}</span>
      </p>

      {isError && <ErrorDisplay error={error} language={language} showFixAction={true} />}

      {remembered.lostHintVisible(now) && (
        <p role="status" className="rounded-xl bg-late/10 border border-late/40 px-4 py-2.5 text-sm font-semibold text-late text-center flex items-center justify-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
          {t('glance.pin.lost', language)}
        </p>
      )}

      {isLoading ? (
        <Skeleton className="h-72 w-full rounded-2xl bg-card border border-border/70" />
      ) : hero && enroute ? (
        <EnRouteCard
          suggestion={hero}
          phase={heroPhase ?? journeyPhase(hero, modes, now)}
          now={now}
          kind={heroKind}
          tone={heroTone?.tone ?? "plain"}
          pinned={!!pinned}
          arrival={arrivalOf(hero)}
          onToggle={() => toggle(hero)}
        />
      ) : hero ? (
        <HeroCard
          suggestion={hero}
          preference={preference}
          now={now}
          kind={heroKind}
          tone={heroTone?.tone ?? "plain"}
          reason={heroTone?.reason}
          pinned={!!pinned}
          onToggle={() => toggle(hero)}
          onRegular={heroKind === "pinned" || heroKind === "regular" ? () => regularDialog.openFor(hero) : undefined}
          regularLabel={isRegular(hero, regular.train) ? 'regular.edit' : 'regular.remember'}
        />
      ) : (
        !isError && (
          <div className="bg-card rounded-2xl border border-dashed border-border p-8 text-center text-muted-foreground">
            {t('glance.none', language)}
          </div>
        )
      )}

      {enroute && (
        <EnRouteEscape
          missed={!!pinned}
          next={nextUp}
          preference={preference}
          now={now}
          onHide={pinned ? remembered.unpin : notOnIt.dismiss}
        />
      )}

      {!pinned && (
        <RegularHint
          train={regular.train}
          resolution={regular.resolution}
          gone={regular.gone}
          arrivalOf={arrivalOf}
          onTake={remembered.pin}
          fallbackText="glance"
        />
      )}

      {showBack && regularActive && regular.train && (
        <div className="rounded-xl border border-dashed border-border bg-card px-4 py-2.5 flex items-center gap-3 text-sm">
          <CalendarClock className="w-4 h-4 text-regular shrink-0" aria-hidden />
          <span className="flex-1 min-w-0 text-foreground/90">
            {fill(t('regular.hint.taken', language), {
              train: trainLabel(regular.train),
              delay: regularActive.delayMinutes,
              arrival: arrivalOf(regularActive.suggestion),
            })}
          </span>
          <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => remembered.unpin()}>
            {t('regular.hint.back', language)}
          </Button>
        </div>
      )}

      {/* While following, the line above already names the next connection. */}
      {!enroute && selection?.alternative && preference !== "both" && (
        <AlternativeHint suggestion={selection.alternative} mode={otherMode(preference)} now={now} />
      )}

      {!!selection?.missedCount && (
        <p className="text-xs text-muted-foreground text-center">
          {t('glance.missed.count', language).replace('{count}', String(selection.missedCount))}
        </p>
      )}

      {!!later.length && (
        <LaterList
          suggestions={later}
          preference={preference}
          now={now}
          pinnedKey={pinnedKey}
          heroKey={hero && heroTone ? pinKey(hero) : undefined}
          heroTone={heroTone?.tone ?? "plain"}
          onToggle={toggle}
          isRegularRow={(suggestion) => isRegular(suggestion, regular.train)}
        />
      )}

      {/* Long press is invisible, so say it until something has been remembered once. */}
      {!remembered.used && !!hero && (
        <p className="text-xs text-muted-foreground text-center">{t('glance.pin.hint', language)}</p>
      )}

      {regularDialog.dialog}

      {/* Thumb zone: refresh sticks just above the bottom navigation and settles above the footer at the end. */}
      <div
        className="sticky z-40 flex justify-center pt-2 pointer-events-none"
        style={{ bottom: "calc(var(--bottom-nav-space) + 0.5rem)" }}
      >
        <button
          type="button"
          onClick={refreshAll}
          disabled={isLoading}
          className="pointer-events-auto flex items-center gap-2 rounded-full bg-card border border-border shadow-md px-4 h-10 text-xs text-muted-foreground"
        >
          <RefreshCw className={cn("w-4 h-4 text-primary", isLoading && "animate-spin")} aria-hidden />
          <span>
            {t('dashboard.refresh', language)}
            {lastUpdated ? ` · ${t('glance.updated', language)} ${format(lastUpdated, "HH:mm")}` : ""}
          </span>
        </button>
      </div>
    </div>
  );
}

/**
 * The big card once you are on your way: instead of a leave countdown, the next step on the connection (the train to
 * catch, the next transfer, or the arrival), with the trains and tracks below as usual.
 */
function EnRouteCard({
  suggestion,
  phase,
  now,
  kind,
  tone,
  pinned,
  arrival,
  onToggle,
}: {
  suggestion: CommuteSuggestion;
  phase: JourneyPhase;
  now: number;
  kind: CardRole;
  tone: CardTone;
  pinned: boolean;
  arrival: string;
  onToggle: () => void;
}) {
  const { language } = useLanguage();
  const { style: pressStyle, ...press } = useLongPress(onToggle);
  const legs = suggestion.journey.legs;
  const step =
    phase.kind === "board"
      ? { label: 'enroute.departs', at: phase.at }
      : phase.kind === "ride"
        ? { label: phase.next ? 'enroute.transfer' : 'enroute.arrive', at: phase.at }
        : { label: 'enroute.arrive', at: suggestion.journey.arrival };
  const minutes = Math.max(0, minutesUntil(step.at, now));
  const boardingNow = phase.kind === "board" && minutes === 0;

  return (
    <article
      {...press}
      style={pressStyle}
      className={cn(
        "bg-card rounded-2xl border shadow-xs px-5 py-5 text-center select-none",
        TONE_FRAME[tone]
      )}
    >
      <h2
        className={cn(
          "text-[11px] font-semibold uppercase tracking-wider flex items-center justify-center gap-1.5",
          TONE_TEXT[tone]
        )}
      >
        <RoleIcon kind={kind} pinned={pinned} />
        {t(HERO_TITLE[kind], language)} · {t('enroute.label', language)}
      </h2>

      <div className="mt-3 flex flex-col items-center">
        <p className="text-sm text-muted-foreground">{boardingNow ? t('enroute.departs.now', language) : t(step.label, language)}</p>
        {!boardingNow && (
          <p className="font-mono-numbers font-semibold tracking-tighter leading-none mt-1">
            <span className="text-6xl">{minutes}</span>
            <span className="text-xl ml-1.5">{t('journey.min', language)}</span>
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5 text-sm">
          {phase.kind === "board" && legs[phase.legIndex] && (
            <>
              <LinePill leg={legs[phase.legIndex]} platformLabel={t('journey.platform.short', language)} />
              <DepartureTime leg={legs[phase.legIndex]} onTimeLabel={t('journey.on-time', language)} />
            </>
          )}
          {phase.kind === "ride" && phase.next && legs[phase.next.legIndex] && (
            <>
              <span className="text-foreground/90">
                {fill(t('enroute.at', language), { station: legs[phase.legIndex]?.destination ?? legs[phase.next.legIndex].origin ?? "" })}
                {" · "}
                {t('enroute.continue', language)}
              </span>
              <LinePill leg={legs[phase.next.legIndex]} platformLabel={t('journey.platform.short', language)} />
              <DepartureTime leg={legs[phase.next.legIndex]} onTimeLabel={t('journey.on-time', language)} />
              <span
                className={cn(
                  "w-full font-medium",
                  phase.next.status === "risk" ? "text-hurry" : phase.next.status === "tight" ? "text-late" : "text-muted-foreground"
                )}
              >
                {fill(t('enroute.transferTime', language), { minutes: phase.next.minutes })}
              </span>
            </>
          )}
          {phase.kind === "ride" && !phase.next && (
            <span className="text-foreground/90">
              {suggestion.journey.destination} · <span className="font-mono-numbers">{format(parseISO(phase.at), "HH:mm")}</span>
            </span>
          )}
        </div>
      </div>

      <div className="mt-4 pt-4 border-t border-border/70 flex flex-wrap items-start justify-center gap-x-1 gap-y-2">
        {legs.map((leg, legIndex) => (
          <div key={legIndex} className="flex items-start gap-1">
            {legIndex > 0 && <ChevronRight className="w-3.5 h-3.5 mt-1 text-muted-foreground shrink-0" aria-hidden />}
            <div className="flex flex-col items-center gap-1">
              <LinePill leg={leg} platformLabel={t('journey.platform.short', language)} />
              <DepartureTime leg={leg} onTimeLabel={t('journey.on-time', language)} />
            </div>
          </div>
        ))}
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        {t('glance.arrive', language)} <span className="font-mono-numbers text-foreground/80">{arrival}</span>
      </p>
      <PinButton pinned={pinned} onToggle={onToggle} />
    </article>
  );
}

/** Below a followed connection: the way out if you are not on it, with the next connection you can still make. */
function EnRouteEscape({
  missed,
  next,
  preference,
  now,
  onHide,
}: {
  /** A remembered connection ("Missed it?") rather than the usual one ("Not on it today?"). */
  missed: boolean;
  next: CommuteSuggestion | undefined;
  preference: ModePreference;
  now: number;
  onHide: () => void;
}) {
  const { language } = useLanguage();
  const mode: TravelMode =
    preference !== "both" ? preference : next && modeStatus(next, "bike", now) !== "missed" ? "bike" : "walk";
  return (
    <div className="rounded-xl border border-dashed border-border bg-card px-4 py-2.5 flex items-center gap-3 text-sm">
      <span className="flex-1 min-w-0 text-foreground/90">
        <span className="font-medium">{t(missed ? 'enroute.missed' : 'enroute.notOnIt', language)}</span>
        {next && (
          <>
            {" "}
            {fill(t('enroute.next', language), {
              line: next.journey.legs[0]?.lineName ?? next.journey.lineName,
              time: format(parseISO(next.journey.departure), "HH:mm"),
              minutes: Math.max(0, minutesUntil(leaveTime(next, mode), now)),
            })}
          </>
        )}
      </span>
      <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={onHide}>
        {t('enroute.hide', language)}
      </Button>
    </div>
  );
}

const ModeLabel: Record<TravelMode, string> = { walk: 'glance.other.walk', bike: 'glance.other.bike' };

/** Countdown for one mode: big number while there is time, "+N min" in red while hurrying still works. */
function ModeCountdown({
  suggestion,
  mode,
  now,
  size,
}: {
  suggestion: CommuteSuggestion;
  mode: TravelMode;
  now: number;
  size: "lg" | "md";
}) {
  const { language } = useLanguage();
  const leave = leaveTime(suggestion, mode);
  const status = modeStatus(suggestion, mode, now);
  const minutes = minutesUntil(leave, now);
  const urgency = urgencyFor(minutes);
  const numberClass = size === "lg" ? "text-6xl" : "text-5xl";

  const label =
    status === "hurry" ? (
      <span className="text-hurry font-semibold flex items-center gap-1">
        <AlertTriangle className="w-3.5 h-3.5" aria-hidden />
        {t('glance.hurry', language)}
      </span>
    ) : size === "md" ? (
      t(ModeLabel[mode], language)
    ) : urgency === "now" ? (
      t('glance.go.now', language)
    ) : (
      t(`glance.leave.${mode}`, language)
    );

  return (
    <div className={cn("flex flex-col items-center", status === "missed" && "opacity-40")}>
      <p className="text-sm text-muted-foreground flex items-center justify-center gap-1.5">
        <ModeIcon mode={mode} className="w-4 h-4" />
        {label}
      </p>
      {status === "missed" ? (
        <p className={cn("font-mono-numbers font-semibold tracking-tighter leading-none mt-1 line-through", numberClass)}>
          {format(parseISO(leave), "HH:mm")}
        </p>
      ) : (
        <p
          className={cn(
            "font-mono-numbers font-semibold tracking-tighter leading-none mt-1",
            status === "hurry" ? "text-hurry" : URGENCY_CLASS[urgency]
          )}
        >
          <span className={numberClass}>{status === "hurry" ? `+${minutesOverdue(leave, now)}` : minutes}</span>
          <span className="text-xl ml-1.5">{t('journey.min', language)}</span>
        </p>
      )}
      <p className="mt-2 font-mono-numbers text-sm text-muted-foreground">
        {status === "missed"
          ? t(`glance.missed.${mode}`, language)
          : status === "hurry"
            ? `${format(parseISO(leave), "HH:mm")} · ${t('glance.over', language)}`
            : format(parseISO(leave), "HH:mm")}
      </p>
    </div>
  );
}

/** The non-preferred mode in one small line. */
function OtherModeLine({ suggestion, mode, now }: { suggestion: CommuteSuggestion; mode: TravelMode; now: number }) {
  const { language } = useLanguage();
  const leave = leaveTime(suggestion, mode);
  const status = modeStatus(suggestion, mode, now);
  return (
    <p className={cn("mt-2 text-xs flex items-center justify-center gap-1.5", status === "hurry" ? "text-hurry" : "text-muted-foreground")}>
      <ModeIcon mode={mode} className="w-3.5 h-3.5" />
      {status === "missed" ? (
        t(`glance.missed.${mode}`, language)
      ) : (
        <span>
          {t(ModeLabel[mode], language)}{" "}
          <span className={cn("font-mono-numbers", status === "hurry" ? "font-semibold" : "text-foreground/80")}>
            {format(parseISO(leave), "HH:mm")}
          </span>
          {" · "}
          {status === "hurry"
            ? `${t('glance.hurry.short', language)}, +${minutesOverdue(leave, now)} ${t('journey.min', language)}`
            : `${t('glance.in', language)} ${minutesUntil(leave, now)} ${t('journey.min', language)}`}
        </span>
      )}
    </p>
  );
}

/** Title of the big card by what it shows: a remembered connection, the regular train, its stand-in today, or the next one. */
const HERO_TITLE: Record<CardRole, string> = {
  pinned: 'glance.pinned',
  regular: 'regular.label',
  standIn: 'regular.instead',
  next: 'glance.next',
};

/** Bookmark for a remembered connection, calendar for the regular train and its stand-in. */
function RoleIcon({ kind, pinned }: { kind: CardRole; pinned: boolean }) {
  if (pinned) return <Bookmark className="w-3.5 h-3.5 fill-current" aria-hidden />;
  if (kind === "regular" || kind === "standIn") return <CalendarClock className="w-3.5 h-3.5" aria-hidden />;
  return null;
}

function HeroCard({
  suggestion,
  preference,
  now,
  kind,
  tone,
  reason,
  pinned,
  onToggle,
  onRegular,
  regularLabel,
}: {
  suggestion: CommuteSuggestion;
  preference: ModePreference;
  now: number;
  kind: CardRole;
  tone: CardTone;
  reason?: ToneReason;
  /** Remembered for this trip (also when it stands in for the regular train). */
  pinned: boolean;
  onToggle: () => void;
  /** Opens the regular-train dialog; only offered for a remembered connection or the regular train itself. */
  onRegular?: () => void;
  regularLabel: string;
}) {
  const { language } = useLanguage();
  const { style: pressStyle, ...press } = useLongPress(onToggle);
  const arrivalMode: TravelMode =
    preference !== "both" ? preference : modeStatus(suggestion, "bike", now) !== "missed" ? "bike" : "walk";

  return (
    <article
      {...press}
      style={pressStyle}
      className={cn(
        "bg-card rounded-2xl border shadow-xs px-5 py-5 text-center select-none",
        TONE_FRAME[tone]
      )}
    >
      <h2
        className={cn(
          "text-[11px] font-semibold uppercase tracking-wider flex items-center justify-center gap-1.5",
          TONE_TEXT[tone]
        )}
      >
        <RoleIcon kind={kind} pinned={pinned} />
        {t(HERO_TITLE[kind], language)}
        {toneReasonText(reason, language) && ` · ${toneReasonText(reason, language)}`}
      </h2>

      {preference === "both" ? (
        <div className="mt-3 grid grid-cols-2 divide-x divide-border/70">
          {TRAVEL_MODES.map((mode) => (
            <ModeCountdown key={mode} suggestion={suggestion} mode={mode} now={now} size="md" />
          ))}
        </div>
      ) : (
        <div className="mt-3">
          <ModeCountdown suggestion={suggestion} mode={preference} now={now} size="lg" />
          <OtherModeLine suggestion={suggestion} mode={otherMode(preference)} now={now} />
        </div>
      )}

      <div className="mt-4 pt-4 border-t border-border/70 flex flex-wrap items-start justify-center gap-x-1 gap-y-2">
        {suggestion.journey.legs.map((leg, legIndex) => (
          <div key={legIndex} className="flex items-start gap-1">
            {legIndex > 0 && <ChevronRight className="w-3.5 h-3.5 mt-1 text-muted-foreground shrink-0" aria-hidden />}
            <div className="flex flex-col items-center gap-1">
              <LinePill leg={leg} platformLabel={t('journey.platform.short', language)} />
              <DepartureTime leg={leg} onTimeLabel={t('journey.on-time', language)} />
            </div>
          </div>
        ))}
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        {t('glance.arrive', language)}{" "}
        <span className="font-mono-numbers text-foreground/80">{format(parseISO(arriveTime(suggestion, arrivalMode)), "HH:mm")}</span>
      </p>
      {onRegular && (
        <button
          type="button"
          onClick={onRegular}
          // A tap here must not count as the start of a long press on the card.
          onPointerDown={(event) => event.stopPropagation()}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 h-9 text-xs font-medium text-regular hover:bg-regular-tint focus:outline-hidden focus-visible:ring-2 focus-visible:ring-regular"
        >
          <CalendarClock className="w-3.5 h-3.5" aria-hidden />
          {t(regularLabel, language)}
        </button>
      )}
      <PinButton pinned={pinned} onToggle={onToggle} />
    </article>
  );
}

function AlternativeHint({ suggestion, mode, now }: { suggestion: CommuteSuggestion; mode: TravelMode; now: number }) {
  const { language } = useLanguage();
  const leave = leaveTime(suggestion, mode);
  const hurry = modeStatus(suggestion, mode, now) === "hurry";
  const minutes = minutesUntil(leave, now);
  return (
    <div className="rounded-xl bg-secondary text-foreground px-4 py-3 flex items-center justify-center gap-2 text-sm flex-wrap text-center">
      <ModeIcon mode={mode} className="w-4 h-4 text-muted-foreground" />
      <span>{t(ModeLabel[mode], language)}</span>
      <LinePill leg={suggestion.journey.legs[0]} platformLabel={t('journey.platform.short', language)} />
      <span className={cn("font-mono-numbers font-semibold", hurry ? "text-hurry" : URGENCY_CLASS[urgencyFor(minutes)])}>
        {hurry
          ? `${t('glance.hurry.short', language)}, +${minutesOverdue(leave, now)} ${t('journey.min', language)}`
          : `${t('glance.in', language)} ${minutes} ${t('journey.min', language)}`}
      </span>
    </div>
  );
}

/** Later connections as a small timetable: when to leave on foot and by bike first, the train second. */
function LaterList({
  suggestions,
  preference,
  now,
  pinnedKey,
  heroKey,
  heroTone,
  onToggle,
  isRegularRow,
}: {
  suggestions: CommuteSuggestion[];
  preference: ModePreference;
  now: number;
  pinnedKey?: string;
  /** The connection in the big card: its row gets the card's frame. */
  heroKey?: string;
  heroTone: CardTone;
  onToggle: (suggestion: CommuteSuggestion) => void;
  isRegularRow: (suggestion: CommuteSuggestion) => boolean;
}) {
  const { language } = useLanguage();
  return (
    <section className="bg-card rounded-xl border border-border/70 shadow-xs">
      <h3 className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground text-center">
        {t('glance.later', language)}
      </h3>
      <table className="w-full text-left">
        <thead>
          <tr className="text-[11px] text-muted-foreground">
            {TRAVEL_MODES.map((mode) => (
              <th key={mode} scope="col" className="font-medium px-4 py-1">
                <span className="flex items-center gap-1">
                  <ModeIcon mode={mode} className="w-3.5 h-3.5" />
                  {t('glance.leave', language)}
                  <span className="sr-only">{t(ModeLabel[mode], language)}</span>
                </span>
              </th>
            ))}
            <th scope="col" className="font-medium px-4 py-1 text-right">{t('glance.departs', language)}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70 border-t border-border/70">
          {suggestions.map((suggestion, index) => {
            const key = pinKey(suggestion);
            return (
              <LaterRow
                key={`${key}#${index}`}
                suggestion={suggestion}
                preference={preference}
                now={now}
                pinned={key === pinnedKey}
                tone={key === heroKey ? heroTone : "plain"}
                regular={isRegularRow(suggestion)}
                onToggle={() => onToggle(suggestion)}
              />
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function LaterRow({
  suggestion,
  preference,
  now,
  pinned,
  tone,
  regular,
  onToggle,
}: {
  suggestion: CommuteSuggestion;
  preference: ModePreference;
  now: number;
  pinned: boolean;
  tone: CardTone;
  regular: boolean;
  onToggle: () => void;
}) {
  const { language } = useLanguage();
  const { style, ...press } = useLongPress(onToggle);
  const lines = lineSummary(suggestion.journey);
  return (
    // The row of the connection in the big card carries the card's frame, drawn inside so the row height stays the same.
    <tr
      {...press}
      style={style}
      className={cn("select-none", TONE_ROW[tone])}
    >
      {TRAVEL_MODES.map((mode) => {
        const status = modeStatus(suggestion, mode, now);
        const preferred = preference === "both" || preference === mode;
        return (
          <td
            key={mode}
            className={cn(
              "px-4 py-2.5 font-mono-numbers",
              preferred ? "text-base font-semibold" : "text-sm text-foreground/75",
              status === "hurry" && "text-hurry",
              status === "missed" && "line-through opacity-40"
            )}
          >
            {format(parseISO(leaveTime(suggestion, mode)), "HH:mm")}
          </td>
        );
      })}
      {/* max-w-0 + w-full: the cell takes the leftover width and never more, so long names truncate instead of widening the table. */}
      <td className="max-w-0 w-full px-4 py-2.5 text-right text-xs font-mono-numbers text-muted-foreground">
        <span className="flex items-center justify-end gap-1" title={lines.full}>
          {regular && <CalendarClock className="w-3 h-3 text-regular shrink-0" aria-label={t('regular.short', language)} />}
          <span className="truncate" aria-hidden={lines.changes > 0 || undefined}>{lines.first}</span>
          {lines.changes > 0 && (
            <>
              <span className="shrink-0" aria-hidden="true">+{lines.changes}</span>
              <span className="sr-only">{lines.full}</span>
            </>
          )}
        </span>
        <TrainDeparture leg={suggestion.journey.legs[0]} />
        <PinButton pinned={pinned} onToggle={onToggle} />
      </td>
    </tr>
  );
}

/**
 * Long press has no keyboard or screen-reader equivalent, so every connection also gets a button that
 * only shows up when focused.
 */
function PinButton({ pinned, onToggle }: { pinned: boolean; onToggle: () => void }) {
  const { language } = useLanguage();
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={pinned}
        className="sr-only focus:not-sr-only focus:mt-2 focus:inline-block focus:rounded-md focus:border focus:border-border focus:px-2 focus:py-1 focus:text-xs"
      >
        {t(pinned ? 'glance.pin.remove' : 'glance.pin.add', language)}
      </button>
    </>
  );
}

function TrainDeparture({ leg }: { leg: CommuteSuggestion["journey"]["legs"][number] }) {
  const { language } = useLanguage();
  const late = leg.delay !== null && leg.delay > 0;
  return (
    <span className="block truncate">
      {leg.platform && `${t('journey.platform.short', language)} ${leg.platform} · `}
      <span className={late ? "text-late font-semibold" : undefined}>{format(parseISO(leg.departure), "HH:mm")}</span>
      {late && <span className="text-late"> +{leg.delay}</span>}
    </span>
  );
}
