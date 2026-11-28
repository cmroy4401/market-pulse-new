import { getLatestTradingSessionDate, marketParts } from '../../lib/marketSession';

export interface FlowDataAge {
  aged: boolean;
  date: string;
}

export function describeDataAge(readingAt: number, now: number = Date.now()): FlowDataAge {
  const date = marketParts(readingAt).dateKey;
  return { aged: date < getLatestTradingSessionDate(new Date(now)), date };
}
