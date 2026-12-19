/**
 * National Weather Service forecast for College Station, TX.
 *
 * Gives CampusRadar quick outdoor context (sunny afternoon vs. rain tonight)
 * using the free, unauthenticated api.weather.gov JSON API. Never throws.
 */

import type { Logger, WeatherPeriod } from '@/types.ts';
import { consoleLogger, describeError, getJson, type RequestOptions } from '@/core/http.ts';

export const NWS_POINTS_URL = 'https://api.weather.gov/points/30.6187,-96.3365';

interface NwsPointsResponse {
  properties?: {
    forecast?: string;
  };
}

interface NwsPeriod {
  name?: string;
  startTime?: string;
  isDaytime?: boolean;
  temperature?: number;
  temperatureUnit?: string;
  shortForecast?: string;
  probabilityOfPrecipitation?: { value?: number | null };
}

interface NwsForecastResponse {
  properties?: {
    periods?: NwsPeriod[];
  };
}

export function mapWeatherPeriods(data: NwsForecastResponse, limit = 6): WeatherPeriod[] {
  const periods = data.properties?.periods ?? [];
  const mapped: WeatherPeriod[] = [];
  for (const period of periods) {
    if (
      typeof period.name !== 'string'
      || typeof period.temperature !== 'number'
      || typeof period.shortForecast !== 'string'
      || typeof period.startTime !== 'string'
    ) {
      continue;
    }
    const precipRaw = period.probabilityOfPrecipitation?.value;
    mapped.push({
      name: period.name,
      temperature: period.temperature,
      temperatureUnit: period.temperatureUnit ?? 'F',
      shortForecast: period.shortForecast,
      precipChance: typeof precipRaw === 'number' && Number.isFinite(precipRaw) ? Math.round(precipRaw) : null,
      isDaytime: period.isDaytime !== false,
      startTime: period.startTime,
    });
    if (mapped.length >= limit) break;
  }
  return mapped;
}

export interface WeatherOptions extends RequestOptions {
  log?: Logger;
  limit?: number;
}

export async function fetchCampusWeather(options: WeatherOptions = {}): Promise<WeatherPeriod[]> {
  const log = options.log ?? consoleLogger;
  try {
    const { data: points } = await getJson<NwsPointsResponse>(NWS_POINTS_URL, {
      ...options,
      headers: { accept: 'application/geo+json, application/json', ...options.headers },
    });
    const forecastUrl = points.properties?.forecast;
    if (typeof forecastUrl !== 'string' || !forecastUrl.startsWith('https://api.weather.gov/')) {
      throw new Error('NWS points response did not return a valid forecast URL');
    }
    const { data: forecast } = await getJson<NwsForecastResponse>(forecastUrl, {
      ...options,
      headers: { accept: 'application/geo+json, application/json', ...options.headers },
    });
    const periods = mapWeatherPeriods(forecast, options.limit ?? 6);
    log.info(`[weather] fetched ${periods.length} College Station forecast period(s)`);
    return periods;
  } catch (err) {
    log.warn(`[weather] unavailable: ${describeError(err)}`);
    return [];
  }
}
