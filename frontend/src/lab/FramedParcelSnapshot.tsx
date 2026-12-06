import React, { useEffect, useId, useRef, useState } from 'react';
import L from 'leaflet';
import { Maximize2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { GeoJSONGeometry, ParcelPackResponse } from '../types/api';
import { sqmToPyeong } from '../data/jejuConfig';
import { SPRING_SMOOTH, SPRING_SNAPPY } from '../lib/motion';

interface FramedParcelSnapshotProps {
  packResult: ParcelPackResponse;
  mode: 'cadastral' | 'blueprint';
  selectedStrategy?: 'strategy_a' | 'strategy_b';
  heightClassName?: string;
  showTitleBlock?: boolean;
  defaultSurfaceStyle?: 'satellite' | 'drafting';
}

interface ScaleMetrics {
  meters: number;
  px: number;
  ratio: number;
}

function computeScaleMetrics(map: L.Map): ScaleMetrics {
  const lat = map.getCenter().lat;
  const zoom = map.getZoom();
  const metersPerPixel =
    (40075016.686 * Math.abs(Math.cos((lat * Math.PI) / 180))) / Math.pow(2, zoom + 8);
  const candidates = [2, 5, 10, 20, 25, 50, 100, 200];
  const meters = candidates.find((c) => c / metersPerPixel >= 46) ?? 20;
  const px = Math.max(40, Math.min(115, Math.round(meters / metersPerPixel)));
  const rawRatio = metersPerPixel * 3779.527559;
  const ratio = Math.max(100, Math.round(rawRatio / 50) * 50);
  return { meters, px, ratio };
}

const ARCGIS_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

function hasGeoCoordinates(geom: GeoJSONGeometry | null | undefined): geom is GeoJSONGeometry {
  return Boolean(geom && Array.isArray(geom.coordinates) && geom.coordinates.length > 0);
}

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

interface SnapshotCanvasProps {
  packResult: ParcelPackResponse;
  mode: 'cadastral' | 'blueprint';
  selectedStrategy: 'strategy_a' | 'strategy_b';
  surfaceStyle: 'satellite' | 'drafting';
  heightClassName: string;
  animateWave?: boolean;
  reserveTitleSpace?: boolean;
  onScaleChange?: (scale: ScaleMetrics) => void;
}

const SnapshotCanvas: React.FC<SnapshotCanvasProps> = ({
  packResult,
  mode,
  selectedStrategy,
  surfaceStyle,
  heightClassName,
  animateWave = true,
  reserveTitleSpace = false,
  onScaleChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const baseGroupRef = useRef<L.LayerGroup | null>(null);
  const moduleGroupRef = useRef<L.LayerGroup | null>(null);
  const moduleLayersRef = useRef<L.Polygon[]>([]);
  const rafRef = useRef<number | null>(null);
  const reserveTitleSpaceRef = useRef<boolean>(reserveTitleSpace);
  const onScaleChangeRef = useRef(onScaleChange);
  reserveTitleSpaceRef.current = reserveTitleSpace;
  onScaleChangeRef.current = onScaleChange;

  const activePacking =
    mode === 'blueprint' && packResult.feasible
      ? selectedStrategy === 'strategy_a'
        ? packResult.packing_a
        : packResult.packing_b
      : null;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const canvasRenderer = L.canvas({ padding: 0.5 });
    const map = L.map(containerRef.current, {
      preferCanvas: true,
      renderer: canvasRenderer,
      center: [packResult.parcel.centroid_lat, packResult.parcel.centroid_lon],
      zoom: 19,
      zoomSnap: 0.1,
      zoomDelta: 0.25,
      minZoom: 13,
      maxZoom: 21,
      dragging: false,
      zoomControl: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      touchZoom: false,
      attributionControl: false,
    });

    const tiles = L.tileLayer(ARCGIS_SATELLITE_URL, {
      maxZoom: 21,
      maxNativeZoom: 18,
    }).addTo(map);

    const baseGroup = L.layerGroup().addTo(map);
    const moduleGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    tileLayerRef.current = tiles;
    baseGroupRef.current = baseGroup;
    moduleGroupRef.current = moduleGroup;

    const fitTight = () => {
      if (!hasGeoCoordinates(packResult.parcel_geojson)) return;
      try {
        const bounds = L.geoJSON(packResult.parcel_geojson as any).getBounds();
        if (bounds.isValid()) {
          if (reserveTitleSpaceRef.current) {
            const w = containerRef.current?.clientWidth ?? 560;
            if (w >= 500) {
              map.fitBounds(bounds, {
                paddingTopLeft: [26, 62],
                paddingBottomRight: [252, 192],
                maxZoom: 20.5,
                animate: false,
              });
            } else {
              map.fitBounds(bounds, {
                paddingTopLeft: [16, 52],
                paddingBottomRight: [16, 182],
                maxZoom: 20.5,
                animate: false,
              });
            }
          } else {
            map.fitBounds(bounds, { padding: [12, 12], maxZoom: 20.6, animate: false });
          }
          onScaleChangeRef.current?.(computeScaleMetrics(map));
        }
      } catch {
        // ignore
      }
    };

    const handleZoomEnd = () => {
      onScaleChangeRef.current?.(computeScaleMetrics(map));
    };
    map.on('zoomend', handleZoomEnd);

    fitTight();
    const ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
      fitTight();
    });
    ro.observe(containerRef.current);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      map.off('zoomend', handleZoomEnd);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      baseGroupRef.current = null;
      moduleGroupRef.current = null;
      moduleLayersRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !hasGeoCoordinates(packResult.parcel_geojson)) return;
    try {
      const bounds = L.geoJSON(packResult.parcel_geojson as any).getBounds();
      if (bounds.isValid()) {
        if (reserveTitleSpace) {
          const w = containerRef.current?.clientWidth ?? 560;
          if (w >= 500) {
            map.fitBounds(bounds, {
              paddingTopLeft: [26, 62],
              paddingBottomRight: [252, 192],
              maxZoom: 20.5,
              animate: false,
            });
          } else {
            map.fitBounds(bounds, {
              paddingTopLeft: [16, 52],
              paddingBottomRight: [16, 182],
              maxZoom: 20.5,
              animate: false,
            });
          }
        } else {
          map.fitBounds(bounds, { padding: [12, 12], maxZoom: 20.6, animate: false });
        }
        onScaleChangeRef.current?.(computeScaleMetrics(map));
      }
    } catch {
      // ignore
    }
  }, [packResult.parcel.pnu, packResult.parcel_geojson, reserveTitleSpace]);

  useEffect(() => {
    if (!tileLayerRef.current) return;
    const showTiles = surfaceStyle === 'satellite';
    tileLayerRef.current.setOpacity(showTiles ? 1 : 0);
  }, [surfaceStyle]);

  useEffect(() => {
    const baseGroup = baseGroupRef.current;
    if (!baseGroup) return;

    baseGroup.clearLayers();
    const isDrafting = surfaceStyle === 'drafting';

    if (hasGeoCoordinates(packResult.parcel_geojson)) {
      if (!isDrafting) {
        L.geoJSON(packResult.parcel_geojson as any, {
          interactive: false,
          style: {
            color: '#111827',
            weight: 4,
            opacity: 0.5,
            fill: false,
          },
        }).addTo(baseGroup);
      }

      L.geoJSON(packResult.parcel_geojson as any, {
        interactive: false,
        style: {
          color: isDrafting ? '#111827' : '#FBBF24',
          weight: isDrafting ? 2 : 2.5,
          dashArray: mode === 'blueprint' ? '6 4' : undefined,
          fillColor: isDrafting ? '#ECFDF5' : '#FFFFFF',
          fillOpacity: isDrafting ? 0.55 : mode === 'cadastral' ? 0.14 : 0.06,
        },
      }).addTo(baseGroup);
    }

    if (hasGeoCoordinates(packResult.usable_polygon_geojson)) {
      L.geoJSON(packResult.usable_polygon_geojson as any, {
        interactive: false,
        style: {
          color: isDrafting ? '#059669' : '#34D399',
          weight: 1.4,
          dashArray: '4 4',
          fillColor: '#10B981',
          fillOpacity: isDrafting ? 0.1 : 0.08,
        },
      }).addTo(baseGroup);
    }
  }, [packResult, mode, surfaceStyle]);

  useEffect(() => {
    const moduleGroup = moduleGroupRef.current;
    if (!moduleGroup) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (mode !== 'blueprint' || !activePacking || !hasGeoCoordinates(activePacking.modules_geojson)) {
      moduleGroup.clearLayers();
      moduleLayersRef.current = [];
      return;
    }

    const ringsList = extractModuleLatLngRings(activePacking.modules_geojson);
    const targetCount = ringsList.length;

    if (!animateWave) {
      moduleGroup.clearLayers();
      moduleLayersRef.current = [];
      for (let i = 0; i < targetCount; i++) {
        const poly = L.polygon(ringsList[i], {
          interactive: false,
          color: '#93C5FD',
          weight: 0.7,
          fillColor: '#1D4ED8',
          fillOpacity: 0.86,
        });
        poly.addTo(moduleGroup);
        moduleLayersRef.current.push(poly);
      }
      return;
    }

    const currentCount = moduleLayersRef.current.length;
    const delta = Math.abs(targetCount - currentCount);
    if (delta === 0) return;

    const totalFrames = 12;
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
            weight: 0.7,
            fillColor: '#1D4ED8',
            fillOpacity: 0.86,
          });
          poly.addTo(moduleGroupRef.current);
          moduleLayersRef.current.push(poly);
        }
        cursor = nextEnd;
      } else if (cursor > targetCount) {
        const nextEnd = Math.max(targetCount, cursor - chunkSize);
        for (let i = cursor - 1; i >= nextEnd; i--) {
          const poly = moduleLayersRef.current.pop();
          if (poly) moduleGroupRef.current.removeLayer(poly);
        }
        cursor = nextEnd;
      }

      if (cursor !== targetCount) {
        rafRef.current = requestAnimationFrame(stepFrame);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(stepFrame);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [mode, activePacking, animateWave]);

  const isDrafting = surfaceStyle === 'drafting';

  return (
    <div
      className={`relative w-full ${heightClassName}`}
      style={
        isDrafting
          ? {
              backgroundColor: '#F8FAFC',
              backgroundImage:
                'linear-gradient(to right, rgba(15,23,42,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(15,23,42,0.035) 1px, transparent 1px), linear-gradient(to right, rgba(15,23,42,0.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(15,23,42,0.07) 1px, transparent 1px)',
              backgroundSize: '20px 20px, 20px 20px, 100px 100px, 100px 100px',
            }
          : undefined
      }
    >
      <div
        ref={containerRef}
        className="h-full w-full"
        style={{ background: 'transparent' }}
      />
    </div>
  );
};

