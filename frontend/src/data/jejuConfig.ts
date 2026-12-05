export const SQM_PER_PYEONG = 3.305785;

export function sqmToPyeong(sqm: number): number {
  return Math.round(sqm / SQM_PER_PYEONG);
}

/** Format KRW cleanly for investors: e.g. 113,750,000 -> "1억 1,375만원", 24,500,000 -> "2,450만원" */
export function formatKrwKorean(krw: number): string {
  const sign = krw < 0 ? '-' : '';
  const absVal = Math.abs(Math.round(krw));
  const man = Math.round(absVal / 10_000);

  if (man >= 10_000) {
    const eok = Math.floor(man / 10_000);
    const remMan = man % 10_000;
    if (remMan === 0) {
      return `${sign}${eok}억원`;
    }
    return `${sign}${eok}억 ${remMan.toLocaleString()}만원`;
  }

  return `${sign}${man.toLocaleString()}만원`;
}

/** Compact currency format: e.g. 113,750,000 -> "1.14억원" */
export function formatKrwShort(krw: number): string {
  const sign = krw < 0 ? '-' : '';
  const absVal = Math.abs(krw);
  if (absVal >= 100_000_000) {
    return `${sign}${(absVal / 100_000_000).toFixed(2)}억원`;
  }
  const man = Math.round(absVal / 10_000);
  return `${sign}${man.toLocaleString()}만원`;
}
