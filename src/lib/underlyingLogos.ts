export interface UnderlyingLogo {
  file: string;
  name: string;
  kind?: 'index' | 'stock';
  wikidata?: string;
  commons?: string;
  source?: string;
  via?: 'commons' | 'site-icon';
}

const BASE = '/brand/underlyings';

let manifest: Record<string, UnderlyingLogo> | null = null;
let inflight: Promise<Record<string, UnderlyingLogo>> | null = null;

export function loadUnderlyingLogos(): Promise<Record<string, UnderlyingLogo>> {
  if (manifest) return Promise.resolve(manifest);
  if (inflight) return inflight;
  if (typeof fetch !== 'function') return Promise.resolve({});
  inflight = fetch(`${BASE}/manifest.json`)
    .then(response => (response.ok ? response.json() : {}))
    .then((data: Record<string, UnderlyingLogo>) => {
      manifest = data && typeof data === 'object' ? data : {};
      return manifest;
    })
    .catch(() => {
      manifest = {};
      return manifest;
    });
  return inflight;
}

export function underlyingLogoUrl(symbol: string): string | null {
  const entry = manifest?.[(symbol || '').trim().toUpperCase()];
  return entry ? `${BASE}/${entry.file}` : null;
}
