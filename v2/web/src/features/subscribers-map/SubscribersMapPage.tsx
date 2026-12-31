import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import Supercluster from 'supercluster';
import {
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { getSubscribersMapPins } from '../../core/api/subscribers-map.api';
import { useCompany } from '../../core/context/CompanyContext';
import { useDomains } from '../../core/context/DomainContext';
import { formatArabicDate, formatMoney, formatPhoneNumber } from '../../core/utils/format';
import {
  countActiveDrawerFilters,
  countryViewport,
  extractMapCityOptions,
  extractMapCountryOptions,
  filterMapPins,
  formatSubscriberLocation,
  getMapStatusLabel,
  type MapFilterState,
  type MapSubscriberPin,
  type SubscriberMapStatus,
} from '../../core/utils/subscribers-map';
import { Alert, Button, SearchField, Select } from '../../ui';
import { MapFilterDrawer } from './components/MapFilterDrawer';

function escapeHtml(raw: string | null | undefined): string {
  if (!raw) return '';
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildPopupHtml(sub: MapSubscriberPin): string {
  const statusTone =
    sub.status === 'active'
      ? 'is-positive'
      : sub.status === 'pending'
        ? 'is-warning'
        : 'is-critical';
  const statusText = getMapStatusLabel(sub.status);
  const locationText = formatSubscriberLocation(sub);
  const priceText = sub.total_amount !== null ? formatMoney(sub.total_amount, false, sub.currency) : '—';
  const phoneDisplay = sub.phone ? formatPhoneNumber(sub.phone) : '—';

  return `
    <div class="map-popup-card" dir="rtl">
      <div class="map-popup-header">
        <div class="map-popup-title-wrap">
          <div class="map-popup-name">${escapeHtml(sub.name)}</div>
          <div class="map-popup-loc">${escapeHtml(locationText)}</div>
        </div>
        <span class="map-popup-status ${statusTone}">${escapeHtml(statusText)}</span>
      </div>

      ${
        sub.services.length || sub.order_number
          ? `<div class="map-popup-pkg-bar">
               <span>${escapeHtml(sub.services.join('، ') || 'طلب')}</span>
               ${sub.order_number ? `<bdi class="tabular-nums" dir="ltr">#${escapeHtml(sub.order_number)}</bdi>` : ''}
             </div>`
          : ''
      }

      <div class="map-popup-grid">
        <div class="map-popup-stat">
          <span class="map-popup-stat-label">الهاتف</span>
          <bdi class="map-popup-stat-val tabular-nums" dir="ltr">${escapeHtml(phoneDisplay)}</bdi>
        </div>
        <div class="map-popup-stat">
          <span class="map-popup-stat-label">المبلغ</span>
          <strong class="map-popup-stat-val tabular-nums" dir="ltr">${escapeHtml(priceText)}</strong>
        </div>
        ${
          sub.expires_at
            ? `<div class="map-popup-stat">
                 <span class="map-popup-stat-label">تنتهي في</span>
                 <span class="map-popup-stat-val tabular-nums">${escapeHtml(formatArabicDate(sub.expires_at))}</span>
               </div>`
            : ''
        }
      </div>

      <div class="map-popup-actions">
        ${
          sub.phone
            ? `<button type="button" class="map-popup-btn-primary" data-map-action="inbox" data-phone="${escapeHtml(sub.phone)}">المحادثة</button>`
            : ''
        }
        ${
          sub.order_id || sub.order_number || sub.phone
            ? `<button type="button" class="map-popup-btn-secondary" data-map-action="order" data-order-id="${escapeHtml(sub.order_id || '')}" data-query="${escapeHtml(sub.order_number || sub.phone || '')}">الطلب</button>`
            : ''
        }
      </div>
    </div>
  `;
}

export function SubscribersMapPage() {
  const navigate = useNavigate();
  const { country: home } = useCompany();
  const homeView = useMemo(() => countryViewport(home) ?? { lat: 39, lng: 35.2, zoom: 5 }, [home]);

  const workspaceRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.Marker[]>([]);
  const superclusterRef = useRef<Supercluster<MapSubscriberPin> | null>(null);

  const [pins, setPins] = useState<MapSubscriberPin[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [filters, setFilters] = useState<MapFilterState>({
    searchCustomer: '',
    country: 'all',
    status: 'all',
    city: 'all',
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draftStatus, setDraftStatus] = useState<SubscriberMapStatus | 'all'>('all');
  const [draftCity, setDraftCity] = useState<string>('all');

  const { version: domainVersion } = useDomains();

  const fetchPins = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await getSubscribersMapPins();
      setPins(data);
      setError(null);
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات خريطة العملاء');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchPins(false);
  }, [fetchPins, domainVersion]);

  // Silent background refresh every 30 seconds
  useEffect(() => {
    const timer = window.setInterval(() => {
      void fetchPins(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [fetchPins]);

  const filteredPins = useMemo(() => filterMapPins(pins, filters), [pins, filters]);
  const countryOptions = useMemo(() => extractMapCountryOptions(pins), [pins]);
  const cityOptions = useMemo(() => extractMapCityOptions(pins), [pins]);
  const drawerFilterCount = countActiveDrawerFilters(filters);

  const hasAnyFilter =
    Boolean(filters.searchCustomer.trim()) ||
    filters.country !== 'all' ||
    drawerFilterCount > 0;

  const updateClusters = useCallback(() => {
    const map = mapInstanceRef.current;
    const sc = superclusterRef.current;
    if (!map || !sc) return;

    const bounds = map.getBounds();
    const bbox: [number, number, number, number] = [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ];
    const zoom = Math.floor(map.getZoom());
    const clusters = sc.getClusters(bbox, zoom);

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    for (const c of clusters) {
      const [lng, lat] = c.geometry.coordinates;
      const props = c.properties as Record<string, unknown>;
      if (props.cluster) {
        const pointCount = Number(props.point_count || 0);
        const clusterId = c.id as number;
        const icon = L.divIcon({
          className: 'map-cluster-wrapper',
          html: `<div class="map-cluster-bubble tabular-nums" title="${pointCount} عميل في هذه المنطقة">${pointCount}</div>`,
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        });

        const marker = L.marker([lat, lng], { icon });
        marker.on('click', () => {
          const nextZoom = Math.min(sc.getClusterExpansionZoom(clusterId) || zoom + 2, 18);
          map.flyTo([lat, lng], nextZoom, { duration: 0.55 });
        });
        marker.addTo(map);
        markersRef.current.push(marker);
      } else {
        const sub = c.properties as MapSubscriberPin;
        const icon = L.divIcon({
          className: 'map-pin-wrapper',
          html: `<div class="map-pin-dot is-${sub.status}" title="${escapeHtml(sub.name)}"></div>`,
          iconSize: [22, 22],
          iconAnchor: [11, 11],
          popupAnchor: [0, -10],
        });

        const marker = L.marker([lat, lng], { icon }).bindPopup(buildPopupHtml(sub));
        marker.addTo(map);
        markersRef.current.push(marker);
      }
    }
  }, []);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapInstanceRef.current) return;

    const map = L.map(el, {
      zoomControl: false,
      attributionControl: false,
    }).setView([homeView.lat, homeView.lng], homeView.zoom);

    L.tileLayer('https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    }).addTo(map);

    map.on('moveend zoomend', () => {
      updateClusters();
    });

    map.on('popupopen', (e) => {
      const container = e.popup.getElement();
      if (!container) return;

      container.onclick = (evt) => {
        const target = (evt.target as HTMLElement)?.closest('[data-map-action]') as HTMLElement | null;
        if (!target) return;
        const action = target.getAttribute('data-map-action');
        if (action === 'inbox') {
          evt.preventDefault();
          const phone = target.getAttribute('data-phone');
          if (phone) navigate(`/inbox?phone=${encodeURIComponent(phone)}`);
        } else if (action === 'order') {
          evt.preventDefault();
          const orderId = target.getAttribute('data-order-id');
          const query = target.getAttribute('data-query');
          if (orderId) {
            navigate(`/orders/${orderId}`);
          } else if (query) {
            navigate(`/orders?search=${encodeURIComponent(query)}`);
          }
        }
      };
    });

    mapInstanceRef.current = map;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
      updateClusters();
    }, 200);

    return () => {
      window.clearTimeout(timer);
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapInstanceRef.current = null;
    };
  }, [navigate, updateClusters, homeView]);

  // Rebuild Supercluster index when filtered pins change
  useEffect(() => {
    const sc = new Supercluster<MapSubscriberPin>({
      radius: 48,
      maxZoom: 16,
    });
    const features = filteredPins.map((sub) => ({
      type: 'Feature' as const,
      properties: sub,
      geometry: {
        type: 'Point' as const,
        coordinates: [sub.coordinates.lng, sub.coordinates.lat] as [number, number],
      },
    }));
    sc.load(features);
    superclusterRef.current = sc;
    updateClusters();
  }, [filteredPins, updateClusters]);

  // Listen to browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      window.setTimeout(() => {
        mapInstanceRef.current?.invalidateSize();
        updateClusters();
      }, 200);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [updateClusters]);

  const resetView = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (filteredPins.length > 0) {
      const bounds = L.latLngBounds(
        filteredPins.map((s) => [s.coordinates.lat, s.coordinates.lng] as [number, number]),
      );
      map.fitBounds(bounds.pad(0.18), { maxZoom: 12 });
    } else {
      map.setView([homeView.lat, homeView.lng], homeView.zoom);
    }
  }, [filteredPins, homeView]);

  const handleCountryChange = (country: string) => {
    setFilters((prev) => ({ ...prev, country }));
    const map = mapInstanceRef.current;
    if (!map) return;
    const target = country === 'all' ? null : countryViewport(country);
    if (target) map.flyTo([target.lat, target.lng], target.zoom, { duration: 0.7 });
    else resetView();
  };

  const toggleFullscreen = () => {
    const el = workspaceRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      void el.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  };

  const openFilterDrawer = () => {
    setDraftStatus(filters.status);
    setDraftCity(filters.city);
    setDrawerOpen(true);
  };

  const applyDrawerFilters = () => {
    setFilters((prev) => ({ ...prev, status: draftStatus, city: draftCity }));
    setDrawerOpen(false);
  };

  const clearAllFilters = () => {
    setDraftStatus('all');
    setDraftCity('all');
    setFilters({
      searchCustomer: '',
      country: 'all',
      status: 'all',
      city: 'all',
    });
    setDrawerOpen(false);
  };

  return (
    <div className="map-page-shell">
      <h1 className="sr-only">خريطة العملاء</h1>

      {error && (
        <Alert tone="critical" title="تعذر تحميل الخريطة">
          {error}
        </Alert>
      )}

      <div className="map-toolbar">
        <div className="map-count-pill">
          <MapPin size={15} aria-hidden="true" />
          <span>العملاء</span>
          <strong className="tabular-nums">{filteredPins.length}</strong>
          {filteredPins.length !== pins.length && (
            <span className="map-count-total tabular-nums">من {pins.length}</span>
          )}
        </div>

        <div className="map-toolbar-searches">
          <div className="map-search-box">
            <SearchField
              value={filters.searchCustomer}
              onChange={(val) => setFilters((prev) => ({ ...prev, searchCustomer: val }))}
              placeholder="البحث باسم العميل، الهاتف، الطلب..."
              ariaLabel="البحث باسم العميل أو رقم الهاتف أو الطلب"
            />
          </div>
        </div>

        <div className="map-toolbar-actions">
          <div style={{ width: 170 }}>
            <Select
              value={filters.country}
              onChange={handleCountryChange}
              options={countryOptions}
              searchable
              aria-label="تصفية حسب الدولة"
            />
          </div>

          <Button
            variant="secondary"
            size="md"
            icon={<SlidersHorizontal size={14} />}
            onClick={openFilterDrawer}
          >
            <span>تصفية</span>
            {drawerFilterCount > 0 && (
              <span className="map-filter-count tabular-nums">{drawerFilterCount}</span>
            )}
          </Button>

          {hasAnyFilter && (
            <button
              type="button"
              className="perf-clear-filters-btn"
              onClick={clearAllFilters}
            >
              مسح الكل
            </button>
          )}
        </div>
      </div>

      <div className="map-workspace" ref={workspaceRef}>
        <div ref={mapContainerRef} className="map-leaflet-canvas" />

        {loading && pins.length === 0 && (
          <div className="map-loading-overlay">جاري تحميل مواقع العملاء...</div>
        )}

        <div className="map-controls-stack" role="group" aria-label="أدوات التحكم بالخريطة">
          <button
            type="button"
            className="map-control-btn"
            onClick={() => mapInstanceRef.current?.zoomIn()}
            aria-label="تكبير الخريطة"
            title="تكبير"
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            className="map-control-btn"
            onClick={() => mapInstanceRef.current?.zoomOut()}
            aria-label="تصغير الخريطة"
            title="تصغير"
          >
            <Minus size={16} />
          </button>
          <div className="map-controls-divider" />
          <button
            type="button"
            className="map-control-btn"
            onClick={resetView}
            aria-label="إعادة التمركز"
            title="إعادة التمركز"
          >
            <LocateFixed size={16} />
          </button>
          <button
            type="button"
            className="map-control-btn"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
            title={isFullscreen ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>

      </div>

      <MapFilterDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        status={draftStatus}
        city={draftCity}
        cityOptions={cityOptions}
        onStatusChange={setDraftStatus}
        onCityChange={setDraftCity}
        onClear={clearAllFilters}
        onApply={applyDrawerFilters}
      />
    </div>
  );
}
