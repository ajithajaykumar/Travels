import { Crosshair, MapPin, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';

export type LocationCoordinates = { latitude: number; longitude: number };
export type TripLocation = { label: string; coordinates?: LocationCoordinates };
type Place = LocationCoordinates & { label: string };

type SearchResult = {
  value: TripLocation;
  places?: Place[];
  error?: string;
};

interface Props {
  kind: 'pickup' | 'destination';
  value: TripLocation;
  presets: readonly string[];
  locating: boolean;
  locationBusy: boolean;
  searchEnabled: boolean;
  onChange: (location: TripLocation) => void;
  onLocate: () => void;
}

export function BookingLocationField({
  kind, value, presets, locating, locationBusy, searchEnabled, onChange, onLocate,
}: Props) {
  const id = `cab-${kind}`;
  const pickup = kind === 'pickup';
  const label = pickup ? 'Pickup location' : 'Destination';
  const locateLabel = pickup ? 'Use current location' : 'Use current drop-off location';
  const controller = useRef<AbortController | null>(null);
  const [search, setSearch] = useState<SearchResult | null>(null);
  const activeSearch = search?.value === value ? search : null;
  const searching = Boolean(activeSearch && !activeSearch.places && !activeSearch.error);

  useEffect(() => () => controller.current?.abort(), []);

  function closeSearch() {
    controller.current?.abort();
    setSearch(null);
  }

  async function findAddress() {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setSearch({ value });
    try {
      const places = await apiRequest<Place[]>('/public/locations/search', {
        method: 'POST',
        body: JSON.stringify({ query: value.label.trim() }),
        signal: request.signal,
      });
      if (!request.signal.aborted) setSearch({ value, places });
    } catch {
      if (!request.signal.aborted) setSearch({ value, error: 'Address search is unavailable. You can keep the address you entered.' });
    }
  }

  return (
    <div className="home-trip-field" onKeyDown={(event) => {
      if (activeSearch && event.key === 'Escape') closeSearch();
    }}>
      <label htmlFor={id}>{pickup ? 'From' : 'To'}</label>
      <div className="home-input-wrap">
        <button type="button" aria-label={locateLabel} title={locateLabel} disabled={locationBusy}
          onClick={() => { closeSearch(); onLocate(); }} className="home-pickup-location">
          {locating ? <Crosshair className="animate-spin" aria-hidden="true" /> : <MapPin aria-hidden="true" />}
        </button>
        <input id={id} aria-label={label} list={`${id}-presets`} value={value.label}
          autoComplete={pickup ? undefined : 'off'}
          onChange={(event) => { closeSearch(); onChange({ label: event.target.value }); }}
          required maxLength={255} placeholder={label} className={`home-field home-field-leading${searchEnabled ? ' home-field-with-search' : ''}`} />
        {searchEnabled && (
          <button type="button" aria-label={`Find ${pickup ? 'pickup address' : 'drop-off address'}`}
            title="Look up this address" aria-expanded={Boolean(activeSearch)} aria-controls={activeSearch ? `${id}-matches` : undefined}
            disabled={value.label.trim().length < 3 || searching || locationBusy} onClick={findAddress}
            className="absolute inset-y-1 right-1 grid w-8 place-items-center rounded-lg text-blue-800 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40">
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {activeSearch && (
          <div id={`${id}-matches`} className="absolute left-0 top-full z-30 mt-2 w-full min-w-0 rounded-xl border border-blue-100 bg-white p-3 text-sm text-slate-700 shadow-lg sm:w-72" aria-label={`${label} search results`}>
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold" role="status">
                {searching ? 'Finding addresses…' : activeSearch.error || (activeSearch.places?.length ? 'Choose an address' : 'No matching addresses. You can keep the address you entered.')}
              </p>
              <button type="button" aria-label="Close address search" onClick={closeSearch} className="shrink-0 rounded-md p-2 hover:bg-slate-100">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {activeSearch.places?.length ? (
              <ul className="max-h-52 divide-y divide-slate-100 overflow-auto">
                {activeSearch.places.map(({ label: placeLabel, latitude, longitude }, index) => (
                  <li key={`${latitude},${longitude},${index}`}>
                    <button type="button" onClick={() => { closeSearch(); onChange({ label: placeLabel, coordinates: { latitude, longitude } }); }}
                      className="block min-h-11 w-full rounded-md px-2 py-2 text-left hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                      {placeLabel}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <a className="mt-2 inline-block text-xs text-slate-600 underline" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
          </div>
        )}
      </div>
      <datalist id={`${id}-presets`}>{presets.map((place) => <option key={place} value={place} />)}</datalist>
    </div>
  );
}
