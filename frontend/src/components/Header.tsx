import React from 'react';
import { Sun, Cpu, Activity, LineChart, ShieldCheck, Database } from 'lucide-react';

interface HeaderProps {
  activeTab: 'design' | 'diagnosis' | 'validation';
  onTabChange: (tab: 'design' | 'diagnosis' | 'validation') => void;
}

export const Header: React.FC<HeaderProps> = ({ activeTab, onTabChange }) => {
  return (
    <header className="bg-slate-900 border-b border-slate-800 text-white sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Identity */}
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded bg-solar-600 flex items-center justify-center text-slate-950 font-bold shadow-sm">
              <Sun className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-lg font-bold tracking-tight text-white">SolarTwin <span className="text-solar-500 font-mono">JEJU</span></span>
                <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono border border-slate-700">v0.1.0</span>
              </div>
              <p className="text-xs text-slate-400">제주 태양광 디지털 트윈 & 멀티에이전트 자율 관제 플랫폼</p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex space-x-1 bg-slate-950 p-1 rounded-md border border-slate-800">
            <button
              onClick={() => onTabChange('design')}
              className={`flex items-center space-x-2 px-3.5 py-1.5 rounded text-xs font-medium transition-colors ${
                activeTab === 'design'
                  ? 'bg-slate-800 text-white shadow-sm border border-slate-700'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <Sun className={`w-3.5 h-3.5 ${activeTab === 'design' ? 'text-solar-500' : ''}`} />
              <span>1. 발전소 설계 · 3D 투자 분석</span>
            </button>

            <button
              onClick={() => onTabChange('diagnosis')}
              className={`flex items-center space-x-2 px-3.5 py-1.5 rounded text-xs font-medium transition-colors ${
                activeTab === 'diagnosis'
                  ? 'bg-slate-800 text-white shadow-sm border border-slate-700'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <Activity className={`w-3.5 h-3.5 ${activeTab === 'diagnosis' ? 'text-coral-500' : ''}`} />
              <span>2. 운영 진단 · 멀티에이전트 관제</span>
            </button>

            <button
              onClick={() => onTabChange('validation')}
              className={`flex items-center space-x-2 px-3.5 py-1.5 rounded text-xs font-medium transition-colors ${
                activeTab === 'validation'
                  ? 'bg-slate-800 text-white shadow-sm border border-slate-700'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <LineChart className={`w-3.5 h-3.5 ${activeTab === 'validation' ? 'text-emerald-500' : ''}`} />
              <span>3. 모델 검증 · 지속 학습 근거</span>
            </button>
          </nav>

          {/* System Status Chips */}
          <div className="hidden xl:flex items-center space-x-3 text-xs font-mono">
            <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded bg-slate-800/80 border border-slate-700 text-slate-300">
              <Cpu className="w-3.5 h-3.5 text-solar-500" />
              <span>gemini-3.8-flash (global)</span>
            </div>
            <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded bg-slate-800/80 border border-slate-700 text-slate-300">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>Google ADK 2.16.0</span>
            </div>
            <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded bg-slate-800/80 border border-slate-700 text-slate-300">
              <Database className="w-3.5 h-3.5 text-blue-400" />
              <span>BQML XGBoost (Model 3)</span>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
