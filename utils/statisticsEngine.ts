import * as ss from 'simple-statistics';
import jStat from 'jstat';

export interface DescriptiveStatsResult {
  n: number;
  missingCount: number;
  mean: number | null;
  median: number | null;
  stdDev: number | null;
  variance: number | null;
  min: number | null;
  max: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
}

export interface PairedTTestResult {
  nPairs: number;
  meanBefore: number;
  meanAfter: number;
  meanDifference: number;
  stdDevDifference: number;
  tStatistic: number;
  df: number;
  pValue: number;
  significantAt05: boolean;
  cohensDz: number | null;
  interpretation: string;
}

export interface IndependentTTestResult {
  groupALabel: string;
  groupBLabel: string;
  nA: number;
  nB: number;
  meanA: number;
  meanB: number;
  stdDevA: number;
  stdDevB: number;
  meanDifference: number;
  tStatistic: number;
  df: number;
  pValue: number;
  significantAt05: boolean;
  interpretation: string;
}

export interface AnovaGroupSummary {
  label: string;
  n: number;
  mean: number;
  stdDev: number;
}

export interface OneWayAnovaResult {
  groups: AnovaGroupSummary[];
  fStatistic: number;
  dfBetween: number;
  dfWithin: number;
  pValue: number;
  significantAt05: boolean;
  interpretation: string;
}

export function computeDescriptiveStats(
  rawValues: Array<number | null | undefined>,
  totalExpectedCount?: number
): DescriptiveStatsResult {
  const valid = rawValues.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const missingCount =
    totalExpectedCount !== undefined
      ? Math.max(0, totalExpectedCount - valid.length)
      : rawValues.length - valid.length;

  if (valid.length === 0) {
    return {
      n: 0,
      missingCount,
      mean: null,
      median: null,
      stdDev: null,
      variance: null,
      min: null,
      max: null,
      q1: null,
      q3: null,
      iqr: null
    };
  }

  const mean = ss.mean(valid);
  const median = ss.median(valid);
  const min = ss.min(valid);
  const max = ss.max(valid);
  const stdDev = valid.length >= 2 ? ss.sampleStandardDeviation(valid) : 0;
  const variance = valid.length >= 2 ? ss.sampleVariance(valid) : 0;
  const q1 = ss.quantile(valid, 0.25);
  const q3 = ss.quantile(valid, 0.75);
  const iqr = q3 - q1;

  return {
    n: valid.length,
    missingCount,
    mean,
    median,
    stdDev,
    variance,
    min,
    max,
    q1,
    q3,
    iqr
  };
}

export function computePairedTTest(
  pairs: Array<{ before: number; after: number }>,
  beforeLabel = 'Series A',
  afterLabel = 'Series B'
): PairedTTestResult | null {
  const valid = pairs.filter(
    (p) => Number.isFinite(p.before) && Number.isFinite(p.after)
  );
  if (valid.length < 2) return null;

  const befores = valid.map((p) => p.before);
  const afters = valid.map((p) => p.after);
  const diffs = valid.map((p) => p.after - p.before);

  const nPairs = valid.length;
  const meanBefore = ss.mean(befores);
  const meanAfter = ss.mean(afters);
  const meanDifference = ss.mean(diffs);
  const stdDevDifference = ss.sampleStandardDeviation(diffs);
  const df = nPairs - 1;

  if (stdDevDifference === 0) {
    const zeroP = meanDifference === 0 ? 1 : 0;
    const tStatistic = meanDifference === 0 ? 0 : meanDifference > 0 ? Infinity : -Infinity;
    return {
      nPairs,
      meanBefore,
      meanAfter,
      meanDifference,
      stdDevDifference: 0,
      tStatistic,
      df,
      pValue: zeroP,
      significantAt05: zeroP < 0.05,
      cohensDz: null,
      interpretation:
        meanDifference === 0
          ? `No difference observed between ${beforeLabel} and ${afterLabel} across ${nPairs} paired observations.`
          : `All ${nPairs} paired observations shifted uniformly by ${meanDifference.toFixed(2)} units from ${beforeLabel} to ${afterLabel}.`
    };
  }

  const se = stdDevDifference / Math.sqrt(nPairs);
  const tStatistic = meanDifference / se;
  const pValue = Math.min(1, Math.max(0, 2 * jStat.studentt.cdf(-Math.abs(tStatistic), df)));
  const significantAt05 = pValue < 0.05;
  const cohensDz = meanDifference / stdDevDifference;
  const directionWord = meanDifference > 0 ? 'increased' : meanDifference < 0 ? 'decreased' : 'did not change';

  const interpretation = significantAt05
    ? `Statistically significant difference (p = ${pValue < 0.001 ? '< 0.001' : pValue.toFixed(4)}): average value ${directionWord} by ${Math.abs(meanDifference).toFixed(2)} from ${beforeLabel} (${meanBefore.toFixed(2)}) to ${afterLabel} (${meanAfter.toFixed(2)}) across n=${nPairs} paired records.`
    : `No statistically significant difference at alpha = 0.05 (p = ${pValue.toFixed(4)}): mean ${beforeLabel} (${meanBefore.toFixed(2)}) vs. ${afterLabel} (${meanAfter.toFixed(2)}) across n=${nPairs} paired records.`;

  return {
    nPairs,
    meanBefore,
    meanAfter,
    meanDifference,
    stdDevDifference,
    tStatistic,
    df,
    pValue,
    significantAt05,
    cohensDz,
    interpretation
  };
}

