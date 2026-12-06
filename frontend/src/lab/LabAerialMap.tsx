import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Maximize2, AlertTriangle, RotateCw } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { GeoJSONGeometry, ParcelPackResponse } from '../types/api';
import { sqmToPyeong } from '../data/jejuConfig';
import { AnimatedNumber, SPRING_SMOOTH, SPRING_SNAPPY } from '../lib/motion';

interface LabAerialMapProps {
  packResult: ParcelPackResponse | null;
  selectedStrategy: 'strategy_a' | 'strategy_b';
  showPanels: boolean;
  loading?: boolean;
  waveAnimation: boolean;
  loadingStyle: 'blur_overlay' | 'dynamic_island';
  replayWaveKey?: number;
  onReplayWave?: () => void;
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

/** Converts MultiPolygon GeoJSON coordinates [lng, lat] into Leaflet [lat, lng] polygon rings */
function extractModuleLatLngRings(geom: GeoJSONGeometry | null | undefined): L.LatLngExpression[][][] {
  if (!hasGeoCoordinates(geom)) return [];
  if (geom.type === 'MultiPolygon') {
    return (geom.coordinates as number[][][][]).map((poly) =>
      poly.map((ring) => ring.map(([lng, lat]) => [lat, lng] as [number, number]))
    );
  }
  if (geom.type === 'Polygon') {
    return [
      (geom.coordinates as number[][][]).map((ring) =>
        ring.map(([lng, lat]) => [lat, lng] as [number, number])
      ),
    ];
  }
  return [];
}

export const LabAerialMap: React.FC<LabAerialMapProps> = ({
  packResult,
  selectedStrategy,
  showPanels,
  loading = false,
  waveAnimation,
  loadingStyle,
  replayWaveKey = 0,
  onReplayWave,
  compact = false,
  heightClassName,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseGroupRef = useRef<L.LayerGroup | null>(null);
  const moduleGroupRef = useRef<L.LayerGroup | null>(null);
  const moduleLayersRef = useRef<L.Polygon[]>([]);
  const lastFittedPnuRef = useRef<string | null>(null);
  const lastModuleKeyRef = useRef<string>('');
  const rafRef = useRef<number | null>(null);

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

  // Initialize Leaflet Canvas Map once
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

    const baseGroup = L.layerGroup().addTo(map);
    const moduleGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    baseGroupRef.current = baseGroup;
    moduleGroupRef.current = moduleGroup;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      baseGroupRef.current = null;
      moduleGroupRef.current = null;
      moduleLayersRef.current = [];
      lastFittedPnuRef.current = null;
      lastModuleKeyRef.current = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto fitBounds ONLY when parcel PNU changes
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
          padding: [34, 34],
          maxZoom: 19,
          animate: lastFittedPnuRef.current !== null,
          duration: 0.75,
        });
        lastFittedPnuRef.current = pnu;
      }
    } catch (e) {
      console.warn('Could not fit parcel bounds:', e);
    }
  }, [packResult]);

  // Draw Parcel Boundary & Usable Area
  useEffect(() => {
    const baseGroup = baseGroupRef.current;
    if (!baseGroup) return;

    baseGroup.clearLayers();
    if (!packResult) return;

    if (hasGeoCoordinates(packResult.parcel_geojson)) {
      L.geoJSON(packResult.parcel_geojson as any, {
        interactive: false,
        style: {
          color: '#111827',
          weight: 4.5,
          opacity: 0.5,
          fill: false,
        },
      }).addTo(baseGroup);

      L.geoJSON(packResult.parcel_geojson as any, {
        interactive: false,
        style: {
          color: '#FBBF24',
          weight: 2.5,
          dashArray: showPanels ? '7 5' : undefined,
          fillColor: '#FFFFFF',
          fillOpacity: showPanels ? 0.06 : 0.14,
        },
      }).addTo(baseGroup);
    }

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
      }).addTo(baseGroup);
    }
  }, [packResult, showPanels]);

  // Draw Solar Modules (Instant vs rAF South-to-North Canvas Wave)
  useEffect(() => {
    const moduleGroup = moduleGroupRef.current;
    if (!moduleGroup) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (!showPanels || !packResult?.feasible || !activePacking || !hasGeoCoordinates(activePacking.modules_geojson)) {
      moduleGroup.clearLayers();
      moduleLayersRef.current = [];
      lastModuleKeyRef.current = '';
      return;
    }

    const ringsList = extractModuleLatLngRings(activePacking.modules_geojson);
    const pnu = packResult.parcel.pnu;
    const prevKey = lastModuleKeyRef.current;
    const nextKey = `${pnu}:${selectedStrategy}:${ringsList.length}:${replayWaveKey}`;

    if (!waveAnimation) {
      // Baseline instant 1-frame swap
      moduleGroup.clearLayers();
      L.geoJSON(activePacking.modules_geojson as any, {
        interactive: false,
        style: {
          color: '#93C5FD',
          weight: 0.8,
          fillColor: '#1D4ED8',
          fillOpacity: 0.84,
        },
      }).addTo(moduleGroup);
      moduleLayersRef.current = [];
      lastModuleKeyRef.current = nextKey;
      return;
    }

    // Incremental Canvas Wave (~260-320ms, South-to-North)
    const prevReplay = prevKey.split(':')[3];
    const isSameParcelToggle =
      prevKey.startsWith(`${pnu}:`) && prevReplay === String(replayWaveKey) && moduleLayersRef.current.length > 0;

    const targetCount = ringsList.length;
    const existing = moduleLayersRef.current;

    if (!isSameParcelToggle) {
      // Fresh wave from 0 -> targetCount
      moduleGroup.clearLayers();
      moduleLayersRef.current = [];
    }

    const currentCount = isSameParcelToggle ? existing.length : 0;
    const delta = Math.abs(targetCount - currentCount);

    if (delta === 0) {
      lastModuleKeyRef.current = nextKey;
      return;
    }

    const totalFrames = 14; // ~230ms @ 60fps
    const chunkSize = Math.max(1, Math.ceil(delta / totalFrames));
    let cursor = currentCount;

    const stepFrame = () => {
      if (!moduleGroupRef.current) return;

      if (cursor < targetCount) {
        const nextEnd = Math.min(targetCount, cursor + chunkSize);
        for (let i = cursor; i < nextEnd; i++) {
          const poly = L.polygon(ringsList[i], {
            interactive: false,
            color: '#93C5FD',
            weight: 0.8,
            fillColor: '#1D4ED8',
            fillOpacity: 0.84,
          });
          poly.addTo(moduleGroupRef.current);
          moduleLayersRef.current.push(poly);
        }
        cursor = nextEnd;
      } else if (cursor > targetCount) {
        const nextEnd = Math.max(targetCount, cursor - chunkSize);
        for (let i = cursor - 1; i >= nextEnd; i--) {
          const poly = moduleLayersRef.current.pop();
          if (poly) {
            moduleGroupRef.current.removeLayer(poly);
          }
        }
        cursor = nextEnd;
      }

      if (cursor !== targetCount) {
        rafRef.current = requestAnimationFrame(stepFrame);
      } else {
        rafRef.current = null;
        lastModuleKeyRef.current = nextKey;
      }
    };

    rafRef.current = requestAnimationFrame(stepFrame);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [packResult, activePacking, showPanels, waveAnimation, selectedStrategy, replayWaveKey]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map || !packResult || !hasGeoCoordinates(packResult.parcel_geojson)) return;
    const bounds = L.geoJSON(packResult.parcel_geojson as any).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [34, 34], maxZoom: 19, animate: true });
    }
  };

  const parcel = packResult?.parcel;
  const parcelPyeong = parcel ? sqmToPyeong(parcel.area_sqm) : 0;
  const idlePyeong = activePacking ? sqmToPyeong(activePacking.idle_area_sqm) : 0;

  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-sm">
      {/* Dynamic Island (Option B / C) vs Classic Top-Left Pill (Control / Option A) */}
      {loadingStyle === 'dynamic_island' ? (
        <div className="pointer-events-none absolute inset-x-3 top-3 z-[460] flex justify-center pr-24 sm:pr-0">
          <motion.div
            layout
            transition={SPRING_SNAPPY}
            className="pointer-events-auto rounded-full bg-[#111827]/92 text-white px-4 py-2 shadow-lg backdrop-blur-md border border-white/10 flex items-center gap-2.5 max-w-full"
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                loading ? 'bg-amber-400 animate-ping' : 'bg-emerald-400'
              }`}
            />
            {loading ? (
              <div className="flex items-center gap-2.5 text-xs font-medium min-w-[205px]">
                <AnimatePresence mode="wait">
                  <motion.span
                    key={SCAN_MESSAGES[scanMsgIdx]}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.15 }}
                    className="truncate text-amber-200"
                  >
                    {SCAN_MESSAGES[scanMsgIdx]}
                  </motion.span>
                </AnimatePresence>
              </div>
            ) : parcel ? (
              <div className="flex items-center gap-2 text-xs truncate">
                <span className="font-semibold truncate max-w-[180px] sm:max-w-[250px]">
                  {parcel.eupmyeondong} {parcel.jibun_norm}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-200 tabular-nums shrink-0">
                  {parcel.area_sqm.toLocaleString()}㎡
                </span>
                {showPanels && activePacking && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="font-bold text-amber-300 tabular-nums shrink-0">
                      <AnimatedNumber
                        value={activePacking.module_count}
                        format={(n) => `${Math.round(n)}장`}
                      />{' '}
                      (유휴{' '}
                      <AnimatedNumber
                        value={activePacking.idle_area_pct}
                        format={(n) => `${n.toFixed(1)}%`}
                      />
                      )
                    </span>
                  </>
                )}
              </div>
            ) : (
              <span className="text-xs text-slate-300">제주 필지 선택 대기 중</span>
            )}
          </motion.div>
        </div>
      ) : (
        parcel && (
          <div className="pointer-events-none absolute left-3 top-3 right-28 z-[400] flex flex-wrap items-center gap-2">
            <div className="rounded-full bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-[#111827] shadow-sm backdrop-blur border border-slate-200/80 flex flex-wrap items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#D97706] shrink-0" />
              <span className="truncate max-w-[210px] sm:max-w-xs">{parcel.full_address}</span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                지목 {parcel.jimok || '-'}
              </span>
              <span className="text-slate-500 font-medium tabular-nums">
                {parcel.area_sqm.toLocaleString()}㎡ (약 {parcelPyeong.toLocaleString()}평)
              </span>
            </div>

            {showPanels && activePacking && (
              <div className="rounded-full bg-[#111827]/90 px-3 py-1.5 text-xs font-semibold text-white shadow-sm backdrop-blur tabular-nums">
                {activePacking.module_count}장 · 유휴부지 {activePacking.idle_area_pct}%
              </div>
            )}
          </div>
        )
      )}

      {/* Top-Right Controls */}
      <div className="absolute right-3 top-3 z-[460] flex items-center gap-1.5">
        {waveAnimation && showPanels && onReplayWave && (
          <motion.button
            type="button"
            onClick={onReplayWave}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SNAPPY}
            title="패널 웨이브 다시 재생"
            className="flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm border border-slate-200/80 hover:bg-white hover:text-[#111827] transition-colors"
          >
            <RotateCw className="h-3 w-3 text-[#D97706]" />
            <span className="hidden sm:inline">배치 재생</span>
          </motion.button>
        )}

        <motion.button
          type="button"
          onClick={handleRecenter}
          whileTap={{ scale: 0.94 }}
          transition={SPRING_SNAPPY}
          title="필지 경계에 맞추기"
          className="flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm border border-slate-200/80 hover:bg-white hover:text-[#111827] transition-colors"
        >
          <Crosshair className="h-3.5 w-3.5 text-[#D97706]" />
          <span>필지 맞춤</span>
        </motion.button>
      </div>

      {/* Leaflet Canvas Map Container */}
      <div
        ref={containerRef}
        className={heightClassName || (compact ? 'h-[280px] w-full' : 'h-[430px] sm:h-[470px] w-full')}
      />

      {/* Full-Map Blur Overlay (ONLY when loadingStyle === 'blur_overlay') */}
      <AnimatePresence>
        {loading && loadingStyle === 'blur_overlay' && (
          <motion.div
            key="lab-blur-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-0 z-[450] bg-white/60 backdrop-blur-[3px] flex flex-col items-center justify-center gap-3 overflow-hidden"
          >
            <div className="rounded-2xl bg-white/95 px-4 py-2.5 shadow-md border border-slate-200/90 flex items-center gap-2.5">
              <div className="h-4 w-4 border-2 border-[#D97706] border-t-transparent rounded-full animate-spin shrink-0" />
              <span className="text-xs font-semibold text-[#111827]">
                {SCAN_MESSAGES[scanMsgIdx]}
              </span>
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
                실제 지적 경계 · 최대{' '}
                <strong className="font-bold text-[#111827] tabular-nums">
                  {packResult.packing_b ? `${packResult.packing_b.module_count}장` : '0장'}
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
