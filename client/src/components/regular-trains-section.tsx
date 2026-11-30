import { useState } from "react";
import { BellOff, CalendarClock, ChevronDown } from "lucide-react";
import { REGULAR_SECONDS_CHOICES, type RegularTrain } from "@shared/client-schema";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/segmented-control";
import { LinePill } from "@/components/journey-card";
import { daysLabel, fill, trainLabel, WeekdayToggles } from "@/components/regular-train";
import { cn } from "@/lib/utils";
import { useSettings } from "@/hooks/use-settings";
import { useRegularGone, useRegularTrains, type Direction } from "@/hooks/use-regular-train";
import { t, type Language } from "@/lib/i18n";

const DIRECTION_TITLE: Record<Direction, string> = { work: "dashboard.work.title", home: "dashboard.home.title" };

/**
 * Usual connections in the settings. Folded (the default) it only shows a small read-only card per direction; open,
 * one row per direction (days, remove with undo) and the two values that decide when Pendel-Pilot says something.
 * Usual connections are chosen on the dashboards; everything here is saved right away, outside the settings form.
 */
export function RegularTrainsSection({ language }: { language: Language }) {
  const regular = useRegularTrains();
  const [open, setOpen] = useState(false);
  const minutes = (seconds: number) => seconds / 60;

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
    <Card id="regular" className="bg-card border-border/70 shadow-sm rounded-xl">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="w-full flex items-center gap-3 px-6 pt-6 pb-3 text-left rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 text-base font-semibold leading-none tracking-tight">
              <CalendarClock className="w-4 h-4 text-muted-foreground" /> {t("regular.settings.title", language)}
            </div>
            {open && <p className="text-sm text-muted-foreground">{t("regular.settings.desc", language)}</p>}
          </div>
          <ChevronDown
            className={cn("w-5 h-5 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")}
            aria-hidden="true"
          />
        </button>
      </CollapsibleTrigger>

      {!open && (
        <CardContent className="space-y-2 pb-6">
          {(["work", "home"] as const).map((direction) => (
            <OverviewTile key={direction} direction={direction} language={language} />
          ))}
        </CardContent>
      )}

      <CollapsibleContent>
      <CardContent className="space-y-5">
        {(["work", "home"] as const).map((direction) => (
          <DirectionRow key={direction} direction={direction} language={language} />
        ))}

        <div className="space-y-2 border-t border-border/70 pt-4">
          <p className="text-sm font-medium">{t("regular.settings.threshold", language)}</p>
          <SegmentedControl
            ariaLabel={t("regular.settings.threshold", language)}
            value={String(regular.thresholdSeconds)}
            onChange={(value) => regular.setThreshold(Number(value))}
            options={REGULAR_SECONDS_CHOICES.map((seconds) => ({
              value: String(seconds),
              label: fill(t("regular.settings.plus", language), { n: minutes(seconds) }),
            }))}
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">{t("regular.settings.window", language)}</p>
          <SegmentedControl
            ariaLabel={t("regular.settings.window", language)}
            value={String(regular.windowSeconds)}
            onChange={(value) => regular.setWindow(Number(value))}
            options={REGULAR_SECONDS_CHOICES.map((seconds) => ({
              value: String(seconds),
              label: fill(t("regular.settings.plusMinus", language), { n: minutes(seconds) }),
            }))}
          />
          <p className="text-sm text-muted-foreground">{t("regular.settings.window.desc", language)}</p>
        </div>

        <div className="flex items-start gap-3 border-t border-border/70 pt-4 text-muted-foreground">
          <BellOff className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />
          <div>
            <p className="text-sm font-medium">{t("regular.settings.push", language)}</p>
            <p className="text-sm">{t("regular.settings.push.desc", language)}</p>
          </div>
        </div>
      </CardContent>
      </CollapsibleContent>
    </Card>
    </Collapsible>
  );
}

