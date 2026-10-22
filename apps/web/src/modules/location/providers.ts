// Address autocomplete providers. Free text is active; Google Places is ready behind
// VITE_GOOGLE_PLACES_ENABLED + VITE_GOOGLE_MAPS_API_KEY (Places API (New), REST autocomplete + details).
import { env } from '@/env';
import type { ItemLocation } from './constants';
import { PLACES_COUNTRIES, PLACES_LANGUAGE } from './constants';

export interface PlaceSuggestion {
  placeId: string;
  text: string;
}

export interface LocationProvider {
  readonly enabled: boolean;
  suggest(query: string, sessionToken: string): Promise<PlaceSuggestion[]>;
  resolve(s: PlaceSuggestion, sessionToken: string): Promise<ItemLocation>;
}

const googleProvider: LocationProvider = {
  enabled: env.googlePlacesEnabled && !!env.googleMapsApiKey,

  async suggest(query, sessionToken) {
    if (query.trim().length < 3) return [];
    const res = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': env.googleMapsApiKey ?? '' },
      body: JSON.stringify({
        input: query,
        sessionToken,
        languageCode: PLACES_LANGUAGE,
        includedRegionCodes: PLACES_COUNTRIES,
      }),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as {
      suggestions?: { placePrediction?: { placeId: string; text: { text: string } } }[];
    };
    return (body.suggestions ?? [])
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<typeof p> => !!p)
      .map((p) => ({ placeId: p.placeId, text: p.text.text }));
  },

  async resolve(s, sessionToken) {
    const res = await fetch(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(s.placeId)}?sessionToken=${sessionToken}&languageCode=${PLACES_LANGUAGE}`,
      { headers: { 'X-Goog-Api-Key': env.googleMapsApiKey ?? '', 'X-Goog-FieldMask': 'id,formattedAddress,location' } },
    );
    if (!res.ok) return { text: s.text, placeId: s.placeId, provider: 'google' };
    const p = (await res.json()) as { formattedAddress?: string; location?: { latitude: number; longitude: number } };
    return {
      text: p.formattedAddress ?? s.text,
      lat: p.location?.latitude ?? null,
      lng: p.location?.longitude ?? null,
      placeId: s.placeId,
      provider: 'google',
    };
  },
};

export const locationProvider: LocationProvider = googleProvider;

/** Opens the phone's navigation app (coordinates when known, otherwise the text). */
export function navigationUrl(loc: ItemLocation): string {
  const q = loc.lat != null && loc.lng != null ? `${loc.lat},${loc.lng}` : loc.text;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
