import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { CommuteSuggestion, Station } from "@shared/routes";
import { fixedSecondsOf, sideNeedsAddress, type InsertSettings } from "@shared/client-schema";
import { loadSettings } from "@/lib/settings-storage";
import { ErrorFactory, isAppError } from "@/lib/app-error";
import { apiGet, apiPost } from "@/lib/api-client";
import { TRAVEL_MODES } from "@/lib/glance";
import { laterAnchor, mergeSuggestions, reachableBy, uniqueConnections } from "@/lib/plan";

/** Transitous returns no stops for one- or two-letter prefixes. */
export const STATION_SEARCH_MIN_CHARS = 3;

/** Number of connection options requested from /api/journeys/calculate by the classic view and Glance. */
export const JOURNEY_RESULTS = 5;
/** Automatic refresh interval of the dashboards; data older than this is reloaded on returning to the app. */
const REFRESH_MS = 5 * 60_000;

interface ApiStation {
  id: string;
  name?: string;
  lat: number;
  lon: number;
}

interface ApiTransportTiming {
  departureTime: string;
  arrivalTime: string;
  plannedDepartureTime?: string;
  plannedArrivalTime?: string;
  departureDelaySec?: number;
}

interface ApiCanonicalJourney {
  homeStation: ApiStation;
  workStation: ApiStation;
  transportWork?: ApiTransportTiming;
  transportHome?: ApiTransportTiming;
  routeHomeWalkSec: number;
  routeHomeBikeSec: number;
  routeWorkWalkSec: number;
  routeWorkBikeSec: number;
  homeAddressWalkTime: string;
  homeAddressBikeTime: string;
  workAddressWalkTime: string;
  workAddressBikeTime: string;
}

interface ApiTransportLeg {
  lineName: string;
  departureTime: string;
  plannedDepartureTime?: string;
  departureDelaySec?: number;
  departurePlatform?: string;
  plannedDeparturePlatform?: string;
  arrivalTime?: string;
  plannedArrivalTime?: string;
  departureStopName?: string;
  arrivalStopName?: string;
}

interface ApiJourneyOption {
  journey: ApiCanonicalJourney;
  legs?: ApiTransportLeg[];
  lineName?: string;
  transfers?: number;
  departurePlatform?: string;
  plannedDeparturePlatform?: string;
}

interface ApiCalculateResult {
  options: ApiJourneyOption[];
}

/**
 * Map a canonical backend journey onto the card model. For journeys to work the user leaves home,
 * for journeys home the user leaves work, so the "leave" times come from the matching address side
 * and the "arrive" times from the opposite one.
 */
export function toCommuteSuggestion(option: ApiJourneyOption, destination: "work" | "home"): CommuteSuggestion {
  const j = option.journey;
  const transport = destination === "work" ? j.transportWork : j.transportHome;
  if (!transport) {
    throw ErrorFactory.transportInvalidResponse(new Error("Journey is missing its transport segment"));
  }
  const [origin, target] = destination === "work" ? [j.homeStation, j.workStation] : [j.workStation, j.homeStation];

  return {
    journey: {
      origin: origin.name ?? origin.id,
      destination: target.name ?? target.id,
      departure: transport.departureTime,
      arrival: transport.arrivalTime,
      delay: transport.departureDelaySec ? Math.round(transport.departureDelaySec / 60) : 0,
      plannedDeparture: transport.plannedDepartureTime ?? transport.departureTime,
      plannedArrival: transport.plannedArrivalTime ?? transport.arrivalTime,
      lineName: option.lineName ?? "",
      legs: (option.legs?.length
        ? option.legs
        : [
            {
              lineName: option.lineName ?? "",
              departureTime: transport.departureTime,
              plannedDepartureTime: transport.plannedDepartureTime,
              departureDelaySec: transport.departureDelaySec,
              departurePlatform: option.departurePlatform,
              plannedDeparturePlatform: option.plannedDeparturePlatform,
              arrivalTime: transport.arrivalTime,
              plannedArrivalTime: transport.plannedArrivalTime,
            },
          ]
      ).map((leg) => ({
        lineName: leg.lineName,
        departure: leg.departureTime,
        plannedDeparture: leg.plannedDepartureTime ?? leg.departureTime,
        delay: leg.departureDelaySec === undefined ? null : Math.round(leg.departureDelaySec / 60),
        ...(leg.departurePlatform ? { platform: leg.departurePlatform } : {}),
        ...(leg.plannedDeparturePlatform ? { plannedPlatform: leg.plannedDeparturePlatform } : {}),
        ...(leg.arrivalTime ? { arrival: leg.arrivalTime } : {}),
        ...(leg.plannedArrivalTime ? { plannedArrival: leg.plannedArrivalTime } : {}),
        ...(leg.departureStopName ? { origin: leg.departureStopName } : {}),
        ...(leg.arrivalStopName ? { destination: leg.arrivalStopName } : {}),
      })),
    },
    walkTimeMinutes: Math.round((destination === "work" ? j.routeHomeWalkSec : j.routeWorkWalkSec) / 60),
    bikeTimeMinutes: Math.round((destination === "work" ? j.routeHomeBikeSec : j.routeWorkBikeSec) / 60),
    leaveHomeWalkTime: destination === "work" ? j.homeAddressWalkTime : j.workAddressWalkTime,
    leaveHomeBikeTime: destination === "work" ? j.homeAddressBikeTime : j.workAddressBikeTime,
    arriveWalkMinutes: Math.round((destination === "work" ? j.routeWorkWalkSec : j.routeHomeWalkSec) / 60),
    arriveBikeMinutes: Math.round((destination === "work" ? j.routeWorkBikeSec : j.routeHomeBikeSec) / 60),
    arriveWalkTime: destination === "work" ? j.workAddressWalkTime : j.homeAddressWalkTime,
    arriveBikeTime: destination === "work" ? j.workAddressBikeTime : j.homeAddressBikeTime,
    finalDestinationType: destination,
  };
}

