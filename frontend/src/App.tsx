import React, { useState, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Header, ActivePage } from './components/Header';
import { OnboardingWizard, WizardStep } from './components/OnboardingWizard';
import { FeaturedParcelItem, ParcelPackResponse } from './types/api';
import { fetchFeaturedParcels, packParcel } from './api/client';
import { EASE_FLUID } from './lib/motion';

const RiskReportView = lazy(() =>
  import('./components/views/RiskReportView').then((m) => ({ default: m.RiskReportView }))
);
const ValidationReportView = lazy(() =>
  import('./components/views/ValidationReportView').then((m) => ({
    default: m.ValidationReportView,
  }))
);
const MotionLabView = lazy(() =>
  import('./lab/MotionLabView').then((m) => ({ default: m.MotionLabView }))
);
const WorkspacePrototypeView = lazy(() =>
  import('./lab/WorkspacePrototypeView').then((m) => ({
    default: m.WorkspacePrototypeView,
  }))
);
const ConversationalFlowView = lazy(() =>
  import('./lab/ConversationalFlowView').then((m) => ({
    default: m.ConversationalFlowView,
  }))
);

const searchParams =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const labMode = searchParams?.get('lab');
const isLegacyMode = searchParams?.get('legacy') === '1';
const isMotionLab = labMode === 'motion';
const isWorkspaceLab = labMode === 'workspace';

const DEFAULT_FEATURED_PNU = '5011025929104430000';