export interface PearsonCorrelationResult {
  nPairs: number;
  r: number;
  rSquared: number;
  slope: number;
  intercept: number;
  tStatistic: number;
  df: number;
  pValue: number;
  significantAt05: boolean;
  strengthLabel: 'very strong' | 'strong' | 'moderate' | 'weak' | 'negligible';
  interpretation: string;
}

export function computePearsonCorrelation(
  pairs: Array<{ x: number; y: number }>,
  labelX = 'Column A',
  labelY = 'Column B'
): PearsonCorrelationResult | null {
  const valid = pairs.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length < 3) return null;

  const xs = valid.map((p) => p.x);
  const ys = valid.map((p) => p.y);
  const sdX = ss.sampleStandardDeviation(xs);
  const sdY = ss.sampleStandardDeviation(ys);
  if (sdX === 0 || sdY === 0) return null;

  const r = Math.max(-1, Math.min(1, ss.sampleCorrelation(xs, ys)));
  const rSquared = r * r;
  const meanX = ss.mean(xs);
  const meanY = ss.mean(ys);
  const slope = sdX > 0 ? r * (sdY / sdX) : 0;
  const intercept = meanY - slope * meanX;
  const nPairs = valid.length;
  const df = nPairs - 2;

  let tStatistic = 0;
  let pValue = 1;
  if (Math.abs(r) >= 0.9999999999) {
    tStatistic = r > 0 ? Infinity : -Infinity;
    pValue = 0;
  } else {
    tStatistic = (r * Math.sqrt(df)) / Math.sqrt(1 - rSquared);
    pValue = Math.min(1, Math.max(0, 2 * jStat.studentt.cdf(-Math.abs(tStatistic), df)));
  }

  const absR = Math.abs(r);
  const strengthLabel: PearsonCorrelationResult['strengthLabel'] =
    absR >= 0.8
      ? 'very strong'
      : absR >= 0.6
      ? 'strong'
      : absR >= 0.4
      ? 'moderate'
      : absR >= 0.2
      ? 'weak'
      : 'negligible';

  const direction = r >= 0 ? 'positive' : 'negative';
  const significantAt05 = pValue < 0.05;
  const interpretation = significantAt05
    ? `Statistically significant ${strengthLabel} ${direction} linear relationship between ${labelX} and ${labelY} (r = ${r.toFixed(3)}, R² = ${(rSquared * 100).toFixed(1)}%, p = ${pValue < 0.001 ? '< 0.001' : pValue.toFixed(4)}, n=${nPairs}).`
    : `No statistically significant linear correlation between ${labelX} and ${labelY} at alpha = 0.05 (r = ${r.toFixed(3)}, p = ${pValue.toFixed(4)}, n=${nPairs}).`;

  return {
    nPairs,
    r,
    rSquared,
    slope,
    intercept,
    tStatistic,
    df,
    pValue,
    significantAt05,
    strengthLabel,
    interpretation
  };
}