export function useStationSearch(query: string) {
  return useQuery({
    queryKey: ["transport", "stations", query],
    queryFn: async (): Promise<Station[]> => {
      if (!query || query.length < STATION_SEARCH_MIN_CHARS) return [];

      const stations = await apiGet<ApiStation[]>("/api/stations/search", { query, limit: 10 }, "transport");
      return stations
        .filter((s) => s.id && s.name)
        .map((s) => ({ id: s.id, name: s.name!, location: { latitude: s.lat, longitude: s.lon } }));
    },
    enabled: query.length >= STATION_SEARCH_MIN_CHARS,
    staleTime: 1000 * 60 * 5,
  });
}

/**
 * Calculate ISO8601 timestamp from HH:MM format
 * Uses Europe/Berlin timezone and handles today/tomorrow logic
 * @param timeString - Time in HH:MM format (24-hour)
 * @returns ISO8601 timestamp string
 */
function calculateIsoTimestamp(timeString: string): string {
  const [hours, minutes] = timeString.split(':').map(Number);
  
  // Get current time in Europe/Berlin timezone
  const now = new Date();
  const berlinTime = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Berlin' }));
  
  // Create a new date object for the selected time today
  const selectedDate = new Date(berlinTime);
  selectedDate.setHours(hours, minutes, 0, 0);
  
  // If the selected time has already passed today, use tomorrow's date
  if (selectedDate < berlinTime) {
    selectedDate.setDate(selectedDate.getDate() + 1);
  }
  
  // Convert to ISO8601 format
  return selectedDate.toISOString();
}

/** Station coordinates exist only for stations picked since they were stored; older profiles omit them. */
function stationLocation(field: string, latitude: number | undefined, longitude: number | undefined) {
  return latitude !== undefined && longitude !== undefined ? { [field]: { latitude, longitude } } : {};
}

/**
 * Coordinates of one side's address for the request: undefined when that side is not routed (both modes fixed),
 * null when it is routed but the address has not been located yet.
 */
function addressCoordinates(settings: InsertSettings, side: "home" | "work") {
  if (!sideNeedsAddress(settings, side)) return undefined;
  const [latitude, longitude] = side === "home" ? [settings.homeLat, settings.homeLon] : [settings.workLat, settings.workLon];
  return latitude !== undefined && longitude !== undefined ? { latitude, longitude } : null;
}

/** Fixed address <-> platform times, per side and mode; omitted when every way is routed. */
function fixedDurations(settings: InsertSettings) {
  const durations = {
    homeWalkSec: fixedSecondsOf(settings, "home", "walk"),
    homeBikeSec: fixedSecondsOf(settings, "home", "bike"),
    workWalkSec: fixedSecondsOf(settings, "work", "walk"),
    workBikeSec: fixedSecondsOf(settings, "work", "bike"),
  };
  const set = Object.fromEntries(Object.entries(durations).filter(([, seconds]) => seconds !== undefined));
  return Object.keys(set).length > 0 ? { fixedDurations: set } : {};
}

