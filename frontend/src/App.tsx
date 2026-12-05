import React, { useState } from 'react';
import { Header } from './components/Header';
import { DesignView } from './components/views/DesignView';
import { DiagnosisView } from './components/views/DiagnosisView';
import { ModelValidationView } from './components/views/ModelValidationView';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'design' | 'diagnosis' | 'validation'>('design');

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 font-sans selection:bg-solar-500 selection:text-white">
      {/* Engineering Header */}
      <Header activeTab={activeTab} onTabChange={setActiveTab} />

      {/* Main View Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {activeTab === 'design' && <DesignView />}
        {activeTab === 'diagnosis' && <DiagnosisView />}
        {activeTab === 'validation' && <ModelValidationView />}
      </main>

      {/* Industrial Footer */}
      <footer className="bg-slate-900 border-t border-slate-800 text-slate-400 text-xs py-4">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-3 font-mono">
          <div>
            <span>SolarTwin JEJU · Production AI Digital Twin Platform</span>
          </div>
          <div className="flex items-center space-x-4 text-[11px]">
            <span>FastAPI Backend (8001)</span>
            <span>•</span>
            <span>React Three Fiber 3D</span>
            <span>•</span>
            <span>Vertex AI gemini-3.8-flash</span>
            <span>•</span>
            <span>Google ADK 2.16.0</span>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default App;
