import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  Crosshair,
  Minus,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useSpring, useTransform } from 'motion/react';
import {
  FeaturedParcelItem,
  GeoJSONGeometry,
  ParcelPackResponse,
  ParcelSearchItem,
  PhysicalSimulationResponse,
  SSEAgentEvent,
} from '../types/api';
import {
  fetchFeaturedParcels,
  packParcel,
  searchParcels,
  streamAgentWorkflow,
} from '../api/client';
import { formatKrwKorean, sqmToPyeong } from '../data/jejuConfig';
import { SPRING_SMOOTH, SPRING_SNAPPY } from '../lib/motion';
import { ScenarioADrawer } from '../components/ScenarioADrawer';
import { RiskReportView } from '../components/views/RiskReportView';
import { ValidationReportView } from '../components/views/ValidationReportView';

const ARCGIS_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

const DEFAULT_JEJU_CENTER: [number, number] = [33.438313, 126.673107];
const DEFAULT_FEATURED_PNU = '5011025929104430000';

const SCAN_MESSAGES = [
  '지적 경계 추출 중',
  '동지 음영 이격 계산 중',
  '625W 모듈 패킹 중',
];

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

function extractMetrics(sim: PhysicalSimulationResponse) {
  const sc0 =
    sim.curtailment_scenarios.find((s) => s.curtailment_rate === 0.0) ??
    sim.curtailment_scenarios[0];
  const sc10 =
    sim.curtailment_scenarios.find((s) => s.curtailment_rate === 0.1) ??
    sim.curtailment_scenarios[sim.curtailment_scenarios.length - 1];

  const capex = sim.financials.capex_krw;
  const opex = sim.financials.annual_opex_krw;
  return {
    capex,
    opex,
    annualNetProfit0: sc0 ? sc0.annual_revenue_year1_krw - opex : 0,
    annualNetProfit10: sc10 ? sc10.annual_revenue_year1_krw - opex : 0,
    npv0: sc0?.npv_krw ?? 0,
    npv10: sc10?.npv_krw ?? 0,
    payback0: sc0?.payback_years ?? 0,
    payback10: sc10?.payback_years ?? 0,
    irr0: sc0?.irr_pct ?? null,
    annualGenKwh: sim.annual_generation_kwh,
  };
}

interface RollingMetricProps {
  value: number;
  format: (n: number) => string;
  className?: string;
}

const RollingMetric: React.FC<RollingMetricProps> = ({ value, format, className = '' }) => {
  const spring = useSpring(value * 0.72, { stiffness: 200, damping: 27, mass: 0.85 });

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      spring.set(value);
    });
    return () => cancelAnimationFrame(id);
  }, [spring, value]);

  const display = useTransform(spring, (latest) => format(latest));
  return <motion.span className={`tabular-nums ${className}`}>{display}</motion.span>;
};

