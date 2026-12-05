import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Crosshair, Maximize2 } from 'lucide-react';
import {
  JejuSiteConfig,
  MODULE_FOOTPRINT_SQM,
  getLandUsageMetrics,
} from '../../data/jejuConfig';

interface JejuAerialMapProps {
  site: JejuSiteConfig;
  moduleCount?: number;
  showPanels?: boolean;
  strategyLabel?: string;
  compact?: boolean;
  heightClassName?: string;
}

const ARCGIS_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

const METERS_PER_DEG_LAT = 111_320;

function metersToLat(meters: number): number {
  return meters / METERS_PER_DEG_LAT;
}

function metersToLng(meters: number, latDeg: number): number {
  const cosLat = Math.cos((latDeg * Math.PI) / 180);
  return meters / (METERS_PER_DEG_LAT * Math.max(cosLat, 0.0001));
}

export const JejuAerialMap: React.FC<JejuAerialMapProps> = ({
  site,
  moduleCount = 140,
  showPanels = false,
  strategyLabel,
  compact = false,
  heightClassName,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const prevSiteIdRef = useRef<string | null>(null);

  const land = getLandUsageMetrics(site.parcelAreaSqm, moduleCount);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [site.lat, site.lon],
      zoom: compact ? 18 : 18,
      minZoom: 15,
      maxZoom: 19,
      zoomControl: !compact,
      attributionControl: true,
      scrollWheelZoom: false,
    });

    L.tileLayer(ARCGIS_SATELLITE_URL, {
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
      maxZoom: 19,
      maxNativeZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);

    mapRef.current = map;
    overlayGroupRef.current = group;
    prevSiteIdRef.current = site.id;

    // Ensure crisp rendering on container resize
    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      overlayGroupRef.current = null;
      prevSiteIdRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fly to new site smoothly when site changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (prevSiteIdRef.current && prevSiteIdRef.current !== site.id) {
      map.flyTo([site.lat, site.lon], 18, {
        duration: 1.0,
        easeLinearity: 0.25,
      });
    } else {
      map.setView([site.lat, site.lon], 18, { animate: false });
    }
    prevSiteIdRef.current = site.id;
  }, [site.id, site.lat, site.lon]);

  // Draw true-scale parcel boundary, solar array footprint, and idle land zone
  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group) return;

    group.clearLayers();

    const { lat, lon, parcelWidthM, parcelHeightM } = site;
    const halfHLat = metersToLat(parcelHeightM / 2);
    const halfWLng = metersToLng(parcelWidthM / 2, lat);

    const parcelNorth = lat + halfHLat;
    const parcelSouth = lat - halfHLat;
    const parcelWest = lon - halfWLng;
    const parcelEast = lon + halfWLng;

    const parcelCoords: L.LatLngExpression[] = [
      [parcelNorth, parcelWest],
      [parcelNorth, parcelEast],
      [parcelSouth, parcelEast],
      [parcelSouth, parcelWest],
    ];

    // 1. Subtle dark halo underneath dashed boundary for satellite readability
    L.polygon(parcelCoords, {
      color: '#111827',
      weight: 4,
      opacity: 0.45,
      fill: false,
      interactive: false,
    }).addTo(group);

    // 2. Dashed Parcel Boundary Polygon (true 45m x 40m = 1,800㎡)
    L.polygon(parcelCoords, {
      color: '#FBBF24',
      weight: 2.5,
      dashArray: '8 6',
      fillColor: '#FFFFFF',
      fillOpacity: showPanels ? 0.06 : 0.14,
      interactive: false,
    }).addTo(group);

    if (!showPanels) {
      // Step 1: Show clean center parcel dimension badge
      const centerLabel = L.divIcon({
        className: 'jeju-map-label',
        html: `<div style="
          background: rgba(255,255,255,0.95);
          color: #111827;
          border: 1px solid rgba(217,119,6,0.45);
          border-radius: 9999px;
          padding: 6px 14px;
          font-size: 12px;
          font-weight: 700;
          white-space: nowrap;
          box-shadow: 0 6px 18px rgba(17,24,39,0.22);
          display: inline-flex;
          align-items: center;
          gap: 6px;
        ">
          <span style="width:8px;height:8px;border-radius:9999px;background:#D97706;display:inline-block;"></span>
          <span>검토 부지 ${site.parcelAreaSqm.toLocaleString()}㎡ (약 ${land.parcelPyeong}평 · ${parcelWidthM}m × ${parcelHeightM}m)</span>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      L.marker([lat, lon], { icon: centerLabel, interactive: false }).addTo(group);
      return;
    }

    // 3. True-Scale Solar Panel Array Footprint (4.8㎡ per 625W module including tilt spacing)
    const sideMarginM = 2.5;
    const topMarginM = 2.2;
    const bottomMarginM = 2.2;
    const usableWidthM = parcelWidthM - sideMarginM * 2; // 40m
    const maxDepthM = parcelHeightM - topMarginM - bottomMarginM;

    const occupiedSqm = Math.min(site.parcelAreaSqm, moduleCount * MODULE_FOOTPRINT_SQM);
    const arrayDepthM = Math.min(maxDepthM, occupiedSqm / usableWidthM);

    const arrayNorth = parcelNorth - metersToLat(topMarginM);
    const arraySouth = arrayNorth - metersToLat(arrayDepthM);
    const arrayWest = parcelWest + metersToLng(sideMarginM, lat);
    const arrayEast = parcelEast - metersToLng(sideMarginM, lat);

    // Outer translucent deep-blue solar block
    L.polygon(
      [
        [arrayNorth, arrayWest],
        [arrayNorth, arrayEast],
        [arraySouth, arrayEast],
        [arraySouth, arrayWest],
      ],
      {
        color: '#93C5FD',
        weight: 1.5,
        fillColor: '#1E3A8A',
        fillOpacity: 0.42,
        interactive: false,
      }
    ).addTo(group);

    // Individual realistic solar panel row bands inside the exact occupied footprint
    const rowCount = Math.max(3, Math.round(arrayDepthM / 4.2));
    const rowPitchM = arrayDepthM / rowCount;
    const panelBandM = rowPitchM * 0.62; // visual tilted module projection vs inter-row gap

    for (let r = 0; r < rowCount; r++) {
      const rNorth = arrayNorth - metersToLat(r * rowPitchM + (rowPitchM - panelBandM) * 0.3);
      const rSouth = rNorth - metersToLat(panelBandM);

      L.polygon(
        [
          [rNorth, arrayWest + metersToLng(0.4, lat)],
          [rNorth, arrayEast - metersToLng(0.4, lat)],
          [rSouth, arrayEast - metersToLng(0.4, lat)],
          [rSouth, arrayWest + metersToLng(0.4, lat)],
        ],
        {
          color: '#BFDBFE',
          weight: 0.8,
          fillColor: '#1D4ED8',
          fillOpacity: 0.84,
          interactive: false,
        }
      ).addTo(group);
    }

    // 4. Remaining Idle Land Zone (visualized cleanly below array)
    const idleNorth = arraySouth - metersToLat(1.2);
    const idleSouth = parcelSouth + metersToLat(bottomMarginM);

    if (idleNorth > idleSouth) {
      L.polygon(
        [
          [idleNorth, arrayWest],
          [idleNorth, arrayEast],
          [idleSouth, arrayEast],
          [idleSouth, arrayWest],
        ],
        {
          color: '#6EE7B7',
          weight: 1.5,
          dashArray: '5 5',
          fillColor: '#10B981',
          fillOpacity: 0.18,
          interactive: false,
        }
      ).addTo(group);

      const idleCenterLat = (idleNorth + idleSouth) / 2;
      const idleLabel = L.divIcon({
        className: 'jeju-map-label',
        html: `<div style="
          background: rgba(255,255,255,0.94);
          color: #065F46;
          border: 1px solid rgba(16,185,129,0.5);
          border-radius: 9999px;
          padding: 4px 11px;
          font-size: 11px;
          font-weight: 700;
          white-space: nowrap;
          box-shadow: 0 4px 12px rgba(17,24,39,0.2);
        ">남는 유휴부지 ${land.idleSqm.toLocaleString()}㎡ (${land.idlePct}%)</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([idleCenterLat, lon], { icon: idleLabel, interactive: false }).addTo(group);
    }

    // Panel block badge centered on the array
    const arrayCenterLat = (arrayNorth + arraySouth) / 2;
    const panelLabel = L.divIcon({
      className: 'jeju-map-label',
      html: `<div style="
        background: rgba(15,23,42,0.88);
        color: #FFFFFF;
        border: 1px solid rgba(147,197,253,0.65);
        border-radius: 9999px;
        padding: 4px 11px;
        font-size: 11px;
        font-weight: 700;
        white-space: nowrap;
        box-shadow: 0 4px 12px rgba(15,23,42,0.35);
      ">패널 ${moduleCount}장 · ${land.occupiedSqm.toLocaleString()}㎡ (${land.occupiedPct}%)</div>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    });
    L.marker([arrayCenterLat, lon], { icon: panelLabel, interactive: false }).addTo(group);
  }, [site, moduleCount, showPanels, land.idlePct, land.idleSqm, land.occupiedPct, land.occupiedSqm, land.parcelPyeong]);

  const handleRecenter = () => {
    mapRef.current?.flyTo([site.lat, site.lon], 18, { duration: 0.6 });
  };

  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-sm">
      {/* Top-Left Site Badge */}
      <div className="pointer-events-none absolute left-3 top-3 z-[400] flex flex-wrap items-center gap-2">
        <div className="rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-gray-900 shadow-sm backdrop-blur border border-slate-200/80 flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-amber-600" />
          <span>{site.name}</span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-600 font-medium">실측 축척 항공뷰</span>
        </div>
        {strategyLabel && showPanels && (
          <div className="rounded-full bg-gray-900/90 px-3 py-1.5 text-xs font-semibold text-white shadow-sm backdrop-blur">
            {strategyLabel}
          </div>
        )}
      </div>

      {/* Top-Right Recenter Button */}
      <button
        type="button"
        onClick={handleRecenter}
        title="부지 중심으로 이동"
        className="absolute right-3 top-3 z-[400] flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm border border-slate-200/80 hover:bg-white hover:text-gray-900 transition-colors"
      >
        <Crosshair className="h-3.5 w-3.5 text-amber-600" />
        <span>부지 중심</span>
      </button>

      {/* Leaflet Canvas */}
      <div
        ref={containerRef}
        className={heightClassName || (compact ? 'h-[280px] w-full' : 'h-[430px] sm:h-[470px] w-full')}
      />

      {/* Bottom Floating Land Usage Strip */}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[400]">
        {showPanels ? (
          <div className="rounded-xl bg-white/95 p-3.5 shadow-md backdrop-blur border border-slate-200/90">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-blue-700" />
                  <span className="text-slate-600">패널 점유</span>
                  <span className="font-bold text-gray-900 tabular-nums">
                    {land.occupiedSqm.toLocaleString()}㎡ ({land.occupiedPct}%)
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                  <span className="text-slate-600">남는 유휴부지</span>
                  <span className="font-bold text-emerald-700 tabular-nums">
                    {land.idleSqm.toLocaleString()}㎡ ({land.idlePct}% · 약 {land.idlePyeong}평)
                  </span>
                </div>
              </div>
              <span className="text-[11px] text-slate-500 tabular-nums">
                전체 부지 {site.parcelAreaSqm.toLocaleString()}㎡ (약 {land.parcelPyeong}평)
              </span>
            </div>

            {/* Visual Proportion Bar */}
            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-emerald-100 flex">
              <div
                className="h-full bg-blue-700 transition-all duration-500"
                style={{ width: `${land.occupiedPct}%` }}
              />
              <div
                className="h-full bg-emerald-400/80 transition-all duration-500"
                style={{ width: `${land.idlePct}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-xs text-slate-700 shadow-sm backdrop-blur border border-slate-200/90">
            <Maximize2 className="h-3.5 w-3.5 text-amber-600" />
            <span>
              대표 검토 면적{' '}
              <strong className="font-bold text-gray-900 tabular-nums">
                {site.parcelAreaSqm.toLocaleString()}㎡ (약 {land.parcelPyeong}평)
              </strong>{' '}
              · 가로 {site.parcelWidthM}m × 세로 {site.parcelHeightM}m
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
