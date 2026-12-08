import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Bike, Check, ChevronLeft, ChevronRight, Footprints, RefreshCw } from "lucide-react";
import type { CommuteSuggestion } from "@shared/routes";
import { usePlanJourneys, type JourneyAnchor } from "@/hooks/use-transport";
import { useNowRefill } from "@/hooks/use-now-refill";
import { useSettings } from "@/hooks/use-settings";
import { ErrorDisplay } from "@/components/error-display";
import { cn, DataSources } from "@/components/layout";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useLanguage } from "@/lib/language-context";
import { t, type Language } from "@/lib/i18n";
import { loadSettings, saveSettings } from "@/lib/settings-storage";
import { arriveTime, leaveTime, modeStatus, otherMode, type ModePreference, type TravelMode } from "@/lib/glance";
import { TrainIcon } from "@/components/train-icon";
import {
  addDays,
  axisPercent,
  berlinClock,
  berlinDate,
  berlinIso,
  defaultTimelineMode,
  doorToDoorMinutes,
  earlierAnchor,
  lanedSegments,
  laterAnchor,
  leadMode,
  PLAN_TIME_ZONE,
  sortByLeaveTime,
  connectionKey,
  fittingRowCount,
  planRowCount,
  PLAN_MAX_ROWS,
  reachableBy,
  selectNowRows,
  timeAxis,
  timelineModes,
  transferCount,
  worstTransfer,
  type Lane,
  type LanedSegment,
  type TimeAxis,
  type TimelineMode,
  type TimelineSegment,
  type TransferInfo,
  type TransferStatus,
} from "@/lib/plan";
import { DashboardBase } from "./dashboard-base";
import { regularThrough, useRegularResolution, useRegularTrains } from "@/hooks/use-regular-train";
import { cardTone, type CardTone } from "@/lib/card-tone";
import { fill, RegularButton, RegularHint, useRegularDialog } from "@/components/regular-train";
import { centredSlice, isRegular, shouldCentre } from "@/lib/regular-train";

/** While centring on the regular train, a load from now reaches this far past its departure. */
const CENTRE_AFTER_MINUTES = 30;

/** Leave · timeline · arrive · duration · transfers; the header and every row share it. */
/** Number columns stay narrow so the timeline gets the width (about 1000 px on a 13" laptop). */
const ROW_GRID = "grid grid-cols-[4.75rem_minmax(0,1fr)_4.75rem_4.75rem_5.5rem] gap-x-5 items-start";

const ModeIcon = ({ mode, className }: { mode: TravelMode; className?: string }) =>
  mode === "walk" ? <Footprints className={className} aria-hidden /> : <Bike className={className} aria-hidden />;

const TRANSFER_TEXT: Record<TransferStatus, string> = { ok: "text-muted-foreground", tight: "text-soon", risk: "text-late" };

/** Space kept free above the floating bottom navigation (px). */
const BOTTOM_NAV_GAP_PX = 12;
/** Space kept free at the bottom of the window when there is no bottom navigation (px). */
const BOTTOM_EDGE_GAP_PX = 16;

/**
 * How many connection rows fit on screen without scrolling, measured on the rendered page: from the top
 * of the list down to the floating navigation, minus everything that must stay visible below the list
 * (paging, legend, shortcuts), divided by the height of a rendered row. Starts from an estimate and
 * settles after the first rows are on screen; re-measures on resize.
 */
