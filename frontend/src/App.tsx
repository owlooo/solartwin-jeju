import React, { useState, Suspense, lazy } from 'react';
import { Header, ActivePage } from './components/Header';
import { OnboardingWizard, WizardStep } from './components/OnboardingWizard';
import { JejuSiteConfig } from './data/jejuConfig';
import { PhysicalSimulationResponse } from './types/api';

const RiskReportView = lazy(() =>
  import('./components/views/RiskReportView').then((m) => ({ default: m.RiskReportView }))
);
const ValidationReportView = lazy(() =>
  import('./components/views/ValidationReportView').then((m) => ({
    default: m.ValidationReportView,
  }))
);

export const App: React.FC = () => {
  const [activePage, setActivePage] = useState<ActivePage>('wizard');
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [selectedSiteId, setSelectedSiteId] = useState<JejuSiteConfig['id']>('jeju_gyorae');
  const [selectedStrategyId, setSelectedStrategyId] = useState<'strategy_a' | 'strategy_b'>(
    'strategy_a'
  );

  // Persisted simulation state so navigating to/from expert reports keeps Step 3 intact
  const [tiltDeg, setTiltDeg] = useState<number>(25);
  const [azimuthDeg, setAzimuthDeg] = useState<number>(180);
  const [simA, setSimA] = useState<PhysicalSimulationResponse | null>(null);
  const [simB, setSimB] = useState<PhysicalSimulationResponse | null>(null);

  const handleResetWizard = () => {
    setActivePage('wizard');
    setWizardStep(1);
    setSelectedSiteId('jeju_gyorae');
    setSelectedStrategyId('strategy_a');
    setTiltDeg(25);
    setAzimuthDeg(180);
    setSimA(null);
    setSimB(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNavigate = (page: ActivePage) => {
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#111827] font-sans">
      <Header
        activePage={activePage}
        onNavigate={handleNavigate}
        onResetWizard={handleResetWizard}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-5 sm:px-6 py-8 sm:py-12">
        {activePage === 'wizard' && (
          <OnboardingWizard
            step={wizardStep}
            onStepChange={setWizardStep}
            selectedSiteId={selectedSiteId}
            onSelectSiteId={setSelectedSiteId}
            selectedStrategyId={selectedStrategyId}
            onSelectStrategyId={setSelectedStrategyId}
            tiltDeg={tiltDeg}
            onTiltDegChange={setTiltDeg}
            azimuthDeg={azimuthDeg}
            onAzimuthDegChange={setAzimuthDeg}
            simA={simA}
            simB={simB}
            onSimResults={(a, b) => {
              setSimA(a);
              setSimB(b);
            }}
            onNavigateReport={handleNavigate}
          />
        )}

        {activePage !== 'wizard' && (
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
        )}
      </main>

      <footer className="border-t border-slate-200/80 bg-white py-6 text-xs text-slate-400">
        <div className="max-w-5xl mx-auto px-5 sm:px-6 flex flex-wrap items-center justify-between gap-3">
          <span>SolarTwin JEJU · 제주 태양광 투자 의사결정 시뮬레이터</span>
          <span>제주 TMY 물리 시뮬레이션 · PVDAQ 2107 실측 검증 · 결정론적 재무 엔진</span>
        </div>
      </footer>
    </div>
  );
};

export default App;