const LegacyOnboardingApp: React.FC = () => {
  const [activePage, setActivePage] = useState<ActivePage>('wizard');
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);

  const [featuredParcels, setFeaturedParcels] = useState<FeaturedParcelItem[]>([]);
  const [selectedPnu, setSelectedPnu] = useState<string>(DEFAULT_FEATURED_PNU);
  const [packResult, setPackResult] = useState<ParcelPackResponse | null>(null);
  const [packLoading, setPackLoading] = useState<boolean>(false);
  const [packError, setPackError] = useState<string | null>(null);

  const [selectedStrategyId, setSelectedStrategyId] = useState<'strategy_a' | 'strategy_b'>(
    'strategy_a'
  );
  const [tiltDeg, setTiltDeg] = useState<number>(25);
  const [azimuthDeg, setAzimuthDeg] = useState<number>(180);
  const [boundarySetbackM, setBoundarySetbackM] = useState<number>(1.5);

  const packAbortRef = useRef<AbortController | null>(null);

  const runPackForPnu = useCallback(
    async (
      pnu: string,
      opts: { tilt_deg?: number; azimuth_deg?: number; boundary_setback_m?: number } = {}
    ) => {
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
          {
            tilt_deg: opts.tilt_deg ?? 25,
            azimuth_deg: opts.azimuth_deg ?? 180,
            boundary_setback_m: opts.boundary_setback_m ?? 1.5,
          },
          controller.signal
        );
        setPackResult(res);
        if (res.is_under_90kw_parcel) {
          setSelectedStrategyId('strategy_a');
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setPackError(err?.message || '필지 정보를 불러오는 중 오류가 발생했습니다.');
        }
      } finally {
        if (packAbortRef.current === controller) {
          setPackLoading(false);
        }
      }
    },
    []
  );

  // Initial load: fetch 3 verified featured parcels & pack the first one immediately
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const data = await fetchFeaturedParcels();
        if (!mounted) return;
        setFeaturedParcels(data.items);
        const initialPnu = data.items[0]?.pnu || DEFAULT_FEATURED_PNU;
        runPackForPnu(initialPnu, { tilt_deg: 25, azimuth_deg: 180, boundary_setback_m: 1.5 });
      } catch (err) {
        console.error('Failed to load featured parcels:', err);
        if (mounted) {
          runPackForPnu(DEFAULT_FEATURED_PNU, {
            tilt_deg: 25,
            azimuth_deg: 180,
            boundary_setback_m: 1.5,
          });
        }
      }
    })();

    return () => {
      mounted = false;
      if (packAbortRef.current) {
        packAbortRef.current.abort();
      }
    };
  }, [runPackForPnu]);

  const handleSelectParcel = (pnu: string) => {
    setTiltDeg(25);
    setAzimuthDeg(180);
    setBoundarySetbackM(1.5);
    setSelectedStrategyId('strategy_a');
    runPackForPnu(pnu, { tilt_deg: 25, azimuth_deg: 180, boundary_setback_m: 1.5 });
  };

  const handleRecalculatePacking = (
    nextTilt: number,
    nextAzimuth: number,
    nextSetback: number
  ) => {
    setTiltDeg(nextTilt);
    setAzimuthDeg(nextAzimuth);
    setBoundarySetbackM(nextSetback);
    if (selectedPnu) {
      runPackForPnu(selectedPnu, {
        tilt_deg: nextTilt,
        azimuth_deg: nextAzimuth,
        boundary_setback_m: nextSetback,
      });
    }
  };

  const handleResetWizard = () => {
    setActivePage('wizard');
    setWizardStep(1);
    setSelectedStrategyId('strategy_a');
    setTiltDeg(25);
    setAzimuthDeg(180);
    setBoundarySetbackM(1.5);
    const firstPnu = featuredParcels[0]?.pnu || DEFAULT_FEATURED_PNU;
    runPackForPnu(firstPnu, { tilt_deg: 25, azimuth_deg: 180, boundary_setback_m: 1.5 });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNavigate = (page: ActivePage) => {
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#111827] font-sans">
        <Header
          activePage={activePage}
          onNavigate={handleNavigate}
          onResetWizard={handleResetWizard}
        />

        <main className="flex-1 max-w-5xl w-full mx-auto px-5 sm:px-6 py-8 sm:py-12">
          <AnimatePresence mode="wait">
            {activePage === 'wizard' && (
              <motion.div
                key="page-wizard"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: EASE_FLUID }}
              >
                <OnboardingWizard
                  step={wizardStep}
                  onStepChange={setWizardStep}
                  featuredParcels={featuredParcels}
                  selectedPnu={selectedPnu}
                  packResult={packResult}
                  packLoading={packLoading}
                  packError={packError}
                  onSelectParcel={handleSelectParcel}
                  selectedStrategyId={selectedStrategyId}
                  onSelectStrategyId={setSelectedStrategyId}
                  tiltDeg={tiltDeg}
                  onTiltDegChange={setTiltDeg}
                  azimuthDeg={azimuthDeg}
                  onAzimuthDegChange={setAzimuthDeg}
                  boundarySetbackM={boundarySetbackM}
                  onBoundarySetbackMChange={setBoundarySetbackM}
                  onRecalculatePacking={handleRecalculatePacking}
                  onNavigateReport={handleNavigate}
                />
              </motion.div>
            )}

            {activePage !== 'wizard' && (
              <motion.div
                key={`page-${activePage}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: EASE_FLUID }}
              >
                <Suspense
                  fallback={
                    <div className="py-20 text-center space-y-3">
                      <div className="h-7 w-7 border-2 border-[#D97706] border-t-transparent rounded-full animate-spin mx-auto" />
                      <p className="text-sm text-slate-500">상세 보고서를 불러오는 중입니다...</p>
                    </div>
                  }
                >
                  {activePage === 'risk_report' && (
                    <RiskReportView onBack={() => handleNavigate('wizard')} />
                  )}
                  {activePage === 'validation_report' && (
                    <ValidationReportView onBack={() => handleNavigate('wizard')} />
                  )}
                </Suspense>
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <footer className="border-t border-slate-200/80 bg-white py-6 text-xs text-slate-400">
          <div className="max-w-5xl mx-auto px-5 sm:px-6 flex flex-wrap items-center justify-between gap-3">
            <span>SolarTwin JEJU · 제주 연속지적도 기반 태양광 투자 의사결정 시뮬레이터</span>
            <div className="flex items-center gap-3">
              <a href="/" className="text-slate-500 hover:text-[#111827] font-medium">
                대화형 새 화면으로
              </a>
              <span>BigQuery GIS 887,823필지 · Shapely 비정형 패킹 · PVDAQ 2107 실측 검증</span>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
};

export const App: React.FC = () => {
  if (isMotionLab) {
    return (
      <MotionConfig reducedMotion="user">
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-[#FFFFFF] text-sm text-slate-500">
              모션 비교 샌드박스를 불러오는 중입니다...
            </div>
          }
        >
          <MotionLabView />
        </Suspense>
      </MotionConfig>
    );
  }

  if (isWorkspaceLab) {
    return (
      <MotionConfig reducedMotion="user">
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-[#FFFFFF] text-sm text-slate-500">
              풀스크린 지도 워크스페이스를 불러오는 중입니다...
            </div>
          }
        >
          <WorkspacePrototypeView />
        </Suspense>
      </MotionConfig>
    );
  }

  if (isLegacyMode) {
    return <LegacyOnboardingApp />;
  }

  return (
    <MotionConfig reducedMotion="user">
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-[#FFFFFF] text-sm text-slate-500">
            제주 태양광 투자 도우미를 불러오는 중입니다...
          </div>
        }
      >
        <ConversationalFlowView />
      </Suspense>
    </MotionConfig>
  );
};

export default App;