function useFittingRows(
  listRef: React.RefObject<HTMLElement>,
  tailRef: React.RefObject<HTMLElement>,
  layoutKey: string
): number {
  const [rows, setRows] = useState(() => planRowCount(window.innerHeight));
  const measure = useCallback(() => {
    const list = listRef.current;
    const tail = tailRef.current;
    if (!list || !tail) return;
    const nav = document.querySelector("[data-bottom-nav]");
    const limit = nav ? nav.getBoundingClientRect().top - BOTTOM_NAV_GAP_PX : window.innerHeight - BOTTOM_EDGE_GAP_PX;
    const listRect = list.getBoundingClientRect();
    const below = tail.getBoundingClientRect().bottom - listRect.bottom;
    const rowHeights = Array.from(list.querySelectorAll<HTMLElement>("[data-plan-row]")).map((row) => row.offsetHeight + 1);
    if (rowHeights.length === 0) return;
    const rowHeight = Math.max(...rowHeights);
    const fitting = fittingRowCount(limit - listRect.top - below, rowHeight);
    setRows((current) => (current === fitting ? current : fitting));
  }, [listRef, tailRef]);
  useLayoutEffect(measure, [measure, layoutKey]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  return rows;
}

function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const hhmm = (iso: string | number) => format(typeof iso === "number" ? new Date(iso) : parseISO(iso), "HH:mm");

function anchorLabel(anchor: JourneyAnchor, language: Language, today: string): string {
  if (anchor.kind === "now") return t("plan.anchor.now", language);
  const instant = Date.parse(anchor.time);
  const sameDay = berlinDate(instant) === today;
  const formatted = new Intl.DateTimeFormat(language === "de" ? "de-DE" : "en-GB", {
    timeZone: PLAN_TIME_ZONE,
    ...(sameDay ? {} : { weekday: "short", day: "2-digit", month: "2-digit" }),
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(instant));
  return t(anchor.kind === "departure" ? "plan.anchor.departure" : "plan.anchor.arrival", language).replace("{time}", formatted);
}

function transferLabel(info: Pick<TransferInfo, "minutes" | "status" | "station">, language: Language): string {
  const station = info.station ? ` ${t("plan.transfer.at", language).replace("{station}", info.station)}` : "";
  return `${t(`plan.transfer.${info.status}`, language)}${station}: ${info.minutes} ${t("plan.min", language)}`;
}

/** Ignore shortcuts while typing, while a dialog is open, or when a modifier is held. */
function isTypingTarget(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  // An open dialog (e.g. the regular train) owns the keyboard.
  if (document.querySelector('[role="dialog"]')) return true;
  const target = event.target as HTMLElement | null;
  if (!target) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.getAttribute("role") === "switch";
}

/**
 * Planner: the desktop view for planning ahead. A planning bar (day, departure/arrival, time, long-distance)
 * drives the search; every connection becomes one door-to-door timeline on a shared time axis so they can
 * be compared at a glance. Earlier/Later page through the timetable.
 */
export function DashboardPlan({ destination }: { destination: "work" | "home" }) {
  const { language } = useLanguage();
  const { data: settings } = useSettings();
  const queryClient = useQueryClient();
  const now = useNow();
  const today = berlinDate(now);

  const [date, setDate] = useState(today);
  const [time, setTime] = useState("");
  const [kind, setKind] = useState<"departure" | "arrival">("departure");
  const [page, setPage] = useState<JourneyAnchor | null>(null);
  const [modeOverride, setModeOverride] = useState<TimelineMode | null>(null);

  const preference: ModePreference =
    (destination === "work" ? settings?.stationModeFromHome : settings?.stationModeFromWork) ?? "both";
  const mode = modeOverride ?? defaultTimelineMode(preference);
  const lead = leadMode(mode);
  const includeLongDistance = settings?.excludeFernverkehr !== 1;

  const barAnchor: JourneyAnchor = useMemo(() => {
    if (!time && date <= today) return { kind: "now" };
    return { kind, time: berlinIso(date, time || "00:00") };
  }, [date, time, kind, today]);
  const anchor = page ?? barAnchor;

  const { data: journeys, isLoading, isFetching, isError, error, refresh } = usePlanJourneys(
    destination,
    anchor,
    !includeLongDistance,
    PLAN_MAX_ROWS,
    // "Now" reaches past today's regular train, so the list can be centred on it.
    () => regularThrough(destination, CENTRE_AFTER_MINUTES)
  );
  const isNow = anchor.kind === "now";
  const regular = useRegularResolution(destination, isError ? undefined : journeys, timelineModes(mode), now, { enabled: isNow, record: isNow });
  const regularDialog = useRegularDialog(destination);
  const { thresholdSeconds } = useRegularTrains();
  // From an hour before the regular train until it has left, "now" centres on it.
  const centre = isNow && shouldCentre(regular.resolution, regular.train, now);
  const centreOn = centre && regular.resolution.state === "active" ? regular.resolution.suggestion : undefined;
  const better = regular.resolution.state === "active" ? regular.resolution.better : undefined;
  const listRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<HTMLDivElement>(null);
  const rows = useFittingRows(listRef, tailRef, `${mode}|${isLoading}|${journeys?.length ?? 0}|${isError}`);

  // Only as many rows as fit on screen. "Now" shows what can still be made (plus the last missed one);
  // a chosen departure shows the first trains after it, a chosen arrival the last ones before it.
  const sorted = useMemo(() => {
    if (!journeys) return [];
    if (anchor.kind === "now" && centreOn) {
      const all = selectNowRows(journeys, timelineModes(mode), now, journeys.length, lead);
      const key = connectionKey(centreOn);
      return centredSlice(all, all.findIndex((suggestion) => connectionKey(suggestion) === key), rows);
    }
    if (anchor.kind === "now") return selectNowRows(journeys, timelineModes(mode), now, rows, lead);
    const byLeave = sortByLeaveTime(journeys, lead);
    return anchor.kind === "arrival" ? byLeave.slice(-rows) : byLeave.slice(0, rows);
  }, [journeys, anchor.kind, mode, now, rows, lead, centreOn]);

  useNowRefill({
    active: anchor.kind === "now",
    hasData: !!journeys,
    isFetching,
    reachable: sorted.filter((suggestion) => reachableBy(suggestion, timelineModes(mode), now)).length,
    target: rows,
    refresh,
  });
  const axis = useMemo(() => timeAxis(sorted, mode), [sorted, mode]);

  const resetToNow = useCallback(() => {
    setDate(today);
    setTime("");
    setKind("departure");
    setPage(null);
  }, [today]);

  // Page from what is on screen, so "Later" continues right after the last row shown.
  const pageEarlier = useCallback(() => {
    const next = earlierAnchor(sorted);
    if (next) setPage(next);
  }, [sorted]);
  const pageLater = useCallback(() => {
    const next = laterAnchor(sorted);
    if (next) setPage(next);
  }, [sorted]);

  const toggleLongDistance = useCallback(
    (include: boolean) => {
      const current = loadSettings();
      if (!current) return;
      saveSettings({ ...current, excludeFernverkehr: include ? 0 : 1 });
      queryClient.invalidateQueries({ queryKey: ["local-settings"] });
      // The classic dashboards read the preference from storage and do not key on it.
      queryClient.invalidateQueries({ queryKey: ["transport", "journeys"] });
    },
    [queryClient]
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event)) return;
      const key = event.key.toLowerCase();
      if (key === "f") toggleLongDistance(!includeLongDistance);
      else if (key === "r") refresh();
      else if (key === "n") resetToNow();
      else if (event.key === "ArrowLeft") pageEarlier();
      else if (event.key === "ArrowRight") pageLater();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [includeLongDistance, toggleLongDistance, refresh, resetToNow, pageEarlier, pageLater]);

  // Without a profile the classic dashboard shows the setup prompt.
  if (!settings) return <DashboardBase destination={destination} />;

  const chooseDay = (next: string) => {
    if (!next) return;
    setDate(next);
    if (!time && next !== today) setTime(berlinClock(now));
    setPage(null);
  };
  const chooseKind = (next: "departure" | "arrival") => {
    setKind(next);
    if (!time) setTime(berlinClock(now));
    setPage(null);
  };

  const [fromName, toName] =
    destination === "work" ? [settings.homeStationName, settings.workStationName] : [settings.workStationName, settings.homeStationName];

  return (
    <div className="space-y-3">
      {/* One line: route, what the list shows, refresh; height goes to the timeline. */}
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-3 flex-wrap">
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <span className="sr-only">{t(destination === "work" ? "dashboard.work.title" : "dashboard.home.title", language)}:</span>
            <span>{fromName}</span>
            <ArrowRight className="w-4 h-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>{toName}</span>
          </h1>
          <p className="text-sm text-muted-foreground" data-testid="plan-anchor">
            {anchorLabel(anchor, language, today)}
            {centre && regular.train && ` · ${fill(t("regular.centred", language), { time: regular.train.departure })}`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => refresh()}
          className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-border/70 bg-card text-sm text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
          aria-label={t("dashboard.refresh", language)}
          data-testid="plan-refresh"
        >
          <RefreshCw className={cn("w-4 h-4", isFetching && "animate-spin")} aria-hidden />
          {t("dashboard.refresh", language)}
        </button>
      </header>

      {/* Planning bar */}
      <section
        aria-label={t("plan.bar", language)}
        className="bg-card rounded-xl border border-border/70 shadow-xs px-4 py-3 flex flex-wrap items-end gap-x-6 gap-y-3"
      >
        <Field label={t("plan.date", language)}>
          <div className="flex items-center gap-2">
            <Segmented
              value={date === today ? "today" : date === addDays(today, 1) ? "tomorrow" : ""}
              options={[
                { value: "today", label: t("plan.today", language) },
                { value: "tomorrow", label: t("plan.tomorrow", language) },
              ]}
              onChange={(value) => chooseDay(value === "today" ? today : addDays(today, 1))}
            />
            <input
              type="date"
              value={date}
              min={today}
              onChange={(event) => chooseDay(event.target.value)}
              className={INPUT_CLASS}
              aria-label={t("plan.date", language)}
              data-testid="plan-date"
            />
          </div>
        </Field>

        <Field label={t("plan.time", language)}>
          <div className="flex items-center gap-2">
            <Segmented
              value={time ? kind : ""}
              options={[
                { value: "departure", label: t("dashboard.departure", language) },
                { value: "arrival", label: t("dashboard.arrival", language) },
              ]}
              onChange={(value) => chooseKind(value as "departure" | "arrival")}
            />
            <input
              type="time"
              value={time}
              onChange={(event) => {
                setTime(event.target.value);
                setPage(null);
              }}
              className={cn(INPUT_CLASS, "w-26", !time && "text-muted-foreground")}
              aria-label={t("plan.time", language)}
              data-testid="plan-time"
            />
            <button
              type="button"
              onClick={resetToNow}
              className={cn(
                "h-9 px-3 rounded-lg text-sm font-medium transition-colors",
                anchor.kind === "now"
                  ? "bg-primary text-primary-foreground"
                  : "border border-border/70 text-foreground hover:bg-secondary"
              )}
              data-testid="plan-now"
            >
              {t("plan.now", language)}
            </button>
          </div>
        </Field>

        <Field label={t("plan.mode", language)}>
          <Segmented
            value={mode}
            options={(["bike", "walk", "both"] as const).map((value) => ({
              value,
              label:
                value === "both" ? (
                  <span className="flex items-center gap-0.5">
                    <Bike className="w-3.5 h-3.5" aria-hidden />+<Footprints className="w-3.5 h-3.5" aria-hidden />
                  </span>
                ) : (
                  <ModeIcon mode={value} className="w-4 h-4" />
                ),
              title: t(value === "both" ? "plan.mode.both" : `plan.access.${value}`, language),
            }))}
            onChange={(value) => setModeOverride(value as TimelineMode)}
          />
        </Field>

        <label className="flex items-center gap-2.5 h-9 cursor-pointer" title={t("plan.longDistance.desc", language)}>
          <Switch checked={includeLongDistance} onCheckedChange={toggleLongDistance} data-testid="plan-long-distance" />
          <span className="text-sm font-medium">{t("plan.longDistance", language)}</span>
        </label>
      </section>

      {isError && <ErrorDisplay error={error} language={language} showFixAction={true} />}

      {isNow && (
        <RegularHint
          train={regular.train}
          resolution={regular.resolution}
          gone={regular.gone}
          arrivalOf={(suggestion) => hhmm(arriveTime(suggestion, lead))}
        />
      )}

      {/* Connections */}
      <section className="bg-card rounded-xl border border-border/70 shadow-xs">
        {/* Column header and rows share one "now" line, drawn once over the timeline column. */}
        <div className="relative">
        <div className={cn(ROW_GRID, "px-5 pt-3 pb-2 border-b border-border/70 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground")}>
          <span>{t("plan.col.leave", language)}</span>
          <div>
            <span className="sr-only">{t("plan.col.timeline", language)}</span>
            {axis ? <AxisLabels axis={axis} /> : <span aria-hidden>{t("plan.col.timeline", language)}</span>}
          </div>
          <span>{t("plan.col.arrive", language)}</span>
          <span>{t("plan.col.duration", language)}</span>
          <span>{t("plan.col.transfers", language)}</span>
        </div>

        <div ref={listRef}>
        {isLoading ? (
          <div className="p-5 space-y-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-lg" />
            ))}
          </div>
        ) : sorted.length === 0 && !isError ? (
          <div className="p-12 text-center flex flex-col items-center gap-3">
            <TrainIcon className="w-8 h-8 text-muted-foreground" aria-hidden />
            <p className="font-semibold">{t("dashboard.no-trains.title", language)}</p>
            <p className="text-sm text-muted-foreground">{t("dashboard.no-trains.desc", language)}</p>
          </div>
        ) : (
          <ol className={cn("divide-y divide-border/70 transition-opacity", isFetching && "opacity-60")}>
            {sorted.map((suggestion, index) => {
              const regularRow = isRegular(suggestion, regular.train);
              const betterRow = !!better && connectionKey(better) === connectionKey(suggestion);
              return (
                <PlanRow
                  key={connectionKey(suggestion)}
                  suggestion={suggestion}
                  index={index}
                  mode={mode}
                  axis={axis}
                  now={now}
                  regular={regularRow}
                  better={betterRow}
                  tone={betterRow ? "better" : cardTone(suggestion, regularRow ? "regular" : "next", { thresholdSeconds }).tone}
                  onRegular={() => regularDialog.openFor(suggestion)}
                />
              );
            })}
          </ol>
        )}
        </div>
        {axis && sorted.length > 0 && <NowLine axis={axis} now={now} />}
        {axis && <RegularLine axis={axis} at={regularLineAt(sorted, regular.train)} />}
        </div>

        <div className="flex items-center justify-between gap-4 px-5 py-3 border-t border-border/70">
          <PageButton onClick={pageEarlier} disabled={!journeys?.length} testId="plan-earlier">
            <ChevronLeft className="w-4 h-4" aria-hidden />
            {t("plan.earlier", language)}
          </PageButton>
          <Legend language={language} regular={!!regular.train} />
          <PageButton onClick={pageLater} disabled={!journeys?.length} testId="plan-later">
            {t("plan.later", language)}
            <ChevronRight className="w-4 h-4" aria-hidden />
          </PageButton>
        </div>
      </section>

      <div ref={tailRef} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1" aria-label={t("plan.shortcuts", language)}>
          <span className="font-medium">{t("plan.shortcuts", language)}</span>
          <Shortcut keys={["F"]} label={t("plan.key.longDistance", language)} />
          <Shortcut keys={["R"]} label={t("plan.key.refresh", language)} />
          <Shortcut keys={["←", "→"]} label={t("plan.key.page", language)} />
          <Shortcut keys={["N"]} label={t("plan.key.now", language)} />
        </p>
        <DataSources />
      </div>
      {regularDialog.dialog}
    </div>
  );
}