/** Time anchor for a journey search: now, or a fixed departure/arrival instant (ISO 8601). */
export type JourneyAnchor = { kind: "now" } | { kind: "departure" | "arrival"; time: string };

export interface FetchJourneyOptions {
  results?: number;
  /** Overrides the saved "exclude long-distance trains" preference. */
  excludeLongDistance?: boolean;
}

export async function fetchJourneys(
  destination: "work" | "home",
  timePlanning: "now" | "later" = "now",
  arrivalDeparture: "arrival" | "departure" = "arrival",
  selectedTime: string = ""
): Promise<CommuteSuggestion[]> {
  const anchor: JourneyAnchor =
    timePlanning === "later" && selectedTime
      ? { kind: arrivalDeparture, time: calculateIsoTimestamp(selectedTime) }
      : { kind: "now" };
  return fetchJourneysAt(destination, anchor);
}

export async function fetchJourneysAt(
  destination: "work" | "home",
  anchor: JourneyAnchor,
  options: FetchJourneyOptions = {}
): Promise<CommuteSuggestion[]> {
  const settings = loadSettings();
  if (!settings) {
    throw ErrorFactory.settingsNotConfigured();
  }

  if (!settings.homeStationId || !settings.workStationId) {
    throw ErrorFactory.transportStationsNotSet();
  }

  const homeAddress = addressCoordinates(settings, "home");
  const workAddress = addressCoordinates(settings, "work");
  if (homeAddress === null || workAddress === null) {
    throw ErrorFactory.settingsNotConfigured(new Error("Addresses have not been located yet"));
  }

  const time =
    anchor.kind === "now"
      ? { departureTime: new Date().toISOString() }
      : { [anchor.kind === "departure" ? "departureTime" : "arrivalTime"]: anchor.time };

  try {
    const result = await apiPost<ApiCalculateResult>(
      "/api/journeys/calculate",
      {
        homeStationId: settings.homeStationId,
        workStationId: settings.workStationId,
        ...(homeAddress ? { homeAddress } : {}),
        ...(workAddress ? { workAddress } : {}),
        ...stationLocation("homeStationLocation", settings.homeStationLat, settings.homeStationLon),
        ...stationLocation("workStationLocation", settings.workStationLat, settings.workStationLon),
        direction: destination,
        ...time,
        results: options.results ?? JOURNEY_RESULTS,
        excludeLongDistance: options.excludeLongDistance ?? settings.excludeFernverkehr === 1,
        buffers: {
          bufferLeaveHomeSec: settings.homeLeavingBufferSeconds,
          bufferLeaveWorkSec: settings.workLeavingBufferSeconds,
          bufferBikeHomeSec: settings.homeBikeBufferSeconds,
          bufferBikeWorkSec: settings.workBikeBufferSeconds,
          bufferBikeParkingHomeSec: settings.homeBikeParkingSeconds,
          bufferBikeParkingWorkSec: settings.workBikeParkingSeconds,
        },
        ...fixedDurations(settings),
      },
      "transport"
    );

    if (!result.options || result.options.length === 0) {
      throw ErrorFactory.transportNoJourneys();
    }

    return result.options.map((option) => toCommuteSuggestion(option, destination));
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }
    throw ErrorFactory.unknownError(error);
  }
}

export function useJourneys(
  destination: "work" | "home",
  timePlanning: "now" | "later" = "now",
  arrivalDeparture: "arrival" | "departure" = "arrival",
  selectedTime: string = ""
) {
  return useQuery({
    queryKey: ["transport", "journeys", destination, timePlanning, arrivalDeparture, selectedTime],
    queryFn: () => fetchJourneys(destination, timePlanning, arrivalDeparture, selectedTime),
    refetchInterval: 300000, // 5 minutes (reduced from 30 seconds)
    refetchIntervalInBackground: false, // Don't refetch when tab is inactive
  });
}

/**
 * Hook for journeys with manual refresh capability
 * Returns additional refresh function and lastUpdated timestamp
 */
export function useJourneysWithRefresh(
  destination: "work" | "home",
  timePlanning: "now" | "later" = "now",
  arrivalDeparture: "arrival" | "departure" = "arrival",
  selectedTime: string = "",
  /** Read at fetch time: planned departure the "now" list has to reach (remembered connection, regular train). */
  through?: () => string | undefined
) {
  const query = useQuery({
    queryKey: ["transport", "journeys", destination, timePlanning, arrivalDeparture, selectedTime],
    // "Now" pages on until enough connections can still be made (see fetchPlanJourneys).
    queryFn: () =>
      timePlanning === "now"
        ? fetchPlanJourneys(destination, { kind: "now" }, undefined, JOURNEY_RESULTS, Date.now, { through: through?.() })
        : fetchJourneys(destination, timePlanning, arrivalDeparture, selectedTime),
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
    // No refresh runs while the app is in the background; coming back to it reloads data older than that.
    staleTime: REFRESH_MS,
    refetchOnWindowFocus: true,
  });

  return {
    ...query,
    refresh: () => query.refetch(),
    lastUpdated: query.dataUpdatedAt,
  };
}

