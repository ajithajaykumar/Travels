import { Crosshair, MapPin } from 'lucide-react';

export type LocationCoordinates = { latitude: number; longitude: number };
export type TripLocation = { label: string; coordinates?: LocationCoordinates };

interface Props {
  kind: 'pickup' | 'destination';
  value: TripLocation;
  presets: readonly string[];
  locating: boolean;
  locationBusy: boolean;
  onChange: (location: TripLocation) => void;
  onLocate: () => void;
}

export function BookingLocationField({ kind, value, presets, locating, locationBusy, onChange, onLocate }: Props) {
  const id = `cab-${kind}`;
  const pickup = kind === 'pickup';
  const label = pickup ? 'Pickup location' : 'Destination';
  const locateLabel = pickup ? 'Use current location' : 'Use current drop-off location';

  return (
    <div className="home-trip-field">
      <label htmlFor={id}>{pickup ? 'From' : 'To'}</label>
      <div className="home-input-wrap">
        <button type="button" aria-label={locateLabel} title={locateLabel} disabled={locationBusy}
          onClick={onLocate} className="home-pickup-location">
          {locating ? <Crosshair className="animate-spin" aria-hidden="true" /> : <MapPin aria-hidden="true" />}
        </button>
        <input id={id} aria-label={label} list={`${id}-presets`} value={value.label}
          autoComplete={pickup ? undefined : 'off'}
          onChange={(event) => onChange({ label: event.target.value })}
          required maxLength={255} placeholder={label} className="home-field home-field-leading" />
      </div>
      <datalist id={`${id}-presets`}>{presets.map((place) => <option key={place} value={place} />)}</datalist>
    </div>
  );
}
