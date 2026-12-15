import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { DataPoint, Indicator, IndicatorStatus, Project, RiskItem } from '../../types';
import { calculateIndicatorMetrics } from '../../utils/mneUtils';
import { exportRowsToSpreadsheet } from '../../utils/datasetAnalytics';
import { mealApiClient } from '../../services/apiClient';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { ChartBarIcon, DownloadIcon } from '../../constants';

interface ExportVisualsViewProps {
  activeProject: Project | null;
  projectIndicators: Indicator[];
  allDataPoints: DataPoint[];
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function svgElementToPngBlob(svgEl: SVGSVGElement, title: string, subtitle: string): Promise<Blob> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const viewBox = svgEl.viewBox.baseVal;
  const width = (viewBox && viewBox.width) || svgEl.clientWidth || 720;
  const height = (viewBox && viewBox.height) || svgEl.clientHeight || 360;

  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));

  const svgString = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to render chart image.'));
      image.src = svgUrl;
    });

    const scale = 2;
    const headerH = 56;
    const footerH = 28;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = (height + headerH + footerH) * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height + headerH + footerH);

    // Header bar
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
    ctx.fillText(title, 20, 24);
    ctx.fillStyle = '#64748b';
    ctx.font = '11px system-ui, -apple-system, sans-serif';
    ctx.fillText(subtitle, 20, 42);

    ctx.drawImage(img, 0, headerH, width, height);

    // Footer watermark
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      `Mealos Analytica · Analytica Technologies · Exported ${new Date().toISOString().slice(0, 10)}`,
      20,
      headerH + height + 16
    );

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('PNG encode failed.'))), 'image/png');
    });
    return pngBlob;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

function getStandaloneSvgBlob(svgEl: SVGSVGElement): Blob {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const raw = new XMLSerializer().serializeToString(clone);
  return new Blob([raw], { type: 'image/svg+xml;charset=utf-8' });
}

