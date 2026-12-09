/**
 * Frontend instrument types + re-exports.
 * Actual data lives in instruments.data.mjs (plain ESM) so the Node
 * server can import it without TypeScript / strip-types.
 */
export interface InstrumentInfo {
  symbol: string;
  name: string;
  instrumentKey: string;
  isIndex?: boolean;
}

export {
  TRACKED_INDICES,
  TRACKED_SECTOR_INDICES,
  TRACKED_STOCKS,
  ALL_INSTRUMENTS,
} from './instruments.data.mjs';
