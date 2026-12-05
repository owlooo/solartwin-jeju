import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Maximize2, AlertTriangle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { GeoJSONGeometry, ParcelPackResponse } from '../../types/api';
import { sqmToPyeong } from '../../data/jejuConfig';
import { AnimatedNumber, SPRING_SMOOTH, SPRING_SNAPPY } from '../../lib/motion';

interface JejuAerialMapProps {
  packResult: ParcelPackResponse | null;
  selectedStrategy: 'strategy_a' | 'strategy_b';
  showPanels: boolean;
  loading?: boolean;
  compact?: boolean;
  heightClassName?: string;
}

const ARCGIS_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

const DEFAULT_JEJU_CENTER: [number, number] = [33.438313, 126.673107];

const SCAN_MESSAGES = [
  '실제 지적도 경계 추출 중...',
  '동지 음영 이격 계산 중...',
  '625W 모듈 비정형 패킹 중...',
];

function hasGeoCoordinates(geom: GeoJSONGeometry | null | undefined): geom is GeoJSONGeometry {
  return Boolean(geom && Array.isArray(geom.coordinates) && geom.coordinates.length > 0);
}

export const JejuAerialMap: React.FC<JejuAerialMapProps> = ({
  packResult,
  selectedStrategy,
  showPanels,
  loading = false,
  compact = false,
  heightClassName,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const lastFittedPnuRef = useRef<string | null>(null);

  const [scanMsgIdx, setScanMsgIdx] = useState<number>(0);

  useEffect(() => {
    if (!loading) {
      setScanMsgIdx(0);
      return;
    }
    const timer = setInterval(() => {
      setScanMsgIdx((prev) => (prev + 1) % SCAN_MESSAGES.length);
    }, 650);
    return () => clearInterval(timer);
  }, [loading]);

  const activePacking =
    packResult?.feasible
      ? selectedStrategy === 'strategy_a'
        ? packResult.packing_a
        : packResult.packing_b
      : null;

  // Initialize Leaflet map once with preferCanvas: true for smooth 350~600+ module rendering
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const canvasRenderer = L.canvas({ padding: 0.5 });
    const map = L.map(containerRef.current, {
      preferCanvas: true,
      renderer: canvasRenderer,
      center: DEFAULT_JEJU_CENTER,
      zoom: 17,
      minZoom: 12,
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

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      overlayGroupRef.current = null;
      lastFittedPnuRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto fitBounds ONLY when parcel PNU changes (never jump camera when toggling Strategy A <-> B)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !packResult || !hasGeoCoordinates(packResult.parcel_geojson)) return;

    const pnu = packResult.parcel.pnu;
    if (lastFittedPnuRef.current === pnu) return;

    try {
      const layer = L.geoJSON(packResult.parcel_geojson as any);
      const bounds = layer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          padding: [32, 32],
          maxZoom: 19,
          animate: lastFittedPnuRef.current !== null,
          duration: 0.7,
        });
        lastFittedPnuRef.current = pnu;
      }
    } catch (e) {
      console.warn('Could not fit parcel bounds:', e);
    }
  }, [packResult]);

  // Draw the 3 real GeoJSON layers (Parcel Boundary, Usable Setback Polygon, Packed Solar Modules)
  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group) return;

    group.clearLayers();
    if (!packResult) return;

    // 1. Real Cadastral Parcel Boundary (parcel_geojson)
    if (hasGeoCoordinates(packResult.parcel_geojson)) {
      L.geoJSON(packResult.parcel_geojson as any, {
        interactive: false,
        style: {
          color: '#111827',
          weight: 4.5,
          opacity: 0.5,
          fill: false,
        },
      }).addTo(group);

      L.geoJSON(packResult.parcel_geojson as any, {
        interactive: false,
        style: {
          color: '#FBBF24',
          weight: 2.5,
          dashArray: showPanels ? '7 5' : undefined,
          fillColor: '#FFFFFF',
          fillOpacity: showPanels ? 0.06 : 0.14,
        },
      }).addTo(group);
    }

    // 2. Usable Setback Area (usable_polygon_geojson)
    if (hasGeoCoordinates(packResult.usable_polygon_geojson)) {
      L.geoJSON(packResult.usable_polygon_geojson as any, {
        interactive: false,
        style: {
          color: '#34D399',
          weight: 1.5,
          dashArray: '4 4',
          fillColor: '#10B981',
          fillOpacity: showPanels ? 0.12 : 0.07,
        },
      }).addTo(group);
    }

    // 3. Packed 625W Solar Modules (packing_a.modules_geojson / packing_b.modules_geojson)
    if (showPanels && packResult.feasible && activePacking && hasGeoCoordinates(activePacking.modules_geojson)) {
      L.geoJSON(activePacking.modules_geojson as any, {
        interactive: false,
        style: {
          color: '#93C5FD',
          weight: 0.8,
          fillColor: '#1D4ED8',
          fillOpacity: 0.84,
        },
      }).addTo(group);
    }
  }, [packResult, activePacking, showPanels]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map || !packResult || !hasGeoCoordinates(packResult.parcel_geojson)) return;
    const bounds = L.geoJSON(packResult.parcel_geojson as any).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 19, animate: true });
    }
  };

  const parcel = packResult?.parcel;
  const parcelPyeong = parcel ? sqmToPyeong(parcel.area_sqm) : 0;
  const idlePyeong = activePacking ? sqmToPyeong(activePacking.idle_area_sqm) : 0;

  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-sm">
      {/* Top-Left Real Parcel Overlay Badge */}
      {parcel && (
        <div className="pointer-events-none absolute left-3 top-3 right-28 z-[400] flex flex-wrap items-center gap-2">
          <div className="rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-[#111827] shadow-sm backdrop-blur border border-slate-200/80 flex flex-wrap items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#D97706] shrink-0" />
            <span className="truncate max-w-[230px] sm:max-w-xs">{parcel.full_address}</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
              지목 {parcel.jimok || '-'}
            </span>
            <span className="text-slate-500 font-medium tabular-nums">
              {parcel.area_sqm.toLocaleString()}㎡ (약 {parcelPyeong.toLocaleString()}평)
            </span>
          </div>

          <AnimatePresence>
            {showPanels && activePacking && (
              <motion.div
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={SPRING_SNAPPY}
                className="rounded-full bg-[#111827]/90 px-3 py-1.5 text-xs font-semibold text-white shadow-sm backdrop-blur tabular-nums"
              >
                <AnimatedNumber value={activePacking.module_count} format={(n) => `${Math.round(n)}장`} />
                {' · 유휴부지 '}
                <AnimatedNumber value={activePacking.idle_area_pct} format={(n) => `${n.toFixed(1)}%`} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Top-Right Recenter Button */}
      <motion.button
        type="button"
        onClick={handleRecenter}
        whileTap={{ scale: 0.94 }}
        transition={SPRING_SNAPPY}
        title="필지 경계에 맞추기"
        className="absolute right-3 top-3 z-[400] flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm border border-slate-200/80 hover:bg-white hover:text-[#111827] transition-colors"
      >
        <Crosshair className="h-3.5 w-3.5 text-[#D97706]" />
        <span>필지 맞춤</span>
      </motion.button>

      {/* Leaflet Canvas Map (never transformed directly to preserve crisp tile rendering) */}
      <div
        ref={containerRef}
        className={heightClassName || (compact ? 'h-[280px] w-full' : 'h-[430px] sm:h-[470px] w-full')}
      />

      {/* 2-Second Fluid Glass Scan Overlay */}
      <AnimatePresence>
        {loading && (
          <motion.div
            key="parcel-scan-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-0 z-[450] bg-white/60 backdrop-blur-[3px] flex flex-col items-center justify-center gap-3 overflow-hidden"
          >
            {/* Subtle Sweeping Amber Scan Beam */}
            <motion.div
              aria-hidden="true"
              initial={{ top: '-10%' }}
              animate={{ top: '110%' }}
              transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
              className="pointer-events-none absolute inset-x-0 h-16 bg-gradient-to-b from-transparent via-amber-400/20 to-transparent border-b border-[#D97706]/35"
            />

            <div className="relative z-10 flex flex-col items-center gap-2.5 px-4">
              <div className="rounded-2xl bg-white/95 px-4 py-2.5 shadow-md border border-slate-200/90 flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#D97706] animate-pulse shrink-0" />
                <div className="min-w-[195px] text-center">
                  <AnimatePresence mode="wait">
                    <motion.span
                      key={SCAN_MESSAGES[scanMsgIdx]}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                      className="block text-xs font-semibold text-[#111827]"
                    >
                      {SCAN_MESSAGES[scanMsgIdx]}
                    </motion.span>
                  </AnimatePresence>
                </div>
              </div>

              {/* Smooth Amber Pulse Progress Track */}
              <div className="w-48 h-1 rounded-full bg-amber-100 overflow-hidden">
                <motion.div
                  initial={{ x: '-100%' }}
                  animate={{ x: '200%' }}
                  transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
                  className="h-full w-1/2 rounded-full bg-[#D97706]"
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Floating Land Usage Strip */}
      {packResult && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[400]">
          {showPanels && activePacking ? (
            <div className="rounded-xl bg-white/95 p-3.5 shadow-md backdrop-blur border border-slate-200/90">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-blue-700" />
                    <span className="text-slate-600">패널 점유</span>
                    <span className="font-bold text-[#111827] tabular-nums">
                      <AnimatedNumber
                        value={activePacking.module_count}
                        format={(n) => `${Math.round(n)}장`}
                      />{' '}
                      (
                      <AnimatedNumber
                        value={activePacking.dc_capacity_kw}
                        format={(n) => `${n.toFixed(2).replace(/\.00$/, '')}kW`}
                      />
                      {' · '}
                      <AnimatedNumber
                        value={activePacking.occupied_area_pct}
                        format={(n) => `${n.toFixed(1)}%`}
                      />
                      )
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                    <span className="text-slate-600">남는 유휴부지</span>
                    <span className="font-bold text-emerald-700 tabular-nums">
                      <AnimatedNumber
                        value={activePacking.idle_area_sqm}
                        format={(n) => `${Math.round(n).toLocaleString()}㎡`}
                      />{' '}
                      (
                      <AnimatedNumber
                        value={activePacking.idle_area_pct}
                        format={(n) => `${n.toFixed(1)}%`}
                      />
                      {' · 약 '}
                      <AnimatedNumber
                        value={idlePyeong}
                        format={(n) => `${Math.round(n).toLocaleString()}평`}
                      />
                      )
                    </span>
                  </div>
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  공식 면적 {packResult.parcel.area_sqm.toLocaleString()}㎡
                </span>
              </div>

              <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-emerald-100 flex">
                <motion.div
                  initial={false}
                  animate={{ width: `${activePacking.occupied_area_pct}%` }}
                  transition={SPRING_SMOOTH}
                  className="h-full bg-blue-700"
                />
                <motion.div
                  initial={false}
                  animate={{ width: `${activePacking.idle_area_pct}%` }}
                  transition={SPRING_SMOOTH}
                  className="h-full bg-emerald-400/80"
                />
              </div>
            </div>
          ) : showPanels && !packResult.feasible ? (
            <div className="inline-flex items-center gap-2 rounded-full bg-red-50/95 px-3.5 py-1.5 text-xs font-semibold text-red-700 shadow-sm backdrop-blur border border-red-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>배치 가능 모듈 0장 (설치 불가 필지)</span>
            </div>
          ) : (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-full bg-white/95 px-3.5 py-1.5 text-xs text-slate-700 shadow-sm backdrop-blur border border-slate-200/90">
              <Maximize2 className="h-3.5 w-3.5 text-[#D97706]" />
              <span>
                실제 지적 경계 표시 중 · 경계 이격 {packResult.boundary_setback_m}m 반영 최대{' '}
                <strong className="font-bold text-[#111827] tabular-nums">
                  {packResult.packing_b ? (
                    <AnimatedNumber
                      value={packResult.packing_b.module_count}
                      format={(n) => `${Math.round(n)}장`}
                    />
                  ) : (
                    '0장'
                  )}
                </strong>{' '}
                배치 가능
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