export const FramedParcelSnapshot: React.FC<FramedParcelSnapshotProps> = ({
  packResult,
  mode,
  selectedStrategy = 'strategy_a',
  heightClassName = 'h-[360px] sm:h-[430px]',
  showTitleBlock = false,
  defaultSurfaceStyle = 'satellite',
}) => {
  const uid = useId();
  const [surfaceStyle, setSurfaceStyle] = useState<'satellite' | 'drafting'>(defaultSurfaceStyle);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [scaleInfo, setScaleInfo] = useState<ScaleMetrics>({ meters: 20, px: 64, ratio: 1000 });
  const [modalScaleInfo, setModalScaleInfo] = useState<ScaleMetrics>({
    meters: 20,
    px: 64,
    ratio: 1000,
  });

  const activePacking =
    mode === 'blueprint' && packResult.feasible
      ? selectedStrategy === 'strategy_a'
        ? packResult.packing_a
        : packResult.packing_b
      : null;

  const { parcel } = packResult;
  const parcelPyeong = sqmToPyeong(parcel.area_sqm);
  const strategyLabel = packResult.is_under_100kw_parcel
    ? '최적 배치'
    : selectedStrategy === 'strategy_a'
    ? '소규모 효율형'
    : '최대 수익형';
  const showCadSheet = Boolean(showTitleBlock && mode === 'blueprint' && activePacking);
  const isDrafting = surfaceStyle === 'drafting';

  const renderCadOverlays = (currentScale: ScaleMetrics) => {
    if (!showCadSheet || !activePacking) return null;

    return (
      <>
        {/* 1. Inner Drawing Neatline Border (도곽선) */}
        <div
          className={`pointer-events-none absolute inset-2.5 z-[390] rounded-lg border ${
            isDrafting ? 'border-slate-900/20' : 'border-white/35'
          }`}
        />

        {/* 2. Top-Left: Architectural North Arrow + True Metric Scale Bar */}
        <div className="pointer-events-none absolute top-4 left-4 z-[400] flex items-center gap-2.5">
          <div className="inline-flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 border bg-white border-slate-300 shadow-sm text-[#111827]">
            <div className="flex items-center gap-1.5">
              <svg
                width="18"
                height="22"
                viewBox="0 0 18 22"
                fill="none"
                aria-hidden="true"
                className="shrink-0"
              >
                <polygon points="9,1 3,16 9,13" fill="#111827" />
                <polygon
                  points="9,1 15,16 9,13"
                  fill="#FFFFFF"
                  stroke="#111827"
                  strokeWidth="1.1"
                />
                <text
                  x="9"
                  y="21.5"
                  textAnchor="middle"
                  fontSize="6.5"
                  fontWeight="700"
                  fill="#111827"
                >
                  N
                </text>
              </svg>
              <span className="text-[10.5px] font-semibold text-slate-800 tabular-nums">
                정남향 {packResult.azimuth_deg}°
              </span>
            </div>

            <span className="h-4 w-px bg-slate-300" aria-hidden="true" />

            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2 text-[9px] font-semibold text-slate-700 tabular-nums leading-none">
                <span>0</span>
                <span>{currentScale.meters}m</span>
                <span className="text-slate-500">1:{currentScale.ratio.toLocaleString()}</span>
              </div>
              <div
                style={{ width: currentScale.px }}
                className="h-1.5 flex border border-slate-900 overflow-hidden"
              >
                <div className="flex-1 bg-slate-900" />
                <div className="flex-1 bg-white" />
                <div className="flex-1 bg-slate-900" />
                <div className="flex-1 bg-white" />
              </div>
            </div>
          </div>
        </div>

        {/* 3. Bottom-Left: Minimal CAD Legend (범례) */}
        <div className="pointer-events-none absolute bottom-4 left-4 z-[400] hidden sm:flex">
          <div className="inline-flex items-center gap-3 rounded-lg px-2.5 py-1.5 text-[10px] font-medium border bg-white border-slate-300 text-slate-800 shadow-sm">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-3.5 border-t-2 border-dashed ${
                  isDrafting ? 'border-slate-900' : 'border-amber-500'
                }`}
              />
              <span>지적경계</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 border-t-2 border-dashed border-emerald-600" />
              <span className="tabular-nums">이격 {packResult.boundary_setback_m}m</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-3.5 rounded-[1px] bg-[#1D4ED8] border border-blue-400" />
              <span className="tabular-nums">모듈 ({activePacking.module_watt}W)</span>
            </span>
          </div>
        </div>

        {/* 4. Bottom-Right: Classic KS/ISO Architectural Title Block (도면 표제란) */}
        <div className="pointer-events-none absolute bottom-4 right-4 z-[400] w-[228px] sm:w-[244px]">
          <div className="rounded-md overflow-hidden border border-slate-800 bg-white shadow-md text-[10px] leading-tight text-[#111827]">
            <div className="bg-slate-900 text-white px-2.5 py-1.5 flex items-center justify-between gap-2">
              <span className="font-bold tracking-tight text-[10.5px]">태양광 배치 가도면</span>
              <span className="text-[9.5px] text-amber-300 font-semibold shrink-0">
                {strategyLabel}
              </span>
            </div>

            <div className="px-2.5 py-1.5 border-b border-slate-300 bg-white">
              <div className="text-[9px] text-slate-500">대지 위치</div>
              <div className="mt-0.5 font-bold truncate" title={parcel.full_address}>
                {(parcel.full_address || `${parcel.eupmyeondong} ${parcel.jibun_norm}`).replace(/^제주특별자치도\s+/, '')}
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-slate-300 bg-white">
              <div className="px-2.5 py-1.5 border-b border-slate-300">
                <div className="text-[9px] text-slate-500">지목</div>
                <div className="mt-0.5 font-bold">{parcel.jimok || '-'}</div>
              </div>
              <div className="px-2.5 py-1.5 border-b border-slate-300">
                <div className="text-[9px] text-slate-500">대지 면적</div>
                <div className="mt-0.5 font-bold tabular-nums">
                  {parcel.area_sqm.toLocaleString()}㎡
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-slate-300 bg-white">
              <div className="px-2.5 py-1.5 border-b border-slate-300">
                <div className="text-[9px] text-slate-500">설치 용량</div>
                <div className="mt-0.5 font-bold tabular-nums">
                  {activePacking.dc_capacity_kw}kWp
                </div>
              </div>
              <div className="px-2.5 py-1.5 border-b border-slate-300">
                <div className="text-[9px] text-slate-500">태양광 모듈</div>
                <div className="mt-0.5 font-bold tabular-nums">
                  {activePacking.module_watt}W × {activePacking.module_count}매
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-slate-300 bg-white">
              <div className="px-2.5 py-1.5 border-b border-slate-300">
                <div className="text-[9px] text-slate-500">인버터</div>
                <div className="mt-0.5 font-bold tabular-nums">
                  {activePacking.inverter_spec_label || `AC ${activePacking.inverter_ac_kw}kW`}
                </div>
              </div>
              <div className="px-2.5 py-1.5 border-b border-slate-300">
                <div className="text-[9px] text-slate-500">스트링 (2L)</div>
                <div className="mt-0.5 font-bold tabular-nums">
                  {activePacking.string_series_count && activePacking.string_parallel_count
                    ? `${activePacking.string_series_count}직렬 × ${activePacking.string_parallel_count}`
                    : `${packResult.tilt_deg}° / ${packResult.boundary_setback_m}m`}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-slate-300 bg-white">
              <div className="px-2.5 py-1.5">
                <div className="text-[9px] text-slate-500">어레이 · 경사</div>
                <div className="mt-0.5 font-bold tabular-nums">
                  {packResult.row_pitch_m.toFixed(1)}m / {packResult.tilt_deg}°
                </div>
              </div>
              <div className="px-2.5 py-1.5">
                <div className="text-[9px] text-slate-500">부지 점유율</div>
                <div className="mt-0.5 font-bold tabular-nums">
                  {activePacking.occupied_area_pct}%
                </div>
              </div>
            </div>
          </div>
        </div>
      </>
    );
  };

  return (
    <>
      <div className="relative isolate z-0 rounded-2xl overflow-hidden border border-slate-200/90 bg-white">
        <div className="relative">
          <SnapshotCanvas
            packResult={packResult}
            mode={mode}
            selectedStrategy={selectedStrategy}
            surfaceStyle={surfaceStyle}
            heightClassName={heightClassName}
            animateWave={true}
            reserveTitleSpace={showCadSheet}
            onScaleChange={setScaleInfo}
          />

          {renderCadOverlays(scaleInfo)}

          {/* Top-right Controls (Surface toggle & Expand unified across cadastral and blueprint) */}
          <div
            className={`absolute z-[400] flex items-center gap-1.5 ${
              showTitleBlock ? 'top-4 right-4' : 'top-3 right-3'
            }`}
          >
            <div className="inline-flex p-0.5 rounded-lg bg-white border border-slate-300 shadow-sm text-[11px] font-semibold">
              {(
                [
                  {
                    id: 'satellite' as const,
                    label: mode === 'blueprint' ? '위성 가도면' : '위성 지도',
                  },
                  { id: 'drafting' as const, label: '도면 보기' },
                ] as const
              ).map((tab) => {
                const active = surfaceStyle === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSurfaceStyle(tab.id)}
                    className={`relative px-2.5 py-1 rounded-md transition-colors ${
                      active ? 'text-white' : 'text-slate-600 hover:text-[#111827]'
                    }`}
                  >
                    {active && (
                      <motion.div
                        layoutId={`chat-blueprint-surface-${uid}`}
                        transition={SPRING_SNAPPY}
                        className="absolute inset-0 rounded-md bg-[#111827]"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setExpanded(true)}
              title="도면 크게 보기"
              className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 shadow-sm px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:text-[#111827] transition-colors"
            >
              <Maximize2 className="h-3 w-3" />
              <span>크게 보기</span>
            </button>
          </div>
        </div>

        {/* Minimal Caption Footer (Step 2 only; Step 3 CAD sheet keeps all specs inside the drawing) */}
        {!showTitleBlock && (
          <div className="px-4 py-2.5 bg-[#FAFAFA] border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-medium text-[#111827] truncate">
              {parcel.full_address} · 지목 {parcel.jimok || '-'}
            </span>
            <span className="tabular-nums text-slate-500">
              {mode === 'blueprint' && activePacking
                ? `패널 ${activePacking.module_count}장 (${activePacking.dc_capacity_kw}kW) · 부지 점유 ${activePacking.occupied_area_pct}%`
                : `${parcel.area_sqm.toLocaleString()}㎡ (약 ${parcelPyeong.toLocaleString()}평)`}
            </span>
          </div>
        )}
      </div>

      {/* Expanded Blueprint Modal */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setExpanded(false)}
            className="fixed inset-0 z-[1200] bg-gray-900/50 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={SPRING_SMOOTH}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl rounded-2xl overflow-hidden bg-white shadow-2xl border border-slate-200"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <div className="text-sm font-bold text-[#111827]">
                  {parcel.full_address} · {mode === 'blueprint' ? '배치 가도면' : '지적도'}
                  {activePacking && (
                    <span className="ml-2 text-xs font-medium text-slate-500 tabular-nums">
                      ({activePacking.module_count}장 · {activePacking.dc_capacity_kw}kW · 부지 점유{' '}
                      {activePacking.occupied_area_pct}%)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="inline-flex p-0.5 rounded-lg bg-slate-100 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setSurfaceStyle('satellite')}
                      className={`px-2.5 py-1 rounded-md ${
                        surfaceStyle === 'satellite'
                          ? 'bg-[#111827] text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      {mode === 'blueprint' ? '위성 가도면' : '위성 지도'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSurfaceStyle('drafting')}
                      className={`px-2.5 py-1 rounded-md ${
                        surfaceStyle === 'drafting'
                          ? 'bg-[#111827] text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      도면 보기
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="relative">
                <SnapshotCanvas
                  packResult={packResult}
                  mode={mode}
                  selectedStrategy={selectedStrategy}
                  surfaceStyle={surfaceStyle}
                  heightClassName="h-[72vh]"
                  animateWave={false}
                  reserveTitleSpace={showCadSheet}
                  onScaleChange={setModalScaleInfo}
                />
                {renderCadOverlays(modalScaleInfo)}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