export function computeIndependentTTest(
  rawA: number[],
  rawB: number[],
  groupALabel = 'Group A',
  groupBLabel = 'Group B'
): IndependentTTestResult | null {
  const groupA = rawA.filter((v) => Number.isFinite(v));
  const groupB = rawB.filter((v) => Number.isFinite(v));
  if (groupA.length < 2 || groupB.length < 2) return null;

  const nA = groupA.length;
  const nB = groupB.length;
  const meanA = ss.mean(groupA);
  const meanB = ss.mean(groupB);
  const varA = ss.sampleVariance(groupA);
  const varB = ss.sampleVariance(groupB);
  const stdDevA = Math.sqrt(varA);
  const stdDevB = Math.sqrt(varB);
  const meanDifference = meanB - meanA;

  // Welch's t-test (does not assume equal variance across NGO sub-groups)
  const seA = varA / nA;
  const seB = varB / nB;
  const seCombined = Math.sqrt(seA + seB);

  if (seCombined === 0) {
    return {
      groupALabel,
      groupBLabel,
      nA,
      nB,
      meanA,
      meanB,
      stdDevA,
      stdDevB,
      meanDifference,
      tStatistic: 0,
      df: nA + nB - 2,
      pValue: 1,
      significantAt05: false,
      interpretation: `No variance in either ${groupALabel} or ${groupBLabel}.`
    };
  }

  const tStatistic = (meanA - meanB) / seCombined;
  const dfNumerator = Math.pow(seA + seB, 2);
  const dfDenominator = Math.pow(seA, 2) / (nA - 1) + Math.pow(seB, 2) / (nB - 1);
  const df = dfDenominator > 0 ? dfNumerator / dfDenominator : nA + nB - 2;
  const pValue = Math.min(1, Math.max(0, 2 * jStat.studentt.cdf(-Math.abs(tStatistic), df)));
  const significantAt05 = pValue < 0.05;

  const interpretation = significantAt05
    ? `Statistically significant difference between ${groupALabel} (mean ${meanA.toFixed(2)}, n=${nA}) and ${groupBLabel} (mean ${meanB.toFixed(2)}, n=${nB}), p = ${pValue < 0.001 ? '< 0.001' : pValue.toFixed(4)}.`
    : `No statistically significant difference between ${groupALabel} (mean ${meanA.toFixed(2)}, n=${nA}) and ${groupBLabel} (mean ${meanB.toFixed(2)}, n=${nB}) at alpha = 0.05 (p = ${pValue.toFixed(4)}).`;

  return {
    groupALabel,
    groupBLabel,
    nA,
    nB,
    meanA,
    meanB,
    stdDevA,
    stdDevB,
    meanDifference,
    tStatistic,
    df,
    pValue,
    significantAt05,
    interpretation
  };
}

export function computeOneWayAnova(
  rawGroups: Array<{ label: string; values: number[] }>
): OneWayAnovaResult | null {
  const validGroups = rawGroups
    .map((g) => ({
      label: g.label,
      values: g.values.filter((v) => Number.isFinite(v))
    }))
    .filter((g) => g.values.length >= 2);

  if (validGroups.length < 2) return null;

  const totalN = validGroups.reduce((acc, g) => acc + g.values.length, 0);
  const k = validGroups.length;
  const dfBetween = k - 1;
  const dfWithin = totalN - k;
  if (dfBetween <= 0 || dfWithin <= 0) return null;

  const allValues = validGroups.flatMap((g) => g.values);
  const grandMean = ss.mean(allValues);

  let ssBetween = 0;
  let ssWithin = 0;
  const groupSummaries: AnovaGroupSummary[] = validGroups.map((g) => {
    const gMean = ss.mean(g.values);
    const gSd = g.values.length >= 2 ? ss.sampleStandardDeviation(g.values) : 0;
    ssBetween += g.values.length * Math.pow(gMean - grandMean, 2);
    for (const v of g.values) {
      ssWithin += Math.pow(v - gMean, 2);
    }
    return {
      label: g.label,
      n: g.values.length,
      mean: gMean,
      stdDev: gSd
    };
  });

  const msBetween = ssBetween / dfBetween;
  const msWithin = ssWithin / dfWithin;
  const fStatistic = msWithin > 0 ? msBetween / msWithin : msBetween === 0 ? 0 : Infinity;

  let pValue = 1;
  if (Number.isFinite(fStatistic)) {
    const jstatP = jStat.anovaftest(...validGroups.map((g) => g.values));
    pValue = Number.isFinite(jstatP) ? Math.min(1, Math.max(0, jstatP)) : 1;
  } else {
    pValue = 0;
  }

  const significantAt05 = pValue < 0.05;
  const sortedByMean = [...groupSummaries].sort((a, b) => b.mean - a.mean);
  const highest = sortedByMean[0];
  const lowest = sortedByMean[sortedByMean.length - 1];

  const interpretation = significantAt05
    ? `Statistically significant variation detected across the ${k} groups (F(${dfBetween}, ${dfWithin}) = ${Number.isFinite(fStatistic) ? fStatistic.toFixed(3) : '∞'}, p = ${pValue < 0.001 ? '< 0.001' : pValue.toFixed(4)}). Highest mean: ${highest.label} (${highest.mean.toFixed(2)}); lowest: ${lowest.label} (${lowest.mean.toFixed(2)}).`
    : `No statistically significant difference found across the ${k} groups (F(${dfBetween}, ${dfWithin}) = ${fStatistic.toFixed(3)}, p = ${pValue.toFixed(4)}).`;

  return {
    groups: groupSummaries,
    fStatistic,
    dfBetween,
    dfWithin,
    pValue,
    significantAt05,
    interpretation
  };
}
