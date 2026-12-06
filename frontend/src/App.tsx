import React, { Suspense, lazy } from 'react';
import { MotionConfig } from 'motion/react';

const ConversationalFlowView = lazy(() =>
  import('./lab/ConversationalFlowView').then((m) => ({
    default: m.ConversationalFlowView,
  }))
);

export const App: React.FC = () => {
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
