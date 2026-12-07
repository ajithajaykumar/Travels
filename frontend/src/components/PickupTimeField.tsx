import { ArrowLeft, Check, ChevronDown, ChevronRight, Clock } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';

const hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
const minutes = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));

function parsePickupTime(input: string) {
  const parts = /^(\d{1,2})(?::(\d{1,2}))?\s*(am|pm)?$/i.exec(input.trim());
  if (!parts) return '';
  const hours = Number(parts[1]);
  const minutes = Number(parts[2] ?? '0');
  const period = parts[3]?.toLowerCase();
  if (minutes > 59 || (period ? hours < 1 || hours > 12 : hours > 23)) return '';
  const hours24 = period ? hours % 12 + (period === 'pm' ? 12 : 0) : hours;
  return `${String(hours24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

interface PickupTimeFieldProps {
  travelDate: string;
  value: string;
  onChange: (value: string) => void;
}

export function PickupTimeField({ travelDate, value, onChange }: PickupTimeFieldProps) {
  const id = useId();
  const listId = `${id}-times`;
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(value);
  const [placement, setPlacement] = useState<'above' | 'below' | null>(null);
  const [editing, setEditing] = useState(false);
  const [selectedHour, setSelectedHour] = useState('');
  const [highlighted, setHighlighted] = useState('');

  const now = Date.now();
  const isPast = (time: string) => Date.parse(`${travelDate}T${time}:00+05:30`) <= now;
  const choosingHour = !editing && !selectedHour;
  let options: string[];
  if (editing) {
    options = value && !isPast(value) ? [value] : [];
  } else if (selectedHour) {
    options = minutes.map((minute) => `${selectedHour}:${minute}`).filter((time) => !isPast(time));
  } else {
    options = hours.filter((hour) => !isPast(`${hour}:59`));
  }
  const stepLabel = choosingHour ? 'Choose hour' : selectedHour ? 'Choose minute' : 'Use typed time';
  const selectedOption = choosingHour ? value.slice(0, 2) : value;
  const activeIndex = options.indexOf(highlighted);
  const activeId = placement && activeIndex >= 0 ? `${listId}-${highlighted}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  function openDropdown() {
    const bounds = input.current?.getBoundingClientRect();
    if (!bounds) return;
    const spaceBelow = window.innerHeight - bounds.bottom;
    setPlacement(spaceBelow < 320 && bounds.top > spaceBelow ? 'above' : 'below');
  }

  function closeDropdown() {
    setPlacement(null);
    setEditing(false);
    setSelectedHour('');
    setHighlighted('');
  }

  function chooseTime(time: string) {
    onChange(time);
    setDraft(time);
    input.current?.setCustomValidity('');
    closeDropdown();
  }

  function chooseOption(option: string) {
    if (choosingHour) {
      setSelectedHour(option);
      setHighlighted(value.startsWith(`${option}:`) ? value : '');
      return;
    }
    chooseTime(option);
  }

  function returnToHours() {
    setHighlighted(selectedHour);
    setSelectedHour('');
  }

  function changeTime(event: ChangeEvent<HTMLInputElement>) {
    const text = event.currentTarget.value;
    const parsed = parsePickupTime(text);
    setDraft(text);
    onChange(parsed);
    event.currentTarget.setCustomValidity(text && !parsed ? 'Enter a time like 23:45.' : '');
    setEditing(Boolean(text.trim()));
    setSelectedHour('');
    setHighlighted('');
    if (!placement) openDropdown();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!placement) openDropdown();
      const nextIndex = event.key === 'ArrowDown'
        ? Math.min(activeIndex + 1, options.length - 1)
        : activeIndex < 0 ? options.length - 1 : Math.max(activeIndex - 1, 0);
      setHighlighted(options[nextIndex] ?? '');
    } else if (placement && event.key === 'Enter') {
      event.preventDefault();
      if (activeIndex >= 0) chooseOption(highlighted);
      else if (editing && options.length) chooseTime(options[0]);
      else if (options.length) setHighlighted(options[0]);
      else event.currentTarget.reportValidity();
    } else if (placement && event.key === 'Escape') {
      event.preventDefault();
      if (selectedHour) returnToHours();
      else closeDropdown();
    }
  }

  return (
    <div className="home-trip-field">
      <label htmlFor={id}>Time</label>
      <div className="home-input-wrap">
        <input
          ref={input}
          id={id}
          type="text"
          role="combobox"
          aria-label="Pickup time (IST)"
          aria-expanded={placement !== null}
          aria-controls={placement ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          maxLength={12}
          placeholder="Select Time"
          required
          value={draft}
          onChange={changeTime}
          onFocus={() => {
            setHighlighted(value.slice(0, 2));
            openDropdown();
          }}
          onClick={() => { if (!placement) openDropdown(); }}
          onBlur={() => {
            if (value) setDraft(value);
            closeDropdown();
          }}
          onKeyDown={handleKeyDown}
          className="home-field home-field-leading home-time-field tabular-nums"
        />
        <Clock aria-hidden="true" className="home-field-icon" />
        <ChevronDown aria-hidden="true" className="home-time-chevron" />
        {placement && (
          <div className={`absolute z-20 w-full rounded-xl border border-slate-200 bg-white p-1 shadow-elevated ${placement === 'above' ? 'bottom-full mb-2' : 'top-full mt-2'}`}>
            <div className="flex min-h-10 items-center gap-2 border-b border-slate-100 px-2.5 pb-1 text-sm">
              {selectedHour && (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label="Back to hours"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={returnToHours}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-blue-700 hover:bg-blue-50"
                >
                  <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                </button>
              )}
              <span aria-live="polite" className="flex-1">{stepLabel}</span>
              {selectedHour && <span className="rounded-md bg-blue-50 px-2 py-0.5 tabular-nums text-blue-800">Hour {selectedHour}</span>}
            </div>
            <ul
              key={stepLabel}
              id={listId}
              role="listbox"
              aria-label={stepLabel}
              data-lenis-prevent
              className="max-h-56 overflow-y-auto overscroll-contain py-1"
            >
              {options.map((option) => (
                <li
                  key={option}
                  id={`${listId}-${option}`}
                  role="option"
                  aria-selected={highlighted ? option === highlighted : option === selectedOption}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseOption(option)}
                  className="flex min-h-11 cursor-pointer items-center justify-between rounded-lg px-3 tabular-nums text-slate-800 hover:bg-slate-100 aria-selected:bg-blue-50 aria-selected:text-blue-800"
                >
                  {selectedHour ? option.slice(3) : option}
                  {choosingHour
                    ? <ChevronRight aria-hidden="true" className="h-4 w-4 text-slate-400" />
                    : option === value && <Check aria-hidden="true" className="h-4 w-4 text-blue-700" />}
                </li>
              ))}
            </ul>
            {options.length === 0 && (
              <p role="status" className="px-3 py-3 text-slate-600">
                {Date.parse(`${travelDate}T23:59:00+05:30`) <= now
                  ? 'Choose a later pickup date.'
                  : 'Type a future time, such as 23:45.'}
              </p>
            )}
            {!editing && options.length > 0 && (
              <p className="border-t border-slate-100 px-3 py-2 text-xs font-medium text-slate-600">
                You can also type a time, e.g. 23:45.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
