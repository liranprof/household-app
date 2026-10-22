import { useEffect, useMemo, useState } from 'react';
import type { ItemLocation } from './constants';
import { PLACES_DEBOUNCE_MS } from './constants';
import { locationProvider, navigationUrl, type PlaceSuggestion } from './providers';

/** Free text (no coordinates) or, when Google Places is enabled, an autocompleted address with coordinates. */
export function LocationInput({ value, onChange }: { value: ItemLocation | null; onChange: (v: ItemLocation | null) => void }) {
  const [text, setText] = useState(value?.text ?? '');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const sessionToken = useMemo(() => crypto.randomUUID(), []);

  useEffect(() => setText(value?.text ?? ''), [value?.text]);

  useEffect(() => {
    if (!locationProvider.enabled || !navigator.onLine || text === value?.text) return;
    const t = setTimeout(() => {
      locationProvider.suggest(text, sessionToken).then(setSuggestions).catch(() => setSuggestions([]));
    }, PLACES_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text, value?.text, sessionToken]);

  return (
    <div className="field" style={{ position: 'relative' }}>
      <span>מיקום</span>
      <div className="row nowrap">
        <input
          className="input"
          value={text}
          placeholder="כתובת או שם מקום"
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            // free text: keep what was typed, without coordinates
            setTimeout(() => {
              if (text.trim() !== (value?.text ?? '')) onChange(text.trim() ? { text: text.trim(), provider: 'free_text' } : null);
              setSuggestions([]);
            }, 150);
          }}
        />
        {value?.text && (
          <a className="btn small" href={navigationUrl(value)} target="_blank" rel="noreferrer">
            ניווט
          </a>
        )}
      </div>
      {suggestions.length > 0 && (
        <div className="card stack" style={{ position: 'absolute', top: '100%', insetInline: 0, zIndex: 5, padding: 4 }}>
          {suggestions.map((s) => (
            <button
              key={s.placeId}
              type="button"
              className="btn ghost"
              style={{ textAlign: 'start' }}
              onMouseDown={async (e) => {
                e.preventDefault();
                const loc = await locationProvider.resolve(s, sessionToken);
                setText(loc.text);
                setSuggestions([]);
                onChange(loc);
              }}
            >
              {s.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
