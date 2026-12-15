import { divIcon, map, marker, polyline, tileLayer, type LatLngTuple, type Map as LeafletMap } from 'leaflet';
import { LocateFixed, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import 'leaflet/dist/leaflet.css';
import './RoutePreviewMap.css';

interface RouteMapProps {
  coordinates: [number, number][];
  pickup: string;
  destination: string;
}

function addEndpoint(routeMap: LeafletMap, position: LatLngTuple, kind: 'pickup' | 'destination', location: string) {
  const label = kind === 'pickup' ? 'Pickup' : 'Destination';
  const content = document.createElement('div');
  const title = document.createElement('strong');
  const address = document.createElement('div');
  title.textContent = label;
  address.textContent = location;
  content.append(title, address);

  const pin = divIcon({
    className: `route-map-pin route-map-pin-${kind}`,
    html: '<span aria-hidden="true"></span>',
    iconSize: [26, 30],
    iconAnchor: [13, 27],
    popupAnchor: [0, -25],
  });
  const endpoint = marker(position, { icon: pin, title: `${label} marker` })
    .addTo(routeMap)
    .bindPopup(content, { maxWidth: 240, autoPanPaddingTopLeft: [14, 14], autoPanPaddingBottomRight: [58, 20] });
  endpoint.getElement()?.setAttribute('aria-label', `${label} marker`);
}

function MapControl({ label, onClick, children, buttonRef }: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={buttonRef} type="button" title={label} aria-label={label} onClick={onClick} className="route-map-control">
      {children}
    </button>
  );
}

function RouteMapCanvas({ coordinates, pickup, destination, expanded, toggleExpanded, fullscreenButton }: RouteMapProps & {
  expanded: boolean;
  toggleExpanded: () => void;
  fullscreenButton: Ref<HTMLButtonElement>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const fitRoute = useRef<(() => void) | null>(null);
  const [tileStatus, setTileStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');

  useEffect(() => {
    const element = container.current;
    if (!element || coordinates.length < 2) return;
    const points = coordinates.map(([longitude, latitude]): LatLngTuple => [latitude, longitude]);
    const routeMap = map(element, { zoomControl: false, zoomAnimation: false, scrollWheelZoom: false, trackResize: false });
    mapRef.current = routeMap;

    polyline(points, { color: '#fff', weight: 9, opacity: 0.9, interactive: false }).addTo(routeMap);
    const line = polyline(points, { color: '#1d4ed8', weight: 5.5, interactive: false }).addTo(routeMap);
    const bounds = line.getBounds();
    const recenter = () => routeMap.fitBounds(bounds, {
      paddingTopLeft: [28, 38],
      paddingBottomRight: [60, 28],
      maxZoom: 16,
      animate: false,
    });
    fitRoute.current = recenter;
    recenter();
    addEndpoint(routeMap, points[0], 'pickup', pickup);
    addEndpoint(routeMap, points[points.length - 1], 'destination', destination);

    let tileLoaded = false;
    const tiles = tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://www.openstreetmap.org/fixthemap">Fix the map</a>',
    });
    tiles.on('loading', () => {
      tileLoaded = false;
      setTileStatus('loading');
    });
    tiles.on('tileload', () => { tileLoaded = true; });
    tiles.on('load', () => {
      setTileStatus(tileLoaded ? 'ready' : 'unavailable');
    });
    tiles.addTo(routeMap);

    const resize = new ResizeObserver(() => {
      if (!element.clientWidth || !element.clientHeight) return;
      routeMap.invalidateSize({ pan: false, debounceMoveend: true });
      recenter();
    });
    resize.observe(element);

    return () => {
      resize.disconnect();
      tiles.off();
      routeMap.remove();
      mapRef.current = null;
      fitRoute.current = null;
    };
  }, [coordinates, pickup, destination]);

  const fullscreenLabel = expanded ? 'Exit fullscreen' : 'Fullscreen';
  return (
    <div className={`route-map-frame ${expanded ? 'route-map-frame-expanded' : 'route-map-inline-size'}`}>
      <div ref={container} role="region" aria-label="Estimated driving route map" className="route-map-canvas" />
      <div className="route-map-actions" role="group" aria-label="Map controls">
        <div className="route-map-zoom">
          <MapControl label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Plus aria-hidden="true" /></MapControl>
          <MapControl label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Minus aria-hidden="true" /></MapControl>
        </div>
        <MapControl label="Recenter route" onClick={() => fitRoute.current?.()}><LocateFixed aria-hidden="true" /></MapControl>
        <MapControl label={fullscreenLabel} onClick={toggleExpanded} buttonRef={fullscreenButton}>
          {expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
        </MapControl>
      </div>
      {tileStatus !== 'ready' && (
        <div className="route-map-status" role="status">
          {tileStatus === 'loading' ? 'Loading map tiles…' : 'Map background unavailable. The route is still visible.'}
        </div>
      )}
    </div>
  );
}

export default function RoutePreviewMap(props: RouteMapProps) {
  const [expanded, setExpanded] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fullscreenButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (expanded && dialog) {
      const previousOverflow = document.body.style.overflow;
      dialog.showModal();
      document.body.style.overflow = 'hidden';
      fullscreenButton.current?.focus();
      return () => {
        dialog.close();
        document.body.style.overflow = previousOverflow;
      };
    }
    if (returnFocus.current) {
      fullscreenButton.current?.focus({ preventScroll: true });
      returnFocus.current = false;
    }
  }, [expanded]);

  function closeFullscreen() {
    returnFocus.current = true;
    setExpanded(false);
  }

  if (expanded) {
    return (
      <>
        <div className="route-map-inline-size bg-slate-100" aria-hidden="true" />
        {createPortal(
          <dialog ref={dialogRef} aria-label="Fullscreen driving route" className="route-map-dialog" onCancel={(event) => {
            event.preventDefault();
            closeFullscreen();
          }}>
            <div className="route-map-dialog-heading">
              <p className="text-base font-semibold text-slate-900">Driving route</p>
              <p className="break-words text-sm text-slate-600">{props.pickup} → {props.destination}</p>
            </div>
            <RouteMapCanvas {...props} expanded toggleExpanded={closeFullscreen} fullscreenButton={fullscreenButton} />
          </dialog>,
          document.body,
        )}
      </>
    );
  }

  return <RouteMapCanvas {...props} expanded={false} toggleExpanded={() => setExpanded(true)} fullscreenButton={fullscreenButton} />;
}