export const WorkspacePrototypeView: React.FC = () => {
  // Core parcel & packing state
  const [featured, setFeatured] = useState<FeaturedParcelItem[]>([]);
  const [selectedPnu, setSelectedPnu] = useState<string>(DEFAULT_FEATURED_PNU);
  const [packResult, setPackResult] = useState<ParcelPackResponse | null>(null);
  const [packLoading, setPackLoading] = useState<boolean>(false);
  const [packError, setPackError] = useState<string | null>(null);

  // Strategy & tuning
  const [strategy, setStrategy] = useState<'strategy_a' | 'strategy_b'>('strategy_a');
  const [tiltDeg, setTiltDeg] = useState<number>(25);
  const [boundarySetbackM, setBoundarySetbackM] = useState<number>(1.5);
  const [compareOpen, setCompareOpen] = useState<boolean>(false);
  const [tuningOpen, setTuningOpen] = useState<boolean>(false);

  // Search autocomplete
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<ParcelSearchItem[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Report overlay & dropdown
  const [reportMenuOpen, setReportMenuOpen] = useState<boolean>(false);
  const [activeReport, setActiveReport] = useState<'risk' | 'validation' | null>(null);
  const reportMenuRef = useRef<HTMLDivElement | null>(null);

  // Scenario A AI Drawer
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [agentRunning, setAgentRunning] = useState<boolean>(false);
  const [agentEvents, setAgentEvents] = useState<SSEAgentEvent[]>([]);
  const [agentSummary, setAgentSummary] = useState<string>('');
  const [validationPassed, setValidationPassed] = useState<boolean | null>(null);
  const agentAbortRef = useRef<(() => void) | null>(null);

  // Dynamic Island scan text ticker
  const [scanMsgIdx, setScanMsgIdx] = useState<number>(0);

  // Leaflet refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseGroupRef = useRef<L.LayerGroup | null>(null);
  const moduleGroupRef = useRef<L.LayerGroup | null>(null);
  const moduleLayersRef = useRef<L.Polygon[]>([]);
  const lastFittedPnuRef = useRef<string | null>(null);
  const lastModuleKeyRef = useRef<string>('');
  const rafRef = useRef<number | null>(null);
  const packAbortRef = useRef<AbortController | null>(null);

  // Load featured parcels & run initial pack
  const runPack = useCallback(
    async (pnu: string, tilt: number, setback: number) => {
      if (packAbortRef.current) {
        packAbortRef.current.abort();
      }
      const controller = new AbortController();
      packAbortRef.current = controller;

      setSelectedPnu(pnu);
      setPackLoading(true);
      setPackError(null);

      try {
        const res = await packParcel(
          pnu,
          { tilt_deg: tilt, azimuth_deg: 180, boundary_setback_m: setback },
          controller.signal
        );
        setPackResult(res);
        if (res.is_under_90kw_parcel) {
          setStrategy('strategy_a');
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setPackError(err?.message || '필지 정보를 불러오지 못했습니다.');
        }
      } finally {
        if (packAbortRef.current === controller) {
          setPackLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const data = await fetchFeaturedParcels();
        if (!mounted) return;
        setFeatured(data.items);
        const firstPnu = data.items[0]?.pnu || DEFAULT_FEATURED_PNU;
        runPack(firstPnu, 25, 1.5);
      } catch {
        if (mounted) runPack(DEFAULT_FEATURED_PNU, 25, 1.5);
      }
    })();

    return () => {
      mounted = false;
      packAbortRef.current?.abort();
      agentAbortRef.current?.();
    };
  }, [runPack]);

  // Cycle loading scan message
  useEffect(() => {
    if (!packLoading) {
      setScanMsgIdx(0);
      return;
    }
    const timer = setInterval(() => {
      setScanMsgIdx((i) => (i + 1) % SCAN_MESSAGES.length);
    }, 650);
    return () => clearInterval(timer);
  }, [packLoading]);

  // Outside click handlers for search & report menu
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
      if (reportMenuRef.current && !reportMenuRef.current.contains(e.target as Node)) {
        setReportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Debounced search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchParcels(trimmed, 8, controller.signal);
        setSearchResults(res.items);
        setDropdownOpen(true);
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setSearchResults([]);
        }
      } finally {
        setSearching(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  // Initialize Full-Bleed Leaflet Canvas Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const canvasRenderer = L.canvas({ padding: 0.5 });
    const map = L.map(mapContainerRef.current, {
      preferCanvas: true,
      renderer: canvasRenderer,
      center: DEFAULT_JEJU_CENTER,
      zoom: 17,
      minZoom: 11,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer(ARCGIS_SATELLITE_URL, {
      attribution: 'Tiles &copy; Esri &mdash; Maxar, Earthstar Geographics',
      maxZoom: 19,
      maxNativeZoom: 19,
    }).addTo(map);

    const baseGroup = L.layerGroup().addTo(map);
    const moduleGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    baseGroupRef.current = baseGroup;
    moduleGroupRef.current = moduleGroup;

    const ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    ro.observe(mapContainerRef.current);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      baseGroupRef.current = null;
      moduleGroupRef.current = null;
      moduleLayersRef.current = [];
    };
  }, []);

  const fitParcelBounds = useCallback((geojson: GeoJSONGeometry, animate: boolean) => {
    const map = mapRef.current;
    if (!map || !hasGeoCoordinates(geojson)) return;

    try {
      const bounds = L.geoJSON(geojson as any).getBounds();
      if (!bounds.isValid()) return;

      const isDesktop = window.innerWidth >= 1024;
      map.fitBounds(bounds, {
        paddingTopLeft: isDesktop ? [448, 68] : [24, 24],
        paddingBottomRight: isDesktop ? [56, 72] : [24, 24],
        maxZoom: 19,
        animate,
        duration: 0.75,
      });
    } catch (e) {
      console.warn('fitBounds failed:', e);
    }
  }, []);

  // Fit bounds when PNU changes
  useEffect(() => {
    if (!packResult || !hasGeoCoordinates(packResult.parcel_geojson)) return;
    const pnu = packResult.parcel.pnu;
    if (lastFittedPnuRef.current === pnu) return;

    fitParcelBounds(packResult.parcel_geojson, lastFittedPnuRef.current !== null);
    lastFittedPnuRef.current = pnu;
  }, [packResult, fitParcelBounds]);

  // Draw parcel boundary + setback area
  useEffect(() => {
    const baseGroup = baseGroupRef.current;
    if (!baseGroup) return;

    baseGroup.clearLayers();
    if (!packResult) return;

    if (hasGeoCoordinates(packResult.parcel_geojson)) {
      L.geoJSON(packResult.parcel_geojson as any, {
        interactive: false,
        style: {
          color: '#0F172A',
          weight: 4.5,
          opacity: 0.55,
          fill: false,
        },
      }).addTo(baseGroup);

      L.geoJSON(packResult.parcel_geojson as any, {
        interactive: false,
        style: {
          color: '#FBBF24',
          weight: 2.5,
          dashArray: '7 5',
          fillColor: '#FFFFFF',
          fillOpacity: 0.08,
        },
      }).addTo(baseGroup);
    }

    if (hasGeoCoordinates(packResult.usable_polygon_geojson)) {
      L.geoJSON(packResult.usable_polygon_geojson as any, {
        interactive: false,
        style: {
          color: '#34D399',
          weight: 1.4,
          dashArray: '4 4',
          fillColor: '#10B981',
          fillOpacity: 0.11,
        },
      }).addTo(baseGroup);
    }
  }, [packResult]);

  const isUnder90 = packResult?.is_under_90kw_parcel ?? false;
  const effectiveStrategy = isUnder90 ? 'strategy_a' : strategy;
  const activePacking =
    packResult?.feasible
      ? effectiveStrategy === 'strategy_a'
        ? packResult.packing_a
        : packResult.packing_b
      : null;

  // Incremental South-to-North Canvas Module Wave
  useEffect(() => {
    const moduleGroup = moduleGroupRef.current;
    if (!moduleGroup) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (!packResult?.feasible || !activePacking || !hasGeoCoordinates(activePacking.modules_geojson)) {
      moduleGroup.clearLayers();
      moduleLayersRef.current = [];
      lastModuleKeyRef.current = '';
      return;
    }

    const ringsList = extractModuleLatLngRings(activePacking.modules_geojson);
    const pnu = packResult.parcel.pnu;
    const prevKey = lastModuleKeyRef.current;
    const configSig = `${packResult.tilt_deg}:${packResult.boundary_setback_m}`;
    const nextKey = `${pnu}:${configSig}:${effectiveStrategy}:${ringsList.length}`;
    const isSameConfigToggle =
      prevKey.startsWith(`${pnu}:${configSig}:`) && moduleLayersRef.current.length > 0;

    if (!isSameConfigToggle) {
      moduleGroup.clearLayers();
      moduleLayersRef.current = [];
    }

    const targetCount = ringsList.length;
    const currentCount = isSameConfigToggle ? moduleLayersRef.current.length : 0;
    const delta = Math.abs(targetCount - currentCount);

    if (delta === 0) {
      lastModuleKeyRef.current = nextKey;
      return;
    }

    const totalFrames = 14;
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
            fillOpacity: 0.85,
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
  }, [packResult, activePacking, effectiveStrategy]);

  const handleOpenScenarioA = async () => {
    if (!packResult || !packResult.feasible || !activePacking) return;

    setDrawerOpen(true);
    setAgentRunning(true);
    setAgentEvents([]);
    setAgentSummary('');
    setValidationPassed(null);

    agentAbortRef.current?.();

    const abort = await streamAgentWorkflow(
      {
        scenario: 'scenario_a',
        preset_id: packResult.nearest_weather.preset_id,
        tilt_deg: tiltDeg,
        azimuth_deg: 180,
        module_count: activePacking.module_count,
        module_watt: activePacking.module_watt,
        inverter_ac_kw: activePacking.inverter_ac_kw,
        capex_krw: activePacking.capex_krw,
        annual_opex_krw: activePacking.annual_opex_krw,
      },
      (event) => {
        setAgentEvents((prev) => [...prev, event]);
        if (event.event_type === 'message' && event.payload.text) {
          setAgentSummary((prev) =>
            prev ? `${prev}\n\n${event.payload.text}` : event.payload.text
          );
        }
        if (event.event_type === 'validation') {
          setValidationPassed(Boolean(event.payload.validation_passed));
        }
      },
      () => setAgentRunning(false),
      () => setAgentRunning(false)
    );

    agentAbortRef.current = abort;
  };

  const packingA = packResult?.packing_a ?? null;
  const packingB = packResult?.packing_b ?? null;
  const simA = packResult?.simulation_a ? extractMetrics(packResult.simulation_a) : null;
  const simB = packResult?.simulation_b ? extractMetrics(packResult.simulation_b) : null;
  const activeMetrics = effectiveStrategy === 'strategy_a' ? simA : simB;
  const parcel = packResult?.parcel;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-900 select-none sm:select-auto font-sans">
      {/* ===================================================================== */}
      {/* FULL-BLEED LIVING SATELLITE MAP                                       */}
      {/* ===================================================================== */}
      <div ref={mapContainerRef} className="absolute inset-0 z-0 h-full w-full" />

      {/* Top-Center Dynamic Island (centered over open right map canvas on lg) */}
      <div className="pointer-events-none fixed top-4 inset-x-4 lg:left-[428px] lg:right-48 z-20 flex justify-center">
        <AnimatePresence>
          {packLoading && (
            <motion.div
              key="ws-loading-island"
              initial={{ opacity: 0, y: -12, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.94 }}
              transition={SPRING_SNAPPY}
              className="rounded-full bg-[#111827]/92 text-white px-4 py-2 shadow-xl backdrop-blur-md border border-white/10 flex items-center gap-2.5 text-xs font-medium"
            >
              <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
              <AnimatePresence mode="wait">
                <motion.span
                  key={SCAN_MESSAGES[scanMsgIdx]}
                  initial={{ opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.14 }}
                >
                  {SCAN_MESSAGES[scanMsgIdx]}
                </motion.span>
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Top-Right Minimal Floating Toolbar */}
      <div
        ref={reportMenuRef}
        className="fixed top-4 right-4 z-30 flex items-center gap-2"
      >
        <div className="relative">
          <button
            type="button"
            onClick={() => setReportMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/95 hover:bg-white backdrop-blur-md px-3.5 py-2 text-xs font-semibold text-[#111827] shadow-lg border border-black/[0.08] transition-colors"
          >
            <span>전문가 보고서</span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-slate-500 transition-transform ${
                reportMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <AnimatePresence>
            {reportMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.97 }}
                transition={SPRING_SNAPPY}
                className="absolute right-0 mt-2 w-64 rounded-2xl bg-white p-1.5 shadow-2xl border border-black/[0.08] origin-top-right"
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveReport('risk');
                    setReportMenuOpen(false);
                  }}
                  className="w-full flex items-start gap-2.5 rounded-xl p-2.5 text-left hover:bg-slate-50 transition-colors"
                >
                  <ShieldAlert className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-[#111827]">
                      AI 운영 리스크 진단 보고서
                    </div>
                    <div className="text-[11px] text-slate-500">
                      인버터 장애 사례 & 멀티에이전트 협업
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveReport('validation');
                    setReportMenuOpen(false);
                  }}
                  className="w-full flex items-start gap-2.5 rounded-xl p-2.5 text-left hover:bg-slate-50 transition-colors"
                >
                  <BarChart3 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-[#111827]">
                      AI 예측 신뢰도 검증 보고서
                    </div>
                    <div className="text-[11px] text-slate-500">
                      PVDAQ 2107 실측 4종 모델 검증
                    </div>
                  </div>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <a
          href="/"
          className="rounded-xl bg-[#111827]/90 hover:bg-[#111827] backdrop-blur-md px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-white/10 transition-colors"
        >
          기존 화면
        </a>
      </div>

      {/* Bottom-Right Minimal Map Controls */}
      <div className="fixed bottom-5 right-4 z-20 hidden sm:flex flex-col gap-2">
        <div className="rounded-xl bg-white/95 backdrop-blur-md shadow-lg border border-black/[0.08] overflow-hidden flex flex-col divide-y divide-slate-200/80">
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            className="p-2.5 text-slate-700 hover:bg-slate-50 hover:text-[#111827] transition-colors"
            aria-label="확대"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            className="p-2.5 text-slate-700 hover:bg-slate-50 hover:text-[#111827] transition-colors"
            aria-label="축소"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            if (packResult?.parcel_geojson) fitParcelBounds(packResult.parcel_geojson, true);
          }}
          title="필지 경계 맞춤"
          className="p-2.5 rounded-xl bg-white/95 hover:bg-white backdrop-blur-md text-slate-700 hover:text-[#111827] shadow-lg border border-black/[0.08] transition-colors"
        >
          <Crosshair className="h-4 w-4" />
        </button>
      </div>

      {/* Bottom-Center Razor-Thin Idle Land Indicator over Open Map */}
      {activePacking && (
        <div className="pointer-events-none fixed bottom-5 left-[428px] right-20 z-20 hidden lg:flex justify-center">
          <div className="rounded-full bg-white/94 backdrop-blur-md px-4 py-2 shadow-lg border border-black/[0.08] flex items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="h-2 w-2 rounded-full bg-blue-600" />
              패널 <strong className="text-[#111827] tabular-nums">{activePacking.module_count}장</strong>
            </span>
            <span className="text-slate-300">|</span>
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              유휴부지{' '}
              <strong className="text-[#111827] tabular-nums">
                {activePacking.idle_area_sqm.toLocaleString()}㎡ ({activePacking.idle_area_pct}%)
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* LEFT FLOATING EDITORIAL SIDE PANEL (95% Monochrome Apple/Toss Style)  */}
      {/* ===================================================================== */}
      <aside className="fixed inset-x-3 bottom-3 top-auto max-h-[58vh] lg:inset-x-auto lg:top-4 lg:bottom-4 lg:left-4 lg:w-[400px] lg:max-h-none z-30 flex flex-col rounded-2xl bg-white/96 backdrop-blur-xl border border-black/[0.08] shadow-2xl overflow-hidden">
        {/* Panel Fixed Header: Brand + Search + Quick Featured */}
        <div className="p-5 pb-4 border-b border-slate-200/80 space-y-3.5 shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sun className="h-4 w-4 text-[#D97706]" />
              <span className="text-[15px] font-bold tracking-tight text-[#111827]">
                SolarTwin JEJU
              </span>
            </div>
            <span className="text-[11px] font-medium text-slate-400 tabular-nums">
              제주 887,823 필지
            </span>
          </div>

          {/* Search Bar */}
          <div className="relative" ref={searchBoxRef}>
            <div className="relative flex items-center">
              <Search className="h-4 w-4 text-slate-400 absolute left-3.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => {
                  if (searchResults.length > 0) setDropdownOpen(true);
                }}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="제주 지번 검색 (예: 교래리 443, 애월읍)"
                className="w-full rounded-xl bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-slate-300 focus:outline-none pl-10 pr-9 py-2.5 text-[13px] font-medium text-[#111827] placeholder:text-slate-400 transition-colors"
              />
              {searching ? (
                <span className="h-3.5 w-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin absolute right-3" />
              ) : (
                searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                      setDropdownOpen(false);
                    }}
                    className="absolute right-2.5 p-1 rounded-lg text-slate-400 hover:text-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )
              )}
            </div>

            <AnimatePresence>
              {dropdownOpen && searchQuery.trim() && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.14 }}
                  className="absolute left-0 right-0 mt-1.5 rounded-xl bg-white border border-slate-200 shadow-xl z-50 max-h-60 overflow-y-auto divide-y divide-slate-100"
                >
                  {searchResults.length === 0 && !searching ? (
                    <div className="p-3.5 text-xs text-slate-500 text-center">
                      일치하는 제주 지번이 없습니다.
                    </div>
                  ) : (
                    searchResults.map((item) => (
                      <button
                        key={item.pnu}
                        type="button"
                        onClick={() => {
                          setSearchQuery(item.full_address);
                          setDropdownOpen(false);
                          setTiltDeg(25);
                          setBoundarySetbackM(1.5);
                          runPack(item.pnu, 25, 1.5);
                        }}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#111827] truncate">
                            {item.full_address}
                          </div>
                          <div className="text-[11px] text-slate-400">지목 {item.jimok}</div>
                        </div>
                        <span className="text-xs font-semibold text-[#111827] tabular-nums shrink-0">
                          {item.area_sqm.toLocaleString()}㎡
                        </span>
                      </button>
                    ))
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* 1-Row Quick Featured Parcels */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {featured.map((item) => {
              const active = selectedPnu === item.pnu;
              return (
                <button
                  key={item.pnu}
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setDropdownOpen(false);
                    setTiltDeg(25);
                    setBoundarySetbackM(1.5);
                    runPack(item.pnu, 25, 1.5);
                  }}
                  className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#111827] text-white'
                      : 'bg-[#F3F4F6] text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  {item.label.replace(/^[^ ]+ /, '')}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Editorial Body */}
        <div className="flex-1 overflow-y-auto px-5 divide-y divide-slate-200/75">
          {/* Parcel Title & Single Muted Meta Line */}
          <div className="py-4 space-y-1">
            <h1 className="text-[16px] font-bold text-[#111827] leading-snug">
              {parcel ? parcel.full_address : '필지 정보를 불러오는 중…'}
            </h1>
            {parcel && packResult && (
              <p className="text-xs text-slate-500 tabular-nums">
                지목 {parcel.jimok || '-'} · {parcel.area_sqm.toLocaleString()}㎡ (약{' '}
                {sqmToPyeong(parcel.area_sqm).toLocaleString()}평) ·{' '}
                {packResult.nearest_weather.preset_name.split(' ')[1] ||
                  packResult.nearest_weather.preset_name}{' '}
                기상 ({packResult.nearest_weather.distance_km}km)
              </p>
            )}
          </div>

          {/* Error or Infeasible Notice */}
          {(packError || (packResult && !packResult.feasible && !packLoading)) && (
            <div className="py-4">
              <div className="rounded-xl bg-amber-50/80 border border-amber-200/80 p-3.5 text-xs text-amber-950 space-y-1">
                <div className="font-semibold flex items-center gap-1.5 text-[#B45309]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>설치 불가 필지</span>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  {packError || packResult?.infeasible_reason}
                </p>
              </div>
            </div>
          )}

          {/* Strategy Segmented Switch + Hero Metric + Financial Ledger */}
          {packResult?.feasible && activePacking && activeMetrics && (
            <>
              <div className="py-4 space-y-4">
                {/* Apple-Style Segmented Control */}
                {!isUnder90 && packingA && packingB ? (
                  <div className="grid grid-cols-2 p-1 rounded-xl bg-[#F3F4F6]">
                    {(
                      [
                        {
                          id: 'strategy_a' as const,
                          label: `전략 A · ${packingA.module_count}장`,
                          sub: '90kW 미만',
                        },
                        {
                          id: 'strategy_b' as const,
                          label: `전략 B · ${packingB.module_count}장`,
                          sub: '최대 패킹',
                        },
                      ] as const
                    ).map((tab) => {
                      const active = strategy === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setStrategy(tab.id)}
                          className={`relative py-2 px-2.5 rounded-lg text-center transition-colors ${
                            active ? 'text-[#111827]' : 'text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          {active && (
                            <motion.div
                              layoutId="ws-strategy-thumb"
                              transition={SPRING_SNAPPY}
                              className="absolute inset-0 rounded-lg bg-white shadow-sm"
                            />
                          )}
                          <div className="relative z-10">
                            <div className="text-xs font-bold tabular-nums">{tab.label}</div>
                            <div className="text-[10px] text-slate-400 font-medium">{tab.sub}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl bg-[#F4F5F7] px-3.5 py-2 text-xs font-medium text-slate-600 flex items-center justify-between">
                    <span>90kW 미만 소형 필지 단일 최적안</span>
                    <span className="font-bold text-[#111827] tabular-nums">
                      {activePacking.module_count}장 ({activePacking.dc_capacity_kw}kW)
                    </span>
                  </div>
                )}

                {/* Hero Net Profit Typography */}
                <div className="space-y-1 pt-1">
                  <div className="text-xs font-medium text-slate-500">매년 예상 순수익</div>
                  <div className="text-[32px] font-extrabold tracking-tight text-[#111827] leading-none">
                    <RollingMetric value={activeMetrics.annualNetProfit0} format={formatKrwKorean} />
                  </div>
                  <div className="text-xs text-slate-500 pt-1 tabular-nums">
                    초기 투자{' '}
                    <strong className="text-[#111827]">{formatKrwKorean(activeMetrics.capex)}</strong>{' '}
                    · 회수 <strong className="text-[#111827]">{activeMetrics.payback0}년</strong> ·
                    IRR <strong className="text-[#111827]">{activeMetrics.irr0 ?? '-'}%</strong>
                  </div>
                </div>
              </div>

              {/* Clean Key-Value Financial Ledger */}
              <div className="py-3.5 space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">20년 누적 순수익 (NPV)</span>
                  <span className="font-semibold text-[#111827]">
                    <RollingMetric value={activeMetrics.npv0} format={formatKrwKorean} />
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">출력제어 10% 가정 시</span>
                  <span className="font-semibold text-[#111827]">
                    연 <RollingMetric value={activeMetrics.annualNetProfit10} format={formatKrwKorean} />
                  </span>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">남는 유휴부지</span>
                    <span className="font-semibold text-emerald-700 tabular-nums">
                      {activePacking.idle_area_sqm.toLocaleString()}㎡ ({activePacking.idle_area_pct}% ·{' '}
                      {sqmToPyeong(activePacking.idle_area_sqm)}평)
                    </span>
                  </div>
                  <div className="h-1 w-full rounded-full bg-emerald-100 overflow-hidden flex">
                    <motion.div
                      animate={{ width: `${activePacking.occupied_area_pct}%` }}
                      transition={SPRING_SMOOTH}
                      className="h-full bg-[#1D4ED8]"
                    />
                    <motion.div
                      animate={{ width: `${activePacking.idle_area_pct}%` }}
                      transition={SPRING_SMOOTH}
                      className="h-full bg-emerald-500"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">출력제어 설비 의무</span>
                  <span
                    className={`font-semibold ${
                      activePacking.includes_curtailment_equipment
                        ? 'text-[#B45309]'
                        : 'text-emerald-700'
                    }`}
                  >
                    {activePacking.includes_curtailment_equipment ? '포함 (90kW 초과)' : '면제 (90kW 미만)'}
                  </span>
                </div>
              </div>

              {/* Collapsible 1: Strategy A vs B Side-by-Side Comparison */}
              {!isUnder90 && packingA && packingB && simA && simB && (
                <div className="py-1">
                  <button
                    type="button"
                    onClick={() => setCompareOpen((v) => !v)}
                    className="w-full py-2.5 flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-[#111827]"
                  >
                    <span>전략 A vs B 상세 비교</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${compareOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {compareOpen && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={SPRING_SMOOTH}
                        className="overflow-hidden"
                      >
                        <div className="pb-3 text-xs">
                          <div className="grid grid-cols-3 gap-2 py-1.5 text-slate-400 border-b border-slate-100">
                            <span>항목</span>
                            <span className="text-right font-semibold text-[#111827]">전략 A</span>
                            <span className="text-right font-semibold text-[#111827]">전략 B</span>
                          </div>
                          {[
                            ['용량', `${packingA.dc_capacity_kw}kW`, `${packingB.dc_capacity_kw}kW`],
                            ['초기 투자', formatKrwKorean(simA.capex), formatKrwKorean(simB.capex)],
                            [
                              '연 순수익',
                              formatKrwKorean(simA.annualNetProfit0),
                              formatKrwKorean(simB.annualNetProfit0),
                            ],
                            ['20년 NPV', formatKrwKorean(simA.npv0), formatKrwKorean(simB.npv0)],
                            ['유휴부지', `${packingA.idle_area_pct}%`, `${packingB.idle_area_pct}%`],
                            ['IRR / 회수', `${simA.irr0}% · ${simA.payback0}y`, `${simB.irr0}% · ${simB.payback0}y`],
                          ].map(([k, a, b]) => (
                            <div
                              key={k}
                              className="grid grid-cols-3 gap-2 py-1.5 border-b border-slate-100/70 tabular-nums"
                            >
                              <span className="text-slate-500">{k}</span>
                              <span className="text-right font-medium text-[#111827]">{a}</span>
                              <span className="text-right font-medium text-[#111827]">{b}</span>
                            </div>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Collapsible 2: Tilt & Boundary Setback Tuning */}
              <div className="py-1">
                <button
                  type="button"
                  onClick={() => setTuningOpen((v) => !v)}
                  className="w-full py-2.5 flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-[#111827]"
                >
                  <span>경사각 · 이격거리 조정</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${tuningOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {tuningOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={SPRING_SMOOTH}
                      className="overflow-hidden"
                    >
                      <div className="pb-3.5 space-y-3 text-xs">
                        <div className="space-y-1">
                          <div className="flex justify-between">
                            <span className="text-slate-500">경사각</span>
                            <span className="font-semibold text-[#111827] tabular-nums">{tiltDeg}°</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={45}
                            step={1}
                            value={tiltDeg}
                            onChange={(e) => setTiltDeg(Number(e.target.value))}
                            className="w-full accent-[#111827] cursor-pointer"
                          />
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between">
                            <span className="text-slate-500">경계 이격거리</span>
                            <span className="font-semibold text-[#111827] tabular-nums">
                              {boundarySetbackM.toFixed(1)}m
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.5}
                            max={5.0}
                            step={0.5}
                            value={boundarySetbackM}
                            onChange={(e) => setBoundarySetbackM(Number(e.target.value))}
                            className="w-full accent-[#111827] cursor-pointer"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={packLoading}
                          onClick={() => runPack(selectedPnu, tiltDeg, boundarySetbackM)}
                          className="w-full rounded-lg bg-[#F3F4F6] hover:bg-slate-200 py-2 font-semibold text-[#111827] transition-colors"
                        >
                          조건 반영해 다시 배치
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </>
          )}
        </div>

        {/* Fixed Panel Footer CTA */}
        <div className="p-4 border-t border-slate-200/80 bg-white shrink-0">
          <motion.button
            type="button"
            disabled={!packResult?.feasible || packLoading}
            whileTap={{ scale: 0.98 }}
            transition={SPRING_SNAPPY}
            onClick={handleOpenScenarioA}
            className="w-full rounded-xl bg-[#111827] hover:bg-slate-800 disabled:opacity-40 text-white py-3 px-4 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            <span>AI 투자 의견 브리핑</span>
          </motion.button>
        </div>
      </aside>

      {/* Scenario A AI Drawer */}
      <ScenarioADrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        siteName={parcel?.full_address ?? '제주 필지'}
        strategyTitle={
          activePacking
            ? `${effectiveStrategy === 'strategy_a' ? '전략 A' : '전략 B'} · ${activePacking.module_count}장 (${activePacking.dc_capacity_kw}kW)`
            : ''
        }
        agentRunning={agentRunning}
        agentEvents={agentEvents}
        agentSummary={agentSummary}
        validationPassed={validationPassed}
      />

      {/* Fullscreen Overlay for Expert Reports (Risk / Validation) */}
      <AnimatePresence>
        {activeReport && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 bg-[#F8FAFC] overflow-y-auto"
          >
            <div className="max-w-5xl mx-auto px-5 sm:px-6 py-8">
              {activeReport === 'risk' ? (
                <RiskReportView onBack={() => setActiveReport(null)} />
              ) : (
                <ValidationReportView onBack={() => setActiveReport(null)} />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