/**
 * Folded view: one small read-only card per direction. The weekdays sit as markers in the top line, next to the
 * direction; below them line, time and departure station.
 */
function OverviewTile({ direction, language }: { direction: Direction; language: Language }) {
  const regular = useRegularTrains();
  const { data: settings } = useSettings();
  const train = regular.train(direction);
  const station = direction === "work" ? settings?.homeStationName : settings?.workStationName;
  return (
    <div className="rounded-lg bg-secondary/60 px-3 py-2 space-y-1.5">
      <div className="flex items-center gap-2">
        <p className="flex-1 min-w-0 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {t(DIRECTION_TITLE[direction], language)}
        </p>
        {train && (
          <>
            <span className="sr-only">{daysLabel(train.days, language)}</span>
            <span className="flex shrink-0 gap-[2px]" aria-hidden>
              {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                <span
                  key={day}
                  className={cn(
                    "w-[1.125rem] h-5 rounded-[3px] text-[10px] font-medium flex items-center justify-center",
                    train.days.includes(day) ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground"
                  )}
                >
                  {/* Two letters fit the small marker in both languages (Mo, Tu … / Mo, Di …). */}
                  {t(`regular.day.${day}`, language).slice(0, 2)}
                </span>
              ))}
            </span>
          </>
        )}
      </div>
      {train ? (
        <div className="flex items-center gap-2">
          <LinePill leg={{ lineName: train.lineName, departure: "", plannedDeparture: "", delay: null }} platformLabel="" />
          <span className="font-mono-numbers text-sm font-semibold">{train.departure}</span>
          {station && (
            <span className="flex-1 min-w-0 truncate text-sm text-muted-foreground">
              {fill(t("regular.dialog.from", language), { station })}
            </span>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("regular.settings.none", language)}</p>
      )}
    </div>
  );
}

function DirectionRow({ direction, language }: { direction: Direction; language: Language }) {
  const regular = useRegularTrains();
  const { data: settings } = useSettings();
  const train = regular.train(direction);
  const gone = useRegularGone(direction, train);
  // The train just removed here, for "Undo" while the page is open.
  const [removed, setRemoved] = useState<RegularTrain | null>(null);
  const station = direction === "work" ? settings?.homeStationName : settings?.workStationName;
  const title = t(DIRECTION_TITLE[direction], language);

  return (
    <div className="space-y-2">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
      {train ? (
        <div className="rounded-lg bg-secondary/60 px-3 py-3 space-y-3">
          <div className="flex items-center gap-2">
            <LinePill leg={{ lineName: train.lineName, departure: "", plannedDeparture: "", delay: null }} platformLabel="" />
            <span className="font-mono-numbers text-base font-semibold">{train.departure}</span>
            <span className="flex-1 min-w-0 truncate text-sm text-muted-foreground">
              {station && fill(t("regular.dialog.from", language), { station })}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="shrink-0 px-2 text-destructive hover:text-destructive"
              onClick={() => {
                setRemoved(train);
                regular.set(direction, undefined);
              }}
            >
              {t("regular.settings.remove", language)}
            </Button>
          </div>
          {gone && <p className="text-sm font-medium text-late">{fill(t("regular.hint.gone", language), { train: trainLabel(train) })}</p>}
          <WeekdayToggles
            days={train.days}
            // A regular train needs at least one day; removing it is what "Remove" is for.
            onChange={(days) => days.length > 0 && regular.set(direction, { ...train, days })}
          />
        </div>
      ) : removed ? (
        <div className="rounded-lg bg-secondary/60 px-3 py-1.5 flex items-center gap-3 text-sm">
          <span className="flex-1">{t("regular.settings.removed", language)}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-primary"
            onClick={() => {
              regular.set(direction, removed);
              setRemoved(null);
            }}
          >
            {t("regular.settings.undo", language)}
          </Button>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-sm text-muted-foreground">
          {fill(t("regular.settings.empty", language), { direction: title })}
        </p>
      )}
    </div>
  );
}
