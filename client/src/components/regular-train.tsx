import { useState } from "react";
import { format, parseISO } from "date-fns";
import { AlertTriangle, CalendarClock, Info } from "lucide-react";
import type { CommuteSuggestion } from "@shared/routes";
import type { RegularTrain } from "@shared/client-schema";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { LinePill } from "@/components/journey-card";
import { cn } from "@/lib/utils";
import { t, type Language } from "@/lib/i18n";
import { useLanguage } from "@/lib/language-context";
import { useSettings } from "@/hooks/use-settings";
import { useRegularTrains, type Direction } from "@/hooks/use-regular-train";
import { DEFAULT_REGULAR_DAYS, gainMinutes, normaliseDays, regularKey, regularTrainFor, type RegularResolution } from "@/lib/regular-train";

const hhmm = (iso: string) => format(parseISO(iso), "HH:mm");

/** Fill `{name}` placeholders of a translated text. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

/** "RE 7 07:12" */
export function trainLabel(train: RegularTrain): string {
  return `${train.lineName} ${train.departure}`;
}

/** "Mo–Fr", "täglich", or the days themselves ("Mo, Mi"). */
export function daysLabel(days: number[], language: Language): string {
  const sorted = normaliseDays(days);
  if (sorted.length === 7) return t("regular.days.daily", language);
  if (sorted.join() === "1,2,3,4,5") return t("regular.days.weekdays", language);
  if (sorted.length === 0) return t("regular.days.none", language);
  return sorted.map((day) => t(`regular.day.${day}`, language)).join(", ");
}

/** Seven toggle buttons, Monday first. */
export function WeekdayToggles({ days, onChange, className }: { days: number[]; onChange: (days: number[]) => void; className?: string }) {
  const { language } = useLanguage();
  return (
    <div role="group" aria-label={t("regular.dialog.days", language)} className={cn("grid grid-cols-7 gap-1.5", className)}>
      {[1, 2, 3, 4, 5, 6, 7].map((day) => {
        const on = days.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(normaliseDays(on ? days.filter((d) => d !== day) : [...days, day]))}
            className={cn(
              "h-10 rounded-lg border text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary",
              on ? "bg-primary text-primary-foreground border-primary" : "bg-card text-foreground/80 border-border hover:bg-secondary"
            )}
          >
            {t(`regular.day.${day}`, language)}
          </button>
        );
      })}
    </div>
  );
}

/** Small label naming the regular train and its days. */
export function RegularBadge({ train, suffix, className }: { train: RegularTrain; suffix?: string; className?: string }) {
  const { language } = useLanguage();
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-regular", className)}>
      <CalendarClock className="w-3.5 h-3.5" aria-hidden />
      {t("regular.short", language)} · {daysLabel(train.days, language)}
      {suffix && ` · ${suffix}`}
    </span>
  );
}

/** Icon button on a connection: remember it as the regular train, or edit it when it already is. */
export function RegularButton({ isRegular, onClick, className }: { isRegular: boolean; onClick: () => void; className?: string }) {
  const { language } = useLanguage();
  const label = t(isRegular ? "regular.edit" : "regular.remember", language);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex items-center justify-center w-9 h-9 rounded-lg transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-regular",
        isRegular ? "bg-regular text-card" : "text-muted-foreground hover:text-foreground hover:bg-secondary",
        className
      )}
    >
      <CalendarClock className="w-4 h-4" aria-hidden />
    </button>
  );
}

/**
 * The dialog to remember a connection as the regular train of a direction, or to change or forget the current one.
 * `openFor` takes the connection; the dialog works out whether it is the current regular train.
 */
export function useRegularDialog(direction: Direction) {
  const [target, setTarget] = useState<RegularTrain | null>(null);
  const regular = useRegularTrains();
  const current = regular.train(direction);

  const openFor = (suggestion: CommuteSuggestion) => {
    const train = regularTrainFor(suggestion, current?.days ?? DEFAULT_REGULAR_DAYS);
    setTarget(current && regularKey(current) === regularKey(train) ? current : train);
  };

  const dialog = (
    <RegularTrainDialog
      direction={direction}
      target={target}
      current={current}
      onClose={() => setTarget(null)}
      onSave={(train) => {
        regular.set(direction, train);
        setTarget(null);
      }}
      onForget={() => {
        regular.set(direction, undefined);
        setTarget(null);
      }}
    />
  );
  return { openFor, dialog, current };
}