/** Extra pages "now" may load to fill the planner with connections that can still be made. */
const NOW_FILL_PAGES = 2;
/** Further pages allowed to reach a connection that must be included (see `through`). */
const THROUGH_EXTRA_PAGES = 2;

export interface PlanFetchOptions {
  /**
   * Planned departure (ISO 8601) the list has to reach, e.g. of the connection remembered in Glance or of today's
   * regular train, so it is part of every load and not only when the first load happened to page far enough.
   */
  through?: string;
}

/** Latest departure in the list (epoch ms); what a load has covered. */
export function coveredUntil(suggestions: CommuteSuggestion[]): number {
  return suggestions.reduce((latest, suggestion) => Math.max(latest, Date.parse(suggestion.journey.departure)), -Infinity);
}

/**
 * "Now" request for every view. For "now", trains leaving in the next minutes are often out of reach already (you
 * have to leave home before them), so the request pages on until `results` connections remain that walk
 * or bike can still make; the view then shows those plus the most recently missed one.
 */
export async function fetchPlanJourneys(
  destination: "work" | "home",
  anchor: JourneyAnchor,
  /** Undefined uses the saved preference. */
  excludeLongDistance: boolean | undefined,
  results: number,
  now: () => number = Date.now,
  { through }: PlanFetchOptions = {}
): Promise<CommuteSuggestion[]> {
  let list = uniqueConnections(await fetchJourneysAt(destination, anchor, { results, excludeLongDistance }));
  if (anchor.kind !== "now") return list;

  const throughMs = through ? Date.parse(through) : NaN;
  const pages = Number.isNaN(throughMs) ? NOW_FILL_PAGES : NOW_FILL_PAGES + THROUGH_EXTRA_PAGES;
  for (let page = 0; page < pages; page++) {
    const reachable = list.filter((suggestion) => reachableBy(suggestion, TRAVEL_MODES, now())).length;
    const reachedThrough = Number.isNaN(throughMs) || coveredUntil(list) >= throughMs;
    const next = laterAnchor(list);
    if ((reachable >= results && reachedThrough) || !next) break;
    list = uniqueConnections(mergeSuggestions(list, await fetchJourneysAt(destination, next, { results, excludeLongDistance })));
  }
  return list;
}

/**
 * Journeys for the desktop planning view: explicit time anchor (paging moves it) and long-distance filter,
 * keeping the previous list on screen while the next page loads.
 */
export function usePlanJourneys(
  destination: "work" | "home",
  anchor: JourneyAnchor,
  excludeLongDistance: boolean,
  /** Loaded per request; the planner shows as many of them as fit on screen. */
  results: number,
  /** Read at fetch time: planned departure a "now" load has to reach (the regular train, see fetchPlanJourneys). */
  through?: () => string | undefined
) {
  const query = useQuery({
    queryKey: ["transport", "plan", destination, anchor, excludeLongDistance, results],
    queryFn: () => fetchPlanJourneys(destination, anchor, excludeLongDistance, results, Date.now, { through: through?.() }),
    placeholderData: keepPreviousData,
    refetchInterval: 300000,
    refetchIntervalInBackground: false,
  });

  return {
    ...query,
    refresh: () => query.refetch(),
    lastUpdated: query.dataUpdatedAt,
  };
}

/**
 * Glance: the connections leaving from a followed connection's planned departure (a minute before it), so a remembered
 * or usual connection stays loaded, with real-time tracks and transfers, after it has left and no longer appears in
 * a load from now. Only while `enabled` (from shortly before it leaves until it has arrived).
 */
export function useFollowJourneys(destination: "work" | "home", plannedDeparture: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["transport", "follow", destination, plannedDeparture],
    queryFn: async () =>
      uniqueConnections(
        await fetchJourneysAt(
          destination,
          { kind: "departure", time: new Date(Date.parse(plannedDeparture!) - 60_000).toISOString() },
          { results: 3 }
        )
      ),
    enabled: enabled && !!plannedDeparture,
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
    staleTime: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
}
