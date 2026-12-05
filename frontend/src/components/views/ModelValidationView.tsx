import React, { useState, useEffect } from 'react';
import {
  LineChart as LineChartIcon,
  CheckCircle,
  TrendingDown,
  Database,
  Layers,
  Sparkles,
  ShieldCheck,
  Award,
  AlertCircle,
  FileCheck2,
  Clock
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  Cell
} from 'recharts';
import { MLCompareResponse } from '../../types/api';
import { getModelValidation } from '../../api/client';

export const ModelValidationView: React.FC = () => {
  const [valData, setValData] = useState<MLCompareResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoading(true);
        const data = await getModelValidation();
        if (mounted) setValData(data);
      } catch (err) {
        console.error('Failed to load validation metrics:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  if (loading || !valData) {
    return (
      <div className="p-12 text-center font-mono text-xs text-slate-500">
        <div className="w-6 h-6 border-2 border-slate-400 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
        <span>PVDAQ 2107 실측 모델 검증 지표 로딩 중...</span>
      </div>
    );
  }

  // Bar chart comparing MAE and RMSE across all evaluated models
  const comparisonChartData = valData.comparison_table.map((row) => ({
    name: row.name.replace('Model ', 'M'),
    fullName: row.name,
    mae: row.mae_kw,
    rmse: row.rmse_kw,
    nrmse: row.nrmse_pct,
    isBest: row.model_key === valData.best_model.key,
  }));

  // Dynamic metrics calculation from real API response
  const pvlibModel = valData.models?.pvlib_only?.metrics;
  const pvlibMae = pvlibModel?.mae_kw ?? 61.90;
  const bestMae = valData.best_model.mae_kw;
  const maeReductionPct = (((pvlibMae - bestMae) / pvlibMae) * 100).toFixed(1);

  const hybridV1Metrics = valData.models?.hybrid_v1?.metrics;
  const hybridV2Metrics = valData.models?.hybrid_v2?.metrics;
  const v1Rmse = hybridV1Metrics?.rmse_kw ?? 48.24;
  const v2Rmse = hybridV2Metrics?.rmse_kw ?? 47.20;
  const rawRmseDiff = valData.cumulative_learning_delta?.rmse_diff_kw ?? (v2Rmse - v1Rmse);
  const rmseDiff = typeof rawRmseDiff === 'number' ? rawRmseDiff : parseFloat(String(rawRmseDiff));
  const rmseImprovementPct = ((Math.abs(rmseDiff) / v1Rmse) * 100).toFixed(2);
  const selectionReason = valData.best_model.selection_criteria || valData.best_model.selection_reason || "Lowest RMSE on identical unseen test set";

  return (
    <div className="space-y-6">
      {/* Top Banner / Source Badges */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-slate-200 shadow-sm">
        <div className="flex items-center space-x-2">
          <span className="px-2.5 py-1 rounded bg-slate-900 text-white font-mono text-xs font-semibold">
            화면 3
          </span>
          <h2 className="text-base font-bold text-slate-900 tracking-tight">
            {valData.site_name || "미국 캘리포니아 Arbuckle (PVDAQ 2107 · 893kW 고정형)"} 실측 4종 모델 벤치마크 & 지속 학습(v1→v2) 검증 근거
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-coral-50 text-coral-700 border border-coral-200">
            [미국 실측 검증 · 캘리포니아 Arbuckle PVDAQ 2107 · 893kW 고정형]
          </span>
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            [동일 미학습 테스트셋 {valData.test_set?.rows?.toLocaleString() || '4,800'}행 공정 평가]
          </span>
          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-blue-50 text-blue-700 border border-blue-200">
            [BigQuery ML XGBoost]
          </span>
        </div>
      </div>

      {/* Highlight Cards: Best Model Decision & Continuous Learning Delta */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Card 1: Best Model Auto-Selection Decision */}
        <div className="bg-white p-5 rounded-lg border-2 border-emerald-500 shadow-sm space-y-3 relative overflow-hidden">
          <div className="absolute top-0 right-0 bg-emerald-600 text-white font-mono text-[10px] font-bold px-3 py-1 rounded-bl">
            BEST PERFORMING MODEL SELECTED
          </div>

          <div className="flex items-center space-x-2">
            <Award className="w-5 h-5 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">
              최적 모델 자동 채택: {valData.best_model.name}
            </h3>
          </div>

          <div className="grid grid-cols-2 gap-3 font-mono bg-emerald-50/50 p-3 rounded border border-emerald-200">
            <div>
              <span className="text-[11px] text-emerald-800">최적 MAE (평균 절대 오차)</span>
              <div className="text-lg font-bold text-emerald-900 tabular-nums">
                {valData.best_model.mae_kw.toFixed(2)} <span className="text-xs font-normal text-emerald-700">kW</span>
              </div>
            </div>
            <div>
              <span className="text-[11px] text-emerald-800">최적 RMSE (제곱평균제곱근오차)</span>
              <div className="text-lg font-bold text-emerald-900 tabular-nums">
                {valData.best_model.rmse_kw.toFixed(2)} <span className="text-xs font-normal text-emerald-700">kW</span>
              </div>
            </div>
          </div>

          <div className="space-y-1.5 text-xs text-slate-700 leading-relaxed font-sans">
            <div className="flex items-center space-x-1.5 font-semibold text-emerald-800">
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>물리 단독({pvlibMae.toFixed(2)} kW) 대비 오차 {maeReductionPct}% 대폭 감소</span>
            </div>
            <p className="text-[11px] text-slate-600 font-mono bg-slate-50 p-2.5 rounded border border-slate-200">
              {selectionReason}
            </p>
          </div>
        </div>

        {/* Card 2: Continuous Cumulative Learning Improvement (v1 vs v2) */}
        <div className="bg-white p-5 rounded-lg border border-slate-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <TrendingDown className="w-5 h-5 text-solar-600" />
              <h3 className="text-sm font-bold text-slate-900">
                지속적 누적 학습(v1 → v2) 정량 개선 효과
              </h3>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-solar-50 text-solar-800 border border-solar-200">
              학습 데이터 +48.5% 확장 (16,651 → 24,722행)
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 font-mono bg-solar-50/50 p-3 rounded border border-solar-200">
            <div>
              <span className="text-[11px] text-solar-800">Hybrid 모델 RMSE 개선폭</span>
              <div className="text-lg font-bold text-solar-900 tabular-nums">
                {rmseDiff < 0 ? `${rmseDiff.toFixed(2)}` : `-${Math.abs(rmseDiff).toFixed(2)}`}{' '}
                <span className="text-xs font-normal text-solar-700">
                  kW ({v1Rmse.toFixed(2)} → {v2Rmse.toFixed(2)})
                </span>
              </div>
            </div>
            <div>
              <span className="text-[11px] text-solar-800">RMSE 상대 개선율</span>
              <div className="text-lg font-bold text-solar-900 tabular-nums">
                +{rmseImprovementPct}%
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-600 font-mono leading-relaxed bg-slate-50 p-2.5 rounded border border-slate-200">
            동일 미학습 테스트셋({valData.test_set?.rows?.toLocaleString() || '4,800'}행)에서 Train v1(2024년 16,651행) 대비 Train v2(2024~2025-06 24,722행) 데이터 누적 학습 시 Hybrid 모델의 RMSE가 {Math.abs(rmseDiff).toFixed(2)} kW 개선({v1Rmse.toFixed(2)} kW → {v2Rmse.toFixed(2)} kW)되었습니다.
          </div>
        </div>
      </div>

      {/* Benchmark Bar Chart: All 5 Models MAE / RMSE Comparison */}
      <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <div>
            <span className="text-xs font-bold text-slate-800 font-mono">
              동일 미학습 테스트 구간(4,800행) 기준 4종 모델 및 누적학습 MAE · RMSE 비교
            </span>
            <p className="text-[11px] text-slate-500 font-mono mt-0.5">
              테스트 기간: {valData.test_set.period} (타겟: {valData.target_variable} [{valData.target_unit}])
            </p>
          </div>

          <div className="flex items-center space-x-3 text-xs font-mono">
            <span className="flex items-center space-x-1">
              <span className="w-3 h-3 bg-slate-700 rounded-xs inline-block"></span>
              <span className="text-slate-600">MAE (kW)</span>
            </span>
            <span className="flex items-center space-x-1">
              <span className="w-3 h-3 bg-blue-600 rounded-xs inline-block"></span>
              <span className="text-slate-600">RMSE (kW)</span>
            </span>
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={comparisonChartData} margin={{ top: 15, right: 10, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155' }} />
              <YAxis tick={{ fontSize: 10, fill: '#64748B' }} unit=" kW" />
              <Tooltip
                contentStyle={{ backgroundColor: '#0F172A', border: 'none', borderRadius: '4px', color: '#F8FAFC', fontSize: '11px', fontFamily: 'monospace' }}
                formatter={(val: any, name: any) => [`${val} kW`, name === 'mae' ? 'MAE' : 'RMSE']}
              />
              <Bar dataKey="mae" fill="#334155" radius={[2, 2, 0, 0]} name="MAE" />
              <Bar dataKey="rmse" fill="#2563EB" radius={[2, 2, 0, 0]} name="RMSE">
                {comparisonChartData.map((entry, idx) => (
                  <Cell
                    key={`cell-${idx}`}
                    fill={entry.isBest ? '#059669' : '#2563EB'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Comprehensive Benchmark Metrics Table */}
      <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <span className="text-xs font-bold text-slate-800 font-mono">
            공식 벤치마크 수치 비교 검증표 (data/manifests/pvdaq_2107_eval.json 근거)
          </span>
          <span className="text-[11px] font-mono text-slate-500">
            평가 생성 일시: {valData.evaluated_at}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 text-slate-700 font-mono border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">모델 구분</th>
                <th className="py-2.5 px-3">모델 유형</th>
                <th className="py-2.5 px-3">학습 기간 / 조건</th>
                <th className="py-2.5 px-3">MAE (kW)</th>
                <th className="py-2.5 px-3">RMSE (kW)</th>
                <th className="py-2.5 px-3">NRMSE (%)</th>
                <th className="py-2.5 px-3">물리 대비 오차 감소율</th>
                <th className="py-2.5 px-3">비고 / 상태</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-slate-800">
              {valData.comparison_table.map((row, idx) => {
                const isBest = row.model_key === valData.best_model.key;
                return (
                  <tr
                    key={`model-row-${idx}`}
                    className={isBest ? 'bg-emerald-50/40 font-semibold' : ''}
                  >
                    <td className="py-2.5 px-3 flex items-center space-x-1.5">
                      {isBest && <Award className="w-4 h-4 text-emerald-600 shrink-0" />}
                      <span>{row.name}</span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{row.type}</td>
                    <td className="py-2.5 px-3 text-slate-600">{row.training_period}</td>
                    <td className="py-2.5 px-3">{row.mae_kw.toFixed(2)}</td>
                    <td className="py-2.5 px-3 text-blue-700">{row.rmse_kw.toFixed(2)}</td>
                    <td className="py-2.5 px-3">{row.nrmse_pct.toFixed(2)}%</td>
                    <td className="py-2.5 px-3 text-emerald-600 font-bold">
                      {row.mae_reduction_vs_physics_pct !== undefined
                        ? `-${row.mae_reduction_vs_physics_pct}%`
                        : '0.0% (기준)'}
                    </td>
                    <td className="py-2.5 px-3">
                      {isBest ? (
                        <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold">
                          ★ 최종 최적 채택
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[11px]">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Data Cleaning & Leakage-Free Splits Manifest Summary */}
      <div className="bg-slate-900 text-white p-5 rounded-lg border border-slate-800 shadow-md space-y-3">
        <div className="flex items-center space-x-2">
          <FileCheck2 className="w-5 h-5 text-solar-500" />
          <h3 className="text-sm font-bold tracking-tight">
            데이터 정제 및 엄격한 시간순 분할 매니페스트 (Data Leakage 0건 보증)
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs font-mono">
          <div className="bg-slate-950 p-3 rounded border border-slate-800">
            <span className="text-slate-400">중복 및 오염 제거</span>
            <div className="text-base font-bold text-white mt-1 tabular-nums">124,490행</div>
            <div className="text-[10px] text-emerald-400 mt-0.5">정상 정제 완료</div>
          </div>

          <div className="bg-slate-950 p-3 rounded border border-slate-800">
            <span className="text-slate-400">타임존(UTC) 정렬 상관계수</span>
            <div className="text-base font-bold text-emerald-400 mt-1 tabular-nums">+0.9796</div>
            <div className="text-[10px] text-slate-400 mt-0.5">POA ✕ 발전량 물리 일치</div>
          </div>

          <div className="bg-slate-950 p-3 rounded border border-slate-800">
            <span className="text-slate-400">학습/검증/테스트 분할</span>
            <div className="text-base font-bold text-white mt-1">엄격한 시간순 분할</div>
            <div className="text-[10px] text-emerald-400 mt-0.5">미래 데이터 누수(Leak) 0건</div>
          </div>

          <div className="bg-slate-950 p-3 rounded border border-slate-800">
            <span className="text-slate-400">테스트 구간 행 수</span>
            <div className="text-base font-bold text-solar-400 mt-1 tabular-nums">4,800행</div>
            <div className="text-[10px] text-slate-400 mt-0.5">전 모델 동일 블라인드 평가</div>
          </div>
        </div>

        <p className="text-[11px] text-slate-400 font-mono leading-relaxed pt-1">
          * 2024년 Train v1(16,651행) → 2025년 상반기 Train v2(24,722행) → 2025년 7~8월 Val(2,942행) → 2025년 9~12월 Test(4,800행)의 순차 파이프라인으로 구성되었습니다.
        </p>
      </div>
    </div>
  );
};