function RegularTrainDialog({
  direction,
  target,
  current,
  onClose,
  onSave,
  onForget,
}: {
  direction: Direction;
  target: RegularTrain | null;
  current: RegularTrain | undefined;
  onClose: () => void;
  onSave: (train: RegularTrain) => void;
  onForget: () => void;
}) {
  const { language } = useLanguage();
  const { data: settings } = useSettings();
  const [days, setDays] = useState<number[]>([]);
  const [shownFor, setShownFor] = useState<string | null>(null);
  // Start from the target's days each time the dialog opens for another train.
  const key = target ? regularKey(target) : null;
  if (key !== shownFor) {
    setShownFor(key);
    if (target) setDays(target.days.length ? target.days : DEFAULT_REGULAR_DAYS);
  }

  const isCurrent = !!target && !!current && regularKey(current) === regularKey(target);
  const station = direction === "work" ? settings?.homeStationName : settings?.workStationName;

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md rounded-xl">
        <DialogHeader>
          <DialogTitle>{t(isCurrent ? "regular.dialog.title.edit" : "regular.dialog.title.new", language)}</DialogTitle>
          <DialogDescription className="sr-only">{t("regular.dialog.note", language)}</DialogDescription>
        </DialogHeader>
        {target && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-secondary px-3 py-2.5">
              <LinePill leg={{ lineName: target.lineName, departure: "", plannedDeparture: "", delay: null }} platformLabel="" />
              <span className="font-mono-numbers text-base font-semibold">{target.departure}</span>
              {station && <span className="text-sm text-muted-foreground">{fill(t("regular.dialog.from", language), { station })}</span>}
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">{t("regular.dialog.days", language)}</p>
              <WeekdayToggles days={days} onChange={setDays} />
              {days.length === 0 && <p className="text-xs text-late">{t("regular.dialog.noDays", language)}</p>}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">{t("regular.dialog.note", language)}</p>
            {current && !isCurrent && (
              <p className="text-sm font-medium text-late">{fill(t("regular.dialog.replaces", language), { train: trainLabel(current) })}</p>
            )}
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-2">
          {isCurrent && (
            <Button type="button" variant="outline" className="text-destructive sm:mr-auto" onClick={onForget}>
              {t("regular.dialog.forget", language)}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            {t("regular.dialog.cancel", language)}
          </Button>
          <Button type="button" disabled={days.length === 0} onClick={() => target && onSave({ ...target, days })}>
            {t(isCurrent ? "regular.dialog.update" : "regular.dialog.save", language)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function firstLine(suggestion: CommuteSuggestion): string {
  return suggestion.journey.legs[0]?.lineName ?? suggestion.journey.lineName;
}

/**
 * What to tell about the regular train today: late (and whether another train at its time is better), not running,
 * or gone from the timetable. Nothing while it is on time, off today or not yet loaded. `onTake` adds the
 * "Take this one" button (Glance); `fallbackText` picks the wording for a cancelled regular train.
 */
export function RegularHint({
  train,
  resolution,
  gone,
  arrivalOf,
  onTake,
  fallbackText = "list",
  className,
}: {
  train: RegularTrain | undefined;
  resolution: RegularResolution;
  gone: boolean;
  /** Arrival shown for a connection (door or station), HH:mm. */
  arrivalOf: (suggestion: CommuteSuggestion) => string;
  onTake?: (suggestion: CommuteSuggestion) => void;
  fallbackText?: "glance" | "list";
  className?: string;
}) {
  const { language } = useLanguage();
  if (!train) return null;

  if (resolution.state === "cancelled") {
    const fallback = resolution.fallback;
    return (
      <HintBox tone="warn" className={className} title={gone ? fill(t("regular.hint.gone", language), { train: trainLabel(train) }) : fill(t("regular.hint.cancelled", language), { train: trainLabel(train) })}>
        {fallback &&
          fill(t(`regular.hint.cancelled.${fallbackText}`, language), {
            line: firstLine(fallback),
            time: hhmm(fallback.journey.departure),
            arrival: arrivalOf(fallback),
          })}
      </HintBox>
    );
  }

  if (resolution.state !== "active" || !resolution.late) {
    // Gone but not judged today (e.g. the load did not reach that far): still worth saying once it is clear.
    return gone && resolution.state !== "active" && resolution.state !== "enroute" ? (
      <HintBox tone="info" className={className} title={fill(t("regular.hint.gone", language), { train: trainLabel(train) })} />
    ) : null;
  }

  const late = fill(t("regular.hint.late", language), { train: trainLabel(train), delay: resolution.delayMinutes });
  const better = resolution.better;
  if (!better) {
    return (
      <HintBox tone="info" className={className} title={late}>
        {t("regular.hint.late.none", language)}
      </HintBox>
    );
  }
  return (
    <HintBox tone="warn" className={className} title={t("regular.hint.better.title", language)}>
      <span className="block">
        {late}{" "}
        {fill(t("regular.hint.better", language), {
          line: firstLine(better),
          planned: hhmm(better.journey.legs[0]?.plannedDeparture ?? better.journey.plannedDeparture),
          time: hhmm(better.journey.departure),
          gain: gainMinutes(resolution.suggestion, better),
        })}
      </span>
      {onTake && (
        <Button type="button" size="sm" className="mt-2.5 bg-success text-card hover:bg-success/90" onClick={() => onTake(better)}>
          {t("regular.hint.take", language)}
        </Button>
      )}
    </HintBox>
  );
}

function HintBox({
  tone,
  title,
  children,
  className,
}: {
  tone: "warn" | "info";
  title: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const Icon = tone === "warn" ? AlertTriangle : Info;
  return (
    <div
      role="status"
      className={cn(
        "rounded-xl px-4 py-3 flex gap-2.5 text-sm text-left",
        tone === "warn" ? "bg-late/10 border border-late/40" : "bg-regular-tint border border-regular/30",
        className
      )}
    >
      <Icon className={cn("w-4 h-4 mt-0.5 shrink-0", tone === "warn" ? "text-late" : "text-regular")} aria-hidden />
      <div className="min-w-0">
        <p className={cn("font-semibold", tone === "warn" ? "text-late" : "text-foreground")}>{title}</p>
        {children && <div className="mt-0.5 text-foreground/90 leading-snug">{children}</div>}
      </div>
    </div>
  );
}