export const ExportVisualsView: React.FC<ExportVisualsViewProps> = ({
  activeProject,
  projectIndicators,
  allDataPoints
}) => {
  const [risks, setRisks] = useState<RiskItem[]>([]);
  const [selectedTrendIndId, setSelectedTrendIndId] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const barSvgRef = useRef<SVGSVGElement | null>(null);
  const donutSvgRef = useRef<SVGSVGElement | null>(null);
  const trendSvgRef = useRef<SVGSVGElement | null>(null);
  const riskSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!activeProject?.id) {
      setRisks([]);
      return;
    }
    mealApiClient.getRiskItems(activeProject.id).then(res => {
      if (res.success && res.data) setRisks(res.data);
    });
  }, [activeProject?.id]);

  useEffect(() => {
    if (projectIndicators.length > 0 && !projectIndicators.some(i => i.id === selectedTrendIndId)) {
      setSelectedTrendIndId(projectIndicators[0].id);
    }
  }, [projectIndicators, selectedTrendIndId]);

  const indicatorMetrics = useMemo(() => {
    return projectIndicators.map(ind => {
      const pts = allDataPoints
        .filter(dp => dp.indicatorId === ind.id)
        .sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime());
      const latest = pts[0];
      const metrics = calculateIndicatorMetrics(ind, latest);
      const actualNum =
        latest && typeof latest.actualValue === 'number'
          ? latest.actualValue
          : parseFloat(String(latest?.actualValue ?? '')) || 0;
      const targetNum =
        typeof ind.targetValue === 'number'
          ? ind.targetValue
          : parseFloat(String(ind.targetValue ?? '')) || 0;
      return {
        indicator: ind,
        latest,
        actualNum,
        targetNum,
        achievementPct: metrics.achievementPercentage ?? 0,
        status: metrics.status
      };
    });
  }, [projectIndicators, allDataPoints]);

  const statusCounts = useMemo(() => {
    const counts = {
      [IndicatorStatus.ON_TRACK]: 0,
      [IndicatorStatus.AT_RISK]: 0,
      [IndicatorStatus.OFF_TRACK]: 0,
      [IndicatorStatus.NO_DATA]: 0
    };
    for (const m of indicatorMetrics) {
      if (m.status === IndicatorStatus.ON_TRACK) counts[IndicatorStatus.ON_TRACK]++;
      else if (m.status === IndicatorStatus.AT_RISK) counts[IndicatorStatus.AT_RISK]++;
      else if (m.status === IndicatorStatus.OFF_TRACK) counts[IndicatorStatus.OFF_TRACK]++;
      else counts[IndicatorStatus.NO_DATA]++;
    }
    return counts;
  }, [indicatorMetrics]);

  const trendSeries = useMemo(() => {
    if (!selectedTrendIndId) return [];
    return allDataPoints
      .filter(dp => dp.indicatorId === selectedTrendIndId)
      .map(dp => ({
        date: dp.collectionDate,
        value: typeof dp.actualValue === 'number' ? dp.actualValue : parseFloat(String(dp.actualValue))
      }))
      .filter(p => !Number.isNaN(p.value))
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }, [allDataPoints, selectedTrendIndId]);

  const safePrefix = (activeProject?.name || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '_');

  const handleExportPng = async (
    svgEl: SVGSVGElement | null,
    chartSlug: string,
    title: string
  ) => {
    if (!svgEl || !activeProject) return;
    setBusyId(`${chartSlug}_png`);
    try {
      const blob = await svgElementToPngBlob(svgEl, title, `Project: ${activeProject.name}`);
      downloadBlob(blob, `${safePrefix}_${chartSlug}.png`);
      setNotice(`Exported ${title} as high-resolution PNG.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleExportSvg = (svgEl: SVGSVGElement | null, chartSlug: string, title: string) => {
    if (!svgEl) return;
    const blob = getStandaloneSvgBlob(svgEl);
    downloadBlob(blob, `${safePrefix}_${chartSlug}.svg`);
    setNotice(`Exported ${title} as SVG vector.`);
  };

  const handleExportAllZip = async () => {
    if (!activeProject) return;
    setBusyId('zip_all');
    try {
      const zip = new JSZip();
      const charts: Array<{ ref: SVGSVGElement | null; slug: string; title: string }> = [
        { ref: barSvgRef.current, slug: 'indicator_achievement', title: 'Indicator Achievement (%)' },
        { ref: donutSvgRef.current, slug: 'indicator_health_mix', title: 'Indicator Health Status Mix' },
        { ref: trendSvgRef.current, slug: 'indicator_trend', title: 'Indicator Progress Trend' },
        { ref: riskSvgRef.current, slug: 'risk_matrix_5x5', title: '5x5 Project Risk Heatmap' }
      ];

      for (const ch of charts) {
        if (!ch.ref) continue;
        zip.file(`svg/${ch.slug}.svg`, getStandaloneSvgBlob(ch.ref));
        const pngBlob = await svgElementToPngBlob(ch.ref, ch.title, `Project: ${activeProject.name}`);
        zip.file(`png/${ch.slug}.png`, pngBlob);
      }

      const summaryCsv = [
        ['Indicator', 'Code', 'Target', 'Latest Actual', 'Achievement %', 'Status'].join(','),
        ...indicatorMetrics.map(m =>
          [
            `"${(m.indicator.name || '').replace(/"/g, '""')}"`,
            `"${(m.indicator.code || '').replace(/"/g, '""')}"`,
            m.targetNum,
            m.actualNum,
            m.achievementPct.toFixed(1),
            `"${m.status}"`
          ].join(',')
        )
      ].join('\n');
      zip.file('data/indicator_visuals_summary.csv', summaryCsv);

      const bundle = await zip.generateAsync({ type: 'blob' });
      downloadBlob(bundle, `${safePrefix}_visuals_pack.zip`);
      setNotice('Downloaded full Visuals Export Pack (.zip with PNGs, SVGs, and CSV data).');
    } finally {
      setBusyId(null);
    }
  };

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <p className="text-neutral-600">Please select an active project to export visual charts.</p>
      </div>
    );
  }

  // Bar Chart layout
  const barChartItems = indicatorMetrics.slice(0, 8);
  // Donut geometry
  const totalInds = indicatorMetrics.length;
  const donutSegments = [
    { label: 'On Track', count: statusCounts[IndicatorStatus.ON_TRACK], color: '#10b981' },
    { label: 'At Risk', count: statusCounts[IndicatorStatus.AT_RISK], color: '#f59e0b' },
    { label: 'Off Track', count: statusCounts[IndicatorStatus.OFF_TRACK], color: '#ef4444' },
    { label: 'No Data', count: statusCounts[IndicatorStatus.NO_DATA], color: '#94a3b8' }
  ];

  // Trend chart bounds
  const selectedInd = projectIndicators.find(i => i.id === selectedTrendIndId);
  const trendTarget =
    selectedInd && !Number.isNaN(Number(selectedInd.targetValue))
      ? Number(selectedInd.targetValue)
      : null;
  const maxTrendY = Math.max(
    1,
    trendTarget || 0,
    ...trendSeries.map(p => p.value)
  );
  const minTrendY = Math.min(0, ...trendSeries.map(p => p.value));
  const ySpan = Math.max(1, maxTrendY - minTrendY);

  return (
    <div className="space-y-6">
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="p-2 bg-indigo-50 text-indigo-700 rounded-md">
            <ChartBarIcon className="w-6 h-6" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-neutral-800">Visual Charts &amp; Dashboard Exporter</h2>
            <p className="text-xs text-neutral-500">
              Export publication-ready PNG images, scalable SVG vectors, and underlying CSV tables for{' '}
              <strong>{activeProject.name}</strong>.
            </p>
          </div>
        </div>

        <Button
          size="sm"
          variant="primary"
          disabled={busyId === 'zip_all'}
          onClick={handleExportAllZip}
          leftIcon={<DownloadIcon className="w-4 h-4" />}
        >
          {busyId === 'zip_all' ? 'Packaging Visuals...' : 'Export All Visuals Pack (.zip)'}
        </Button>
      </div>

      {notice && (
        <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CHART 1: INDICATOR ACHIEVEMENT HORIZONTAL BAR */}
        <Card className="p-4 space-y-3 bg-white border border-neutral-200">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-2.5">
            <div>
              <h3 className="text-sm font-bold text-neutral-900">Indicator Target Achievement (%)</h3>
              <p className="text-[11px] text-neutral-500">Top {barChartItems.length} indicators vs 100% target line</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                disabled={busyId === 'indicator_achievement_png'}
                onClick={() =>
                  handleExportPng(
                    barSvgRef.current,
                    'indicator_achievement',
                    'Indicator Target Achievement (%)'
                  )
                }
              >
                PNG
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  handleExportSvg(
                    barSvgRef.current,
                    'indicator_achievement',
                    'Indicator Target Achievement (%)'
                  )
                }
              >
                SVG
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  exportRowsToSpreadsheet(
                    `${safePrefix}_indicator_achievement`,
                    indicatorMetrics.map(m => ({
                      Indicator: m.indicator.name,
                      Target: m.targetNum,
                      Actual: m.actualNum,
                      'Achievement (%)': Number(m.achievementPct.toFixed(1)),
                      Status: m.status
                    })),
                    'csv'
                  )
                }
              >
                CSV
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <svg ref={barSvgRef} viewBox="0 0 640 310" className="w-full h-auto bg-white">
              <rect x="0" y="0" width="640" height="310" fill="#ffffff" />
              {barChartItems.length === 0 ? (
                <text x="320" y="155" textAnchor="middle" fill="#94a3b8" fontSize="13">
                  No indicators recorded for this project yet.
                </text>
              ) : (
                <>
                  {/* 100% reference line */}
                  <line x1="210" y1="20" x2="210" y2="275" stroke="#e2e8f0" strokeWidth="1" />
                  <line
                    x1="530"
                    y1="20"
                    x2="530"
                    y2="275"
                    stroke="#64748b"
                    strokeDasharray="4 4"
                    strokeWidth="1.2"
                  />
                  <text x="530" y="292" textAnchor="middle" fill="#64748b" fontSize="10" fontWeight="bold">
                    100% Target
                  </text>

                  {barChartItems.map((m, idx) => {
                    const y = 30 + idx * 30;
                    const clampedPct = Math.min(120, Math.max(0, m.achievementPct));
                    const barW = (clampedPct / 120) * 384;
                    const fill =
                      m.status === IndicatorStatus.ON_TRACK
                        ? '#10b981'
                        : m.status === IndicatorStatus.AT_RISK
                          ? '#f59e0b'
                          : m.status === IndicatorStatus.OFF_TRACK
                            ? '#ef4444'
                            : '#94a3b8';
                    const shortName =
                      m.indicator.name.length > 28
                        ? `${m.indicator.name.slice(0, 26)}...`
                        : m.indicator.name;

                    return (
                      <g key={m.indicator.id}>
                        <text x="200" y={y + 14} textAnchor="end" fill="#334155" fontSize="11" fontWeight="600">
                          {shortName}
                        </text>
                        <rect x="210" y={y + 2} width="384" height="16" rx="3" fill="#f1f5f9" />
                        <rect x="210" y={y + 2} width={Math.max(2, barW)} height="16" rx="3" fill={fill} />
                        <text x={216 + Math.max(2, barW)} y={y + 14} fill="#0f172a" fontSize="10" fontWeight="bold">
                          {m.achievementPct.toFixed(0)}%
                        </text>
                      </g>
                    );
                  })}
                </>
              )}
            </svg>
          </div>
        </Card>

        {/* CHART 2: HEALTH STATUS DONUT */}
        <Card className="p-4 space-y-3 bg-white border border-neutral-200">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-2.5">
            <div>
              <h3 className="text-sm font-bold text-neutral-900">Indicator Health Status Breakdown</h3>
              <p className="text-[11px] text-neutral-500">RAG status distribution across {totalInds} indicator(s)</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  handleExportPng(
                    donutSvgRef.current,
                    'indicator_health_mix',
                    'Indicator Health Status Breakdown'
                  )
                }
              >
                PNG
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  handleExportSvg(
                    donutSvgRef.current,
                    'indicator_health_mix',
                    'Indicator Health Status Breakdown'
                  )
                }
              >
                SVG
              </Button>
            </div>
          </div>

          <svg ref={donutSvgRef} viewBox="0 0 640 310" className="w-full h-auto bg-white">
            <rect x="0" y="0" width="640" height="310" fill="#ffffff" />
            {totalInds === 0 ? (
              <text x="320" y="155" textAnchor="middle" fill="#94a3b8" fontSize="13">
                No indicator statuses to visualize yet.
              </text>
            ) : (
              (() => {
                const cx = 190;
                const cy = 155;
                const r = 92;
                const circ = 2 * Math.PI * r;
                let offset = 0;

                return (
                  <g>
                    <circle cx={cx} cy={cy} r={r} fill="none" stroke="#f1f5f9" strokeWidth="34" />
                    {donutSegments.map(seg => {
                      const dash = (seg.count / totalInds) * circ;
                      const currentOffset = offset;
                      offset += dash;
                      if (seg.count === 0) return null;
                      return (
                        <circle
                          key={seg.label}
                          cx={cx}
                          cy={cy}
                          r={r}
                          fill="none"
                          stroke={seg.color}
                          strokeWidth="34"
                          strokeDasharray={`${dash} ${circ - dash}`}
                          strokeDashoffset={-currentOffset}
                          transform={`rotate(-90 ${cx} ${cy})`}
                        />
                      );
                    })}
                    <text x={cx} y={cy - 4} textAnchor="middle" fill="#0f172a" fontSize="28" fontWeight="bold">
                      {totalInds}
                    </text>
                    <text x={cx} y={cy + 16} textAnchor="middle" fill="#64748b" fontSize="11">
                      Indicators
                    </text>

                    {donutSegments.map((seg, i) => {
                      const ly = 85 + i * 40;
                      const pct = ((seg.count / totalInds) * 100).toFixed(0);
                      return (
                        <g key={seg.label}>
                          <rect x="355" y={ly} width="14" height="14" rx="3" fill={seg.color} />
                          <text x="378" y={ly + 11} fill="#1e293b" fontSize="13" fontWeight="600">
                            {seg.label}
                          </text>
                          <text x="545" y={ly + 11} textAnchor="end" fill="#475569" fontSize="13" fontWeight="bold">
                            {seg.count} ({pct}%)
                          </text>
                        </g>
                      );
                    })}
                  </g>
                );
              })()
            )}
          </svg>
        </Card>

        {/* CHART 3: TIME-SERIES PROGRESS TREND */}
        <Card className="p-4 space-y-3 bg-white border border-neutral-200">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-2.5">
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-neutral-900">Indicator Progress Over Time</h3>
              {projectIndicators.length > 0 && (
                <select
                  value={selectedTrendIndId}
                  onChange={e => setSelectedTrendIndId(e.target.value)}
                  className="mt-1 w-full max-w-xs border border-neutral-300 rounded px-2 py-1 text-xs bg-white"
                >
                  {projectIndicators.map(i => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  handleExportPng(
                    trendSvgRef.current,
                    'indicator_trend',
                    `Trend: ${selectedInd?.name || 'Indicator'}`
                  )
                }
              >
                PNG
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  handleExportSvg(
                    trendSvgRef.current,
                    'indicator_trend',
                    `Trend: ${selectedInd?.name || 'Indicator'}`
                  )
                }
              >
                SVG
              </Button>
            </div>
          </div>

          <svg ref={trendSvgRef} viewBox="0 0 640 290" className="w-full h-auto bg-white">
            <rect x="0" y="0" width="640" height="290" fill="#ffffff" />
            {trendSeries.length === 0 ? (
              <text x="320" y="145" textAnchor="middle" fill="#94a3b8" fontSize="13">
                No numeric data points recorded for the selected indicator yet.
              </text>
            ) : (
              (() => {
                const padL = 60;
                const padR = 30;
                const padT = 25;
                const padB = 45;
                const w = 640 - padL - padR;
                const h = 290 - padT - padB;
                const pts = trendSeries.map((pt, idx) => {
                  const x =
                    trendSeries.length === 1
                      ? padL + w / 2
                      : padL + (idx / (trendSeries.length - 1)) * w;
                  const y = padT + h - ((pt.value - minTrendY) / ySpan) * h;
                  return { ...pt, x, y };
                });
                const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
                const targetY =
                  trendTarget !== null
                    ? padT + h - ((trendTarget - minTrendY) / ySpan) * h
                    : null;

                return (
                  <g>
                    <line x1={padL} y1={padT} x2={padL} y2={padT + h} stroke="#cbd5e1" strokeWidth="1" />
                    <line x1={padL} y1={padT + h} x2={padL + w} y2={padT + h} stroke="#cbd5e1" strokeWidth="1" />
                    {targetY !== null && (
                      <>
                        <line
                          x1={padL}
                          y1={targetY}
                          x2={padL + w}
                          y2={targetY}
                          stroke="#10b981"
                          strokeDasharray="5 4"
                          strokeWidth="1.5"
                        />
                        <text x={padL + w} y={targetY - 5} textAnchor="end" fill="#059669" fontSize="10" fontWeight="bold">
                          Target ({trendTarget})
                        </text>
                      </>
                    )}
                    {pts.length > 1 && (
                      <path d={linePath} fill="none" stroke="#2563eb" strokeWidth="2.5" />
                    )}
                    {pts.map((p, i) => (
                      <g key={i}>
                        <circle cx={p.x} cy={p.y} r="4.5" fill="#2563eb" stroke="#ffffff" strokeWidth="1.5" />
                        <text x={p.x} y={p.y - 10} textAnchor="middle" fill="#0f172a" fontSize="10" fontWeight="bold">
                          {p.value}
                        </text>
                        <text x={p.x} y={padT + h + 18} textAnchor="middle" fill="#64748b" fontSize="9">
                          {p.date.slice(0, 10)}
                        </text>
                      </g>
                    ))}
                  </g>
                );
              })()
            )}
          </svg>
        </Card>

        {/* CHART 4: 5x5 RISK MATRIX */}
        <Card className="p-4 space-y-3 bg-white border border-neutral-200">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-2.5">
            <div>
              <h3 className="text-sm font-bold text-neutral-900">5&times;5 Risk Matrix Heatmap</h3>
              <p className="text-[11px] text-neutral-500">{risks.length} project risk item(s) mapped by likelihood &amp; impact</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  handleExportPng(
                    riskSvgRef.current,
                    'risk_matrix_5x5',
                    '5x5 Project Risk Matrix'
                  )
                }
              >
                PNG
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  handleExportSvg(
                    riskSvgRef.current,
                    'risk_matrix_5x5',
                    '5x5 Project Risk Matrix'
                  )
                }
              >
                SVG
              </Button>
            </div>
          </div>

          <svg ref={riskSvgRef} viewBox="0 0 640 290" className="w-full h-auto bg-white">
            <rect x="0" y="0" width="640" height="290" fill="#ffffff" />
            <text x="150" y="20" fill="#475569" fontSize="11" fontWeight="bold">
              Impact (1 Low &rarr; 5 Critical)
            </text>
            {[5, 4, 3, 2, 1].map((likelihood, rIdx) =>
              [1, 2, 3, 4, 5].map((impact, cIdx) => {
                const x = 150 + cIdx * 76;
                const y = 32 + rIdx * 42;
                const score = likelihood * impact;
                const cellColor =
                  score >= 15
                    ? '#fecaca'
                    : score >= 8
                      ? '#fde68a'
                      : '#bbf7d0';
                const countHere = risks.filter(
                  r => r.likelihood === likelihood && r.impact === impact
                ).length;

                return (
                  <g key={`${likelihood}-${impact}`}>
                    <rect
                      x={x}
                      y={y}
                      width="72"
                      height="38"
                      rx="4"
                      fill={cellColor}
                      stroke="#ffffff"
                      strokeWidth="1.5"
                    />
                    <text x={x + 6} y={y + 13} fill="#475569" fontSize="9">
                      L{likelihood}&times;I{impact}
                    </text>
                    {countHere > 0 && (
                      <text x={x + 36} y={y + 28} textAnchor="middle" fill="#0f172a" fontSize="13" fontWeight="bold">
                        {countHere} risk{countHere > 1 ? 's' : ''}
                      </text>
                    )}
                  </g>
                );
              })
            )}
            <text x="80" y="140" textAnchor="middle" fill="#475569" fontSize="11" fontWeight="bold">
              Likelihood (1–5)
            </text>
          </svg>
        </Card>
      </div>
    </div>
  );
};

export default ExportVisualsView;