/** Planned departure (ms) of the regular train among the rows shown, for its marker line. */
function regularLineAt(rows: CommuteSuggestion[], train: Parameters<typeof isRegular>[1]): number | undefined {
  const row = rows.find((suggestion) => isRegular(suggestion, train));
  const planned = row?.journey.legs[0]?.plannedDeparture ?? row?.journey.plannedDeparture;
  return planned ? Date.parse(planned) : undefined;
}

const INPUT_CLASS =
  "h-9 rounded-lg border border-border/70 bg-card px-2.5 text-sm font-mono-numbers text-foreground focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary dark:scheme-dark";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function Segmented({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: React.ReactNode; title?: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="inline-flex h-9 rounded-lg border border-border/70 bg-card p-0.5" role="group">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          title={option.title}
          aria-label={option.title}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "px-3 rounded-md text-xs font-medium flex items-center transition-colors",
            value === option.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function PageButton({ onClick, disabled, testId, children }: { onClick: () => void; disabled: boolean; testId: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="inline-flex items-center gap-1 h-9 px-3 rounded-lg border border-border/70 text-sm font-medium hover:bg-secondary disabled:opacity-40 disabled:pointer-events-none transition-colors"
    >
      {children}
    </button>
  );
}

function Shortcut({ keys, label }: { keys: string[]; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {keys.map((key) => (
        <kbd key={key} className="min-w-[1.4rem] text-center rounded border border-border bg-card px-1 py-px font-mono-numbers text-[11px] text-foreground">
          {key}
        </kbd>
      ))}
      {label}
    </span>
  );
}

function AxisLabels({ axis }: { axis: TimeAxis }) {
  return (
    <div className="relative h-5" aria-hidden>
      {axis.ticks.map((tick) => {
        const left = axisPercent(axis, tick);
        // Labels at the very edges align inwards instead of being cut off.
        const align = left < 3 ? "" : left > 97 ? "-translate-x-full" : "-translate-x-1/2";
        return (
          <span key={tick} className={cn("absolute top-0 font-mono-numbers normal-case tracking-normal", align)} style={{ left: `${left}%` }}>
            {hhmm(tick)}
          </span>
        );
      })}
      {axis.minorTicks.map((tick) => (
        <span key={tick} className="absolute bottom-0 h-2 w-px bg-muted-foreground/60" style={{ left: `${axisPercent(axis, tick)}%` }} />
      ))}
    </div>
  );
}

function Legend({ language, regular }: { language: Language; regular: boolean }) {
  return (
    <div className="flex items-center gap-4 text-xs text-muted-foreground" aria-hidden>
      {regular && (
        <span className="flex items-center gap-1.5">
          <span className="w-0 h-3 border-l-2 border-dashed border-regular" />
          {t("regular.short", language)}
        </span>
      )}
      <span className="flex items-center gap-1.5">
        <span className="w-4 h-2.5 rounded-sm bg-muted-foreground/20" />
        {t("plan.legend.way", language)}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-4 h-2.5 rounded-sm bg-primary" />
        {t("plan.legend.train", language)}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-4 h-2.5 rounded-sm text-muted-foreground/50" style={STRIPES} />
        {t("plan.legend.transfer", language)}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-0.5 h-3 bg-hurry" />
        {t("plan.legend.now", language)}
      </span>
    </div>
  );
}

const STRIPES: React.CSSProperties = {
  backgroundImage: "repeating-linear-gradient(135deg, currentColor 0 2px, transparent 2px 5px)",
};

/** A planner row's tint and left edge by its card tone. */
const ROW_EDGE: Record<CardTone, string> = {
  plain: "",
  pinned: "bg-primary-tint/60 shadow-[inset_3px_0_0_0_hsl(var(--primary))]",
  regular: "bg-regular-tint/60 shadow-[inset_3px_0_0_0_hsl(var(--regular))]",
  late: "bg-late/5 shadow-[inset_3px_0_0_0_hsl(var(--late))]",
  risk: "bg-hurry/5 shadow-[inset_3px_0_0_0_hsl(var(--hurry))]",
  better: "bg-success/5 shadow-[inset_3px_0_0_0_hsl(var(--success))]",
};

function PlanRow({
  suggestion,
  index,
  mode,
  axis,
  now,
  regular,
  better,
  tone,
  onRegular,
}: {
  suggestion: CommuteSuggestion;
  index: number;
  mode: TimelineMode;
  axis: TimeAxis | null;
  now: number;
  /** The regular train. */
  regular: boolean;
  /** The train suggested instead of a late regular train. */
  better: boolean;
  /** Edge colour (see `cardTone`). */
  tone: CardTone;
  onRegular: () => void;
}) {
  const { language } = useLanguage();
  const both = mode === "both";
  const lead = leadMode(mode);
  const other = otherMode(lead);
  const status = modeStatus(suggestion, lead, now);
  // With both lanes a row only counts as missed once neither mode can make it.
  const missed = timelineModes(mode).every((travelMode) => modeStatus(suggestion, travelMode, now) === "missed");
  const count = transferCount(suggestion);
  const worst = worstTransfer(suggestion);

  return (
    <li
      data-plan-row
      data-testid={`plan-row-${index}`}
      className={cn(
        ROW_GRID,
        "px-5 py-2.5 hover:bg-secondary/40 transition-colors",
        ROW_EDGE[tone],
        missed && "opacity-50"
      )}
      title={missed ? t("journey.missed", language) : regular ? t("regular.short", language) : better ? t("regular.tag.better", language) : undefined}
      data-regular={regular || undefined}
    >
      {/* Leave */}
      {both ? (
        <div className="flex flex-col gap-0.5">
          {timelineModes(mode).map((travelMode) => (
            <LeaveTime key={travelMode} suggestion={suggestion} mode={travelMode} now={now} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <span className={cn("flex items-center gap-1.5 font-mono-numbers text-xl font-semibold tracking-tighter", status === "missed" && "line-through", status === "hurry" && "text-hurry")}>
            <ModeIcon mode={lead} className="w-4 h-4 text-muted-foreground shrink-0" />
            {hhmm(leaveTime(suggestion, lead))}
          </span>
          {status === "hurry" ? (
            <span className="text-xs font-medium text-hurry">{t("glance.hurry", language)}</span>
          ) : (
            <span className={cn("flex items-center gap-1.5 font-mono-numbers text-xs text-muted-foreground", modeStatus(suggestion, other, now) === "missed" && "line-through")}>
              <ModeIcon mode={other} className="w-3.5 h-3.5 shrink-0" />
              {hhmm(leaveTime(suggestion, other))}
            </span>
          )}
        </div>
      )}

      {/* Timeline and legs */}
      <div className="min-w-0">
        {axis && <TimelineBar suggestion={suggestion} mode={mode} axis={axis} now={now} />}
      </div>

      {/* Arrive */}
      {both ? (
        <div className="flex flex-col gap-0.5">
          {timelineModes(mode).map((travelMode) => (
            <span key={travelMode} className="flex items-center gap-1.5 font-mono-numbers text-lg font-semibold tracking-tighter">
              <ModeIcon mode={travelMode} className="w-4 h-4 text-muted-foreground shrink-0" />
              {hhmm(arriveTime(suggestion, travelMode))}
            </span>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1.5 font-mono-numbers text-xl font-semibold tracking-tighter">
            <ModeIcon mode={lead} className="w-4 h-4 text-muted-foreground shrink-0" />
            {hhmm(arriveTime(suggestion, lead))}
          </span>
          <span className="flex items-center gap-1.5 font-mono-numbers text-xs text-muted-foreground">
            <ModeIcon mode={other} className="w-3.5 h-3.5 shrink-0" />
            {hhmm(arriveTime(suggestion, other))}
          </span>
        </div>
      )}

      {/* Duration */}
      <div className="flex flex-col items-start gap-1">
        {timelineModes(mode).map((travelMode) => (
          <span key={travelMode} className="flex items-center gap-1.5 font-mono-numbers text-base font-medium">
            {both && <ModeIcon mode={travelMode} className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
            {doorToDoorMinutes(suggestion, travelMode)} <span className="text-xs text-muted-foreground">{t("plan.min", language)}</span>
          </span>
        ))}
      </div>

      {/* Transfers, and the regular-train button */}
      <div className="flex items-start justify-between gap-1">
        <div className="flex flex-col items-start gap-1">
          <span className="flex items-center gap-1.5 text-base font-medium">
            <span className="font-mono-numbers">{count === 0 ? t("plan.direct", language) : count}</span>
            {worst && worst.status !== "ok" && (
              <AlertTriangle className={cn("w-4 h-4", TRANSFER_TEXT[worst.status])} aria-label={transferLabel(worst, language)} />
            )}
          </span>
          {better && <span className="text-[11px] font-medium leading-tight text-success">{t("regular.tag.better", language)}</span>}
        </div>
        <RegularButton isRegular={regular} onClick={onRegular} className="-mt-1 -mr-2 shrink-0" />
      </div>
    </li>
  );
}

/** One of two equal leave times (both lanes shown), struck through once missed. */
function LeaveTime({ suggestion, mode, now }: { suggestion: CommuteSuggestion; mode: TravelMode; now: number }) {
  const { language } = useLanguage();
  const status = modeStatus(suggestion, mode, now);
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 font-mono-numbers text-lg font-semibold tracking-tighter",
        status === "missed" && "line-through opacity-50",
        status === "hurry" && "text-hurry"
      )}
      title={status === "hurry" ? t("glance.hurry", language) : status === "missed" ? t("journey.missed", language) : undefined}
    >
      <ModeIcon mode={mode} className="w-4 h-4 text-muted-foreground shrink-0" />
      {hhmm(leaveTime(suggestion, mode))}
    </span>
  );
}

function segmentTitle(segment: TimelineSegment, language: Language): string {
  const span = `${hhmm(segment.start)}–${hhmm(segment.end)}`;
  switch (segment.kind) {
    case "access":
      return `${t(`plan.access.${segment.mode}`, language)} · ${span}`;
    case "egress":
      return `${t(`plan.egress.${segment.mode}`, language)} · ${span}`;
    case "ride":
      return `${segment.lineName} · ${span}`;
    case "transfer":
      return `${transferLabel(segment, language)} · ${span}`;
  }
}

const LANE_CLASS: Record<Lane, string> = {
  full: "top-0.5 bottom-0.5",
  top: "top-0.5 bottom-[calc(50%+1px)]",
  bottom: "top-[calc(50%+1px)] bottom-0.5",
};

/** Rendered width of an element in px, kept current on resize (0 until measured). */
function useElementWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Way segments narrower than this (px) show their mode icon outside: before the way to the station, after the way from it. */
const WAY_ICON_MIN_PX = { full: 20, split: 16 };

function TimelineBar({ suggestion, mode, axis, now }: { suggestion: CommuteSuggestion; mode: TimelineMode; axis: TimeAxis; now: number }) {
  const { language } = useLanguage();
  const [barRef, barWidth] = useElementWidth<HTMLDivElement>();
  const segments = lanedSegments(suggestion, mode);
  const split = mode === "both";
  const legs = suggestion.journey.legs;
  const transferSegments = segments.filter((segment): segment is Extract<typeof segment, { kind: "transfer" }> => segment.kind === "transfer");

  return (
    <div>
      {/* Margins hold the labels: departure times above each train, transfer minutes below. */}
      <div ref={barRef} className={cn("relative mt-4 mb-4", split ? "h-9" : "h-7")}>
        {axis.ticks.map((tick) => (
          <span key={tick} className="absolute inset-y-0 w-px bg-muted-foreground/35" style={{ left: `${axisPercent(axis, tick)}%` }} />
        ))}
        {axis.minorTicks.map((tick) => (
          <span key={tick} className="absolute inset-y-1 w-px bg-muted-foreground/20" style={{ left: `${axisPercent(axis, tick)}%` }} />
        ))}
        {segments.map((segment, index) => {
          const left = axisPercent(axis, segment.start);
          const width = Math.max(axisPercent(axis, segment.end) - left, segment.kind === "transfer" ? 0.6 : 0.3);
          if (segment.kind === "ride") {
            return (
              <RideSegment
                key={index}
                segment={segment}
                leg={legs[segment.legIndex]}
                left={left}
                width={width}
                title={segmentTitle(segment, language)}
                language={language}
              />
            );
          }
          const way = segment.kind === "access" || segment.kind === "egress";
          const iconSize = split ? "w-3 h-3" : "w-3.5 h-3.5";
          // Too short for its icon: the icon moves outside, away from the train, in a colour readable on the row background.
          const iconOutside = way && barWidth > 0 && (width / 100) * barWidth < (split ? WAY_ICON_MIN_PX.split : WAY_ICON_MIN_PX.full);
          return (
            <Fragment key={index}>
            <div
              aria-hidden
              title={segmentTitle(segment, language)}
              className={cn(
                "absolute overflow-hidden flex items-center justify-center",
                LANE_CLASS[segment.lane],
                segment.kind === "access" ? "border-r-2" : "border-l-2",
                "border-card",
                way && "bg-muted-foreground/20 text-foreground/70 rounded-[3px]",
                segment.kind === "transfer" && TRANSFER_TEXT[segment.status],
                segment.kind === "transfer" && segment.status !== "ok" && "ring-1 ring-inset ring-current rounded-[3px]"
              )}
              style={{ left: `${left}%`, width: `${width}%`, ...(segment.kind === "transfer" ? STRIPES : {}) }}
            >
              {way && !iconOutside && <ModeIcon mode={segment.mode} className={cn("shrink-0", iconSize)} />}
            </div>
            {way && iconOutside && (
              <span
                aria-hidden
                className={cn(
                  "absolute flex items-center text-muted-foreground",
                  LANE_CLASS[segment.lane],
                  segment.kind === "access" ? "-translate-x-full pr-0.5" : "pl-0.5"
                )}
                style={{ left: `${segment.kind === "access" ? left : left + width}%` }}
              >
                <ModeIcon mode={segment.mode} className={cn("shrink-0", iconSize)} />
              </span>
            )}
            </Fragment>
          );
        })}
        {transferSegments.map((segment, index) => (
          <span
            key={`transfer-${index}`}
            className={cn(
              "absolute top-[calc(100%+3px)] -translate-x-1/2 inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] leading-none font-mono-numbers",
              TRANSFER_TEXT[segment.status],
              segment.status !== "ok" && "font-semibold"
            )}
            style={{ left: `${axisPercent(axis, (segment.start + segment.end) / 2)}%` }}
            title={transferLabel(segment, language)}
          >
            {segment.status !== "ok" && <AlertTriangle className="w-3 h-3" aria-hidden />}
            {segment.minutes}′
            <span className="sr-only">{transferLabel(segment, language)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

type RideSegmentData = Extract<LanedSegment, { kind: "ride" }>;
type Leg = CommuteSuggestion["journey"]["legs"][number];

/**
 * One train in the bar: line name and the track as a light chip, always in the same place. On a
 * segment too short for both the line name gives way (ellipsis, full name in the tooltip).
 */
function RideSegment({
  segment,
  leg,
  left,
  width,
  title,
  language,
}: {
  segment: RideSegmentData;
  leg: Leg | undefined;
  left: number;
  width: number;
  title: string;
  language: Language;
}) {
  const platformChanged = !!leg?.platform && !!leg.plannedPlatform && leg.platform !== leg.plannedPlatform;
  return (
    <>
      {leg && <RideTime leg={leg} left={left} language={language} />}
      <div
        title={title}
        className={cn(
          "absolute flex items-center gap-1.5 overflow-hidden px-1.5 bg-primary text-primary-foreground rounded-[3px]",
          LANE_CLASS[segment.lane],
          segment.legIndex > 0 && "border-l-2 border-card"
        )}
        style={{ left: `${left}%`, width: `${width}%` }}
      >
        <span className="min-w-0 truncate text-[11px] font-mono-numbers font-semibold">{segment.lineName}</span>
        {leg?.platform && (
          <span
            className={cn(
              "shrink-0 whitespace-nowrap rounded-[3px] bg-card/90 px-1 text-[10px] leading-4 font-mono-numbers font-medium",
              platformChanged ? "text-late" : "text-foreground"
            )}
          >
            {t("journey.platform.short", language)} {leg.platform}
          </span>
        )}
      </div>
    </>
  );
}

/**
 * The current time as one continuous line from the axis labels down through every row. It sits in an
 * overlay with the same grid as the rows, so its column lines up with each row's timeline.
 */
function NowLine({ axis, now }: { axis: TimeAxis; now: number }) {
  if (now <= axis.start || now >= axis.end) return null;
  return (
    <div className={cn(ROW_GRID, "absolute inset-0 px-5 pointer-events-none")} aria-hidden>
      <span />
      <div className="relative h-full">
        <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-hurry" style={{ left: `${axisPercent(axis, now)}%` }} />
      </div>
    </div>
  );
}

/** The regular train's planned departure as a dashed line through every row, like the "now" line. */
function RegularLine({ axis, at }: { axis: TimeAxis; at: number | undefined }) {
  if (at === undefined || at <= axis.start || at >= axis.end) return null;
  return (
    <div className={cn(ROW_GRID, "absolute inset-0 px-5 pointer-events-none")} aria-hidden>
      <span />
      <div className="relative h-full">
        <span className="absolute inset-y-0 w-0 -translate-x-1/2 border-l-2 border-dashed border-regular/70" style={{ left: `${axisPercent(axis, at)}%` }} />
      </div>
    </div>
  );
}

/** "07:41 ✓" on time, "08:21 +2" late (planned time in the tooltip), plain without real-time data. */
function RideTime({
  leg,
  left,
  language,
}: {
  leg: Leg;
  left: number;
  language: Language;
}) {
  const late = leg.delay !== null && leg.delay > 0;
  const onTime = leg.delay === 0;
  return (
    <span
      className={cn(
        "absolute bottom-[calc(100%+3px)] inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] leading-none font-mono-numbers font-medium",
        late ? "text-late" : onTime ? "text-success" : "text-foreground/80"
      )}
      style={{ left: `${left}%` }}
      title={late ? `${leg.lineName}: ${hhmm(leg.plannedDeparture)} +${leg.delay}` : onTime ? t("journey.on-time", language) : undefined}
    >
      {hhmm(leg.departure)}
      {late && <span className="font-semibold">+{leg.delay}</span>}
      {onTime && <Check className="w-3 h-3" strokeWidth={3} aria-hidden />}
      {late && <span className="sr-only">{t("journey.delayed", language)} {leg.delay} {t("plan.min", language)}</span>}
    </span>
  );
}
