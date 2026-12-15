import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Project,
  Indicator,
  DataPoint,
  TheoryOfChangeFramework,
  LogFrameFramework,
  ResultsChainFramework,
  ProjectObjective,
  CollectionForm,
  FormQuestionIndicatorLink,
  FormSubmission,
  Evaluation,
  MealReport,
  MealActivity,
  FeatureViewType,
  ModalType
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import {
  buildProgrammeFlowGraph,
  PROGRAMME_FLOW_STAGES,
  ProgrammeFlowNode,
  ProgrammeFlowGap
} from '../../utils/programmeFlowEngine';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { ShareIcon, DocumentReportIcon, ShieldCheckIcon, EditIcon } from '../../constants';

interface ProgrammeFlowMapViewProps {
  projects: Project[];
  activeProject: Project | null;
  activeIndicators?: Indicator[];
  activeDataPoints?: DataPoint[];
  onSelectProject: (projectId: string) => void;
  onNavigateView: (view: FeatureViewType) => void;
  onOpenModal?: (type: ModalType, data?: any) => void;
}

interface SvgLine {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isHighlighted: boolean;
}

export const ProgrammeFlowMapView: React.FC<ProgrammeFlowMapViewProps> = ({
  projects,
  activeProject,
  activeIndicators = [],
  activeDataPoints = [],
  onSelectProject,
  onNavigateView,
  onOpenModal
}) => {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    activeProject?.id || projects[0]?.id || ''
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [objectives, setObjectives] = useState<ProjectObjective[]>([]);
  const [toc, setToc] = useState<TheoryOfChangeFramework | null>(null);
  const [logFrame, setLogFrame] = useState<LogFrameFramework | null>(null);
  const [resultsChain, setResultsChain] = useState<ResultsChainFramework | null>(null);
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [forms, setForms] = useState<CollectionForm[]>([]);
  const [questionLinks, setQuestionLinks] = useState<FormQuestionIndicatorLink[]>([]);
  const [submissions, setSubmissions] = useState<FormSubmission[]>([]);
  const [dataPoints, setDataPoints] = useState<DataPoint[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [reports, setReports] = useState<MealReport[]>([]);
  const [activities, setActivities] = useState<MealActivity[]>([]);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [gapFilter, setGapFilter] = useState<'all' | ProgrammeFlowGap['category']>('all');

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [svgLines, setSvgLines] = useState<SvgLine[]>([]);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  useEffect(() => {
    if (activeProject?.id && !selectedProjectId) {
      setSelectedProjectId(activeProject.id);
    } else if (!selectedProjectId && projects.length > 0) {
      setSelectedProjectId(projects[0].id);
    }
  }, [activeProject?.id, projects, selectedProjectId]);

  const targetProject = useMemo(
    () => projects.find(p => p.id === selectedProjectId) || activeProject || null,
    [projects, selectedProjectId, activeProject]
  );

  const loadFlowData = useCallback(async () => {
    if (!targetProject?.id) return;
    setIsLoading(true);
    setError(null);

    try {
      const pid = targetProject.id;
      const usingActiveCache = activeProject?.id === pid && activeIndicators.length > 0;

      const [
        objRes,
        tocRes,
        lfRes,
        rcRes,
        indRes,
        formRes,
        qLinkRes,
        subRes,
        dpRes,
        evalRes,
        repRes,
        actRes
      ] = await Promise.all([
        mealApiClient.getProjectObjectives(pid),
        mealApiClient.getTheoryOfChange(pid),
        mealApiClient.getLogFrame(pid),
        mealApiClient.getResultsChain(pid),
        usingActiveCache ? Promise.resolve({ success: true, data: activeIndicators }) : mealApiClient.getIndicators(pid),
        mealApiClient.getCollectionForms(pid),
        mealApiClient.getFormQuestionIndicatorLinks({ projectId: pid }),
        mealApiClient.getFormSubmissions(pid),
        usingActiveCache && activeDataPoints.length > 0
          ? Promise.resolve({ success: true, data: activeDataPoints })
          : mealApiClient.getDataPointsPage({ projectId: pid, page: 1, pageSize: 500 }).then(r => ({
              success: r.success,
              data: r.data?.items || [],
              error: r.error
            })),
        mealApiClient.getEvaluations(pid),
        mealApiClient.getMealReports(pid),
        mealApiClient.getMealActivities({ projectId: pid })
      ]);

      setObjectives(objRes.data || []);
      setToc(tocRes || null);
      setLogFrame(lfRes || null);
      setResultsChain(rcRes || null);
      setIndicators(indRes.data || []);
      setForms(formRes.data || []);
      setQuestionLinks(qLinkRes.data || []);
      setSubmissions(subRes.data || []);
      setDataPoints(dpRes.data || []);
      setEvaluations(evalRes.data || []);
      setReports(repRes.data || []);
      setActivities(actRes.data || []);

      const errs = [objRes.error, formRes.error, evalRes.error, repRes.error].filter(Boolean);
      if (errs.length > 0) {
        setError(errs[0] || null);
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to load live Programme Flow Map records from Supabase.');
    } finally {
      setIsLoading(false);
    }
  }, [targetProject?.id, activeProject?.id, activeIndicators, activeDataPoints]);

  useEffect(() => {
    loadFlowData();
  }, [loadFlowData]);

  const graph = useMemo(() => {
    if (!targetProject) return null;
    return buildProgrammeFlowGraph({
      project: targetProject,
      objectives,
      theoryOfChange: toc,
      logFrame,
      resultsChain,
      indicators,
      forms,
      questionLinks,
      submissions,
      dataPoints,
      evaluations,
      reports,
      mealActivities: activities
    });
  }, [
    targetProject,
    objectives,
    toc,
    logFrame,
    resultsChain,
    indicators,
    forms,
    questionLinks,
    submissions,
    dataPoints,
    evaluations,
    reports,
    activities
  ]);

  const activeFocusId = hoveredNodeId || selectedNodeId;

  const connectedNodeIds = useMemo(() => {
    const set = new Set<string>();
    if (!activeFocusId || !graph) return set;
    set.add(activeFocusId);

    // Traverse downstream and upstream one hop + direct multi-hop closure for clarity
    const forwardQueue = [activeFocusId];
    const backwardQueue = [activeFocusId];
    const visitedF = new Set<string>([activeFocusId]);
    const visitedB = new Set<string>([activeFocusId]);

    while (forwardQueue.length > 0) {
      const curr = forwardQueue.shift()!;
      for (const edge of graph.edges) {
        if (edge.fromNodeId === curr && !visitedF.has(edge.toNodeId)) {
          visitedF.add(edge.toNodeId);
          set.add(edge.toNodeId);
          forwardQueue.push(edge.toNodeId);
        }
      }
    }

    while (backwardQueue.length > 0) {
      const curr = backwardQueue.shift()!;
      for (const edge of graph.edges) {
        if (edge.toNodeId === curr && !visitedB.has(edge.fromNodeId)) {
          visitedB.add(edge.fromNodeId);
          set.add(edge.fromNodeId);
          backwardQueue.push(edge.fromNodeId);
        }
      }
    }

    return set;
  }, [activeFocusId, graph]);

  const recomputeLines = useCallback(() => {
    const container = canvasRef.current;
    if (!container || !graph) {
      setSvgLines([]);
      return;
    }

    const containerRect = container.getBoundingClientRect();
    setCanvasSize({
      width: container.scrollWidth,
      height: container.scrollHeight
    });

    const lines: SvgLine[] = [];
    for (const edge of graph.edges) {
      const fromEl = nodeRefs.current[edge.fromNodeId];
      const toEl = nodeRefs.current[edge.toNodeId];
      if (!fromEl || !toEl) continue;

      const r1 = fromEl.getBoundingClientRect();
      const r2 = toEl.getBoundingClientRect();

      const x1 = r1.right - containerRect.left + container.scrollLeft;
      const y1 = r1.top + r1.height / 2 - containerRect.top + container.scrollTop;
      const x2 = r2.left - containerRect.left + container.scrollLeft;
      const y2 = r2.top + r2.height / 2 - containerRect.top + container.scrollTop;

      const isHighlighted =
        Boolean(activeFocusId) &&
        connectedNodeIds.has(edge.fromNodeId) &&
        connectedNodeIds.has(edge.toNodeId);

      lines.push({ id: edge.id, x1, y1, x2, y2, isHighlighted });
    }
    setSvgLines(lines);
  }, [graph, activeFocusId, connectedNodeIds]);

  useEffect(() => {
    const timer = window.setTimeout(recomputeLines, 60);
    window.addEventListener('resize', recomputeLines);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', recomputeLines);
    };
  }, [recomputeLines, objectives, indicators, forms, evaluations, reports, isLoading]);

  const selectedNode: ProgrammeFlowNode | null = useMemo(
    () => graph?.nodes.find(n => n.id === selectedNodeId) || null,
    [graph, selectedNodeId]
  );

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode || !graph) return { upstream: [], downstream: [] };
    const upstream = graph.edges
      .filter(e => e.toNodeId === selectedNode.id)
      .map(e => ({ edge: e, node: graph.nodes.find(n => n.id === e.fromNodeId) }))
      .filter(x => Boolean(x.node));
    const downstream = graph.edges
      .filter(e => e.fromNodeId === selectedNode.id)
      .map(e => ({ edge: e, node: graph.nodes.find(n => n.id === e.toNodeId) }))
      .filter(x => Boolean(x.node));
    return { upstream, downstream };
  }, [selectedNode, graph]);

  const filteredGaps = useMemo(() => {
    if (!graph) return [];
    if (gapFilter === 'all') return graph.gaps;
    return graph.gaps.filter(g => g.category === gapFilter);
  }, [graph, gapFilter]);

  const handleOpenRealRecord = (node: ProgrammeFlowNode) => {
    if (targetProject && activeProject?.id !== targetProject.id) {
      onSelectProject(targetProject.id);
    }
    if (node.entityType === 'indicator' && onOpenModal) {
      onOpenModal('EDIT_INDICATOR', node.rawRecord);
      return;
    }
    if (node.entityType === 'project' && onOpenModal) {
      onOpenModal('EDIT_PROJECT_DETAILS', node.rawRecord);
      return;
    }
    if (node.targetView) {
      onNavigateView(node.targetView as FeatureViewType);
    }
  };

  if (projects.length === 0) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <Card className="p-8 text-center">
          <ShareIcon className="w-10 h-10 text-neutral-400 mx-auto mb-2" />
          <h3 className="text-base font-bold text-neutral-800">No Projects Available</h3>
          <p className="text-xs text-neutral-500 mt-1">Create a project first to visualize its Programme Flow Map.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-5 print:p-2 print:bg-white">
      {/* Header & Controls */}
      <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 print:border-neutral-300">
        <div>
          <div className="flex items-center gap-2">
            <ShareIcon className="w-5 h-5 text-emerald-700" />
            <h1 className="text-lg font-bold text-neutral-900 tracking-tight">Programme Flow Map</h1>
          </div>
          <p className="text-xs text-neutral-500 mt-0.5">
            Live relational lineage from Project → Objectives → Impact → Outcomes → Outputs → Activities → Indicators → Collection → Results → Evaluations → Reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <select
            value={selectedProjectId}
            onChange={(e) => {
              const pid = e.target.value;
              setSelectedProjectId(pid);
              setSelectedNodeId(null);
            }}
            className="px-3 py-1.5 border border-neutral-300 rounded text-xs font-medium bg-white"
            aria-label="Filter by project"
          >
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <Button size="sm" variant="secondary" onClick={loadFlowData} disabled={isLoading}>
            Refresh
          </Button>
          <Button size="sm" variant="secondary" onClick={() => window.print()}>
            Print Map
          </Button>
          <Button
            size="sm"
            onClick={() => onNavigateView('pdf_studio')}
            leftIcon={<DocumentReportIcon className="w-4 h-4" />}
          >
            Export PDF
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={loadFlowData} className="underline font-semibold">Retry</button>
        </div>
      )}

      {/* Summary Bar */}
      {graph && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white border border-neutral-200 rounded-md p-3">
            <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">Flow Components</div>
            <div className="text-xl font-bold font-mono tabular-nums text-neutral-900 mt-0.5">{graph.summary.totalNodes}</div>
          </div>
          <div className="bg-white border border-neutral-200 rounded-md p-3">
            <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">Verified Links</div>
            <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-0.5">{graph.summary.totalEdges}</div>
          </div>
          <div className="bg-white border border-neutral-200 rounded-md p-3">
            <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">Unlinked Outcomes</div>
            <div className={`text-xl font-bold font-mono tabular-nums mt-0.5 ${graph.summary.outcomesWithoutIndicator > 0 ? 'text-rose-700' : 'text-neutral-900'}`}>
              {graph.summary.outcomesWithoutIndicator}
            </div>
          </div>
          <div className="bg-white border border-neutral-200 rounded-md p-3">
            <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">Indicators No Method</div>
            <div className={`text-xl font-bold font-mono tabular-nums mt-0.5 ${graph.summary.indicatorsWithoutMethod > 0 ? 'text-amber-700' : 'text-neutral-900'}`}>
              {graph.summary.indicatorsWithoutMethod}
            </div>
          </div>
          <div className="bg-white border border-neutral-200 rounded-md p-3">
            <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">Unlinked Forms</div>
            <div className={`text-xl font-bold font-mono tabular-nums mt-0.5 ${graph.summary.formsWithoutIndicator > 0 ? 'text-amber-700' : 'text-neutral-900'}`}>
              {graph.summary.formsWithoutIndicator}
            </div>
          </div>
          <div className="bg-white border border-neutral-200 rounded-md p-3">
            <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">Unassigned Activities</div>
            <div className={`text-xl font-bold font-mono tabular-nums mt-0.5 ${graph.summary.activitiesWithoutResponsibility > 0 ? 'text-amber-700' : 'text-neutral-900'}`}>
              {graph.summary.activitiesWithoutResponsibility}
            </div>
          </div>
        </div>
      )}

      {/* Interactive Layered Diagram */}
      <div className="bg-white border border-neutral-200 rounded-md overflow-hidden">
        <div className="px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-semibold text-neutral-800">
            Interactive Results &amp; Delivery Lineage — {targetProject?.name}
          </div>
          <div className="flex items-center gap-4 text-[11px] text-neutral-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs border border-emerald-600 bg-emerald-100 inline-block" /> Connected / Complete
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs border border-amber-500 bg-amber-100 inline-block" /> Missing Method / Unlinked Form
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs border border-rose-500 bg-rose-100 inline-block" /> Outcome Without Indicators
            </span>
          </div>
        </div>

        {isLoading ? (
          <div className="p-12 text-center text-xs text-neutral-500">
            <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-primary mx-auto mb-2" />
            Querying relational project records from Supabase...
          </div>
        ) : graph ? (
          <div
            ref={canvasRef}
            className="relative overflow-x-auto p-4 min-h-[380px] bg-neutral-50/40"
          >
            {/* SVG Directed Edge Layer */}
            {canvasSize.width > 0 && (
              <svg
                width={canvasSize.width}
                height={canvasSize.height}
                className="absolute inset-0 pointer-events-none z-0"
              >
                <defs>
                  <marker id="flowArrowDefault" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                    <path d="M0,0 L6,3 L0,6 Z" fill="#94a3b8" />
                  </marker>
                  <marker id="flowArrowActive" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                    <path d="M0,0 L7,3.5 L0,7 Z" fill="#0f766e" />
                  </marker>
                </defs>
                {svgLines.map(line => {
                  const dx = Math.max(24, Math.abs(line.x2 - line.x1) * 0.45);
                  const d = `M ${line.x1} ${line.y1} C ${line.x1 + dx} ${line.y1}, ${line.x2 - dx} ${line.y2}, ${line.x2} ${line.y2}`;
                  const dimmed = Boolean(activeFocusId) && !line.isHighlighted;
                  return (
                    <path
                      key={line.id}
                      d={d}
                      fill="none"
                      stroke={line.isHighlighted ? '#0f766e' : '#cbd5e1'}
                      strokeWidth={line.isHighlighted ? 2.2 : 1.2}
                      strokeOpacity={dimmed ? 0.2 : 0.9}
                      markerEnd={line.isHighlighted ? 'url(#flowArrowActive)' : 'url(#flowArrowDefault)'}
                    />
                  );
                })}
              </svg>
            )}

            {/* 11 Stage Columns */}
            <div className="relative z-10 flex gap-5 min-w-max items-start">
              {PROGRAMME_FLOW_STAGES.map(stage => {
                const stageNodes = graph.nodes.filter(n => n.stage === stage.id);
                return (
                  <div key={stage.id} className="w-52 shrink-0 flex flex-col gap-2">
                    <div className="px-2.5 py-1.5 bg-white border border-neutral-200 rounded text-[11px] font-bold uppercase tracking-wider text-neutral-700 flex items-center justify-between">
                      <span>{stage.label}</span>
                      <span className="font-mono text-neutral-500">{stageNodes.length}</span>
                    </div>

                    {stageNodes.length === 0 ? (
                      <div className="p-3 border border-dashed border-neutral-300 rounded bg-white/70 text-[11px] text-neutral-400 text-center">
                        No records
                      </div>
                    ) : (
                      stageNodes.map(node => {
                        const isSelected = selectedNodeId === node.id;
                        const isConnected = !activeFocusId || connectedNodeIds.has(node.id);
                        const borderClass =
                          node.status === 'gap'
                            ? 'border-rose-400 bg-rose-50/70'
                            : node.status === 'warning'
                              ? 'border-amber-400 bg-amber-50/70'
                              : 'border-neutral-200 bg-white';

                        return (
                          <button
                            key={node.id}
                            ref={el => {
                              nodeRefs.current[node.id] = el;
                            }}
                            type="button"
                            onClick={() => setSelectedNodeId(prev => (prev === node.id ? null : node.id))}
                            onMouseEnter={() => setHoveredNodeId(node.id)}
                            onMouseLeave={() => setHoveredNodeId(null)}
                            className={`text-left w-full p-2.5 rounded border transition-all cursor-pointer ${borderClass} ${
                              isSelected ? 'ring-2 ring-teal-700 border-teal-700 shadow-xs' : 'hover:border-teal-600'
                            } ${isConnected ? 'opacity-100' : 'opacity-35'}`}
                          >
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <span className="text-[10px] font-mono uppercase text-neutral-500 truncate">
                                {node.badge || node.entityType}
                              </span>
                              {node.status !== 'complete' && (
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    node.status === 'gap' ? 'bg-rose-600' : 'bg-amber-500'
                                  }`}
                                />
                              )}
                            </div>
                            <div className="text-xs font-semibold text-neutral-900 line-clamp-2 leading-snug">
                              {node.title}
                            </div>
                            {node.subtitle && (
                              <div className="text-[11px] text-neutral-500 mt-1 line-clamp-2">
                                {node.subtitle}
                              </div>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      {/* Selected Component Record Inspector + Integrity Gap Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 print:hidden">
        {/* Inspector */}
        <div className="bg-white border border-neutral-200 rounded-md p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-neutral-100 pb-2">
            <h2 className="text-sm font-bold text-neutral-900">Component Inspector</h2>
            {selectedNode && (
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                className="text-xs text-neutral-500 hover:text-neutral-800"
              >
                Clear
              </button>
            )}
          </div>

          {!selectedNode ? (
            <p className="text-xs text-neutral-500 py-6 text-center">
              Click any node in the flow map to inspect its real Supabase record, connected upstream/downstream components, and open it for editing.
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              <div>
                <div className="text-[10px] uppercase font-mono text-neutral-400">
                  {selectedNode.stage.replace('_', ' ')} • ID {selectedNode.entityId}
                </div>
                <div className="text-sm font-bold text-neutral-900 mt-0.5">{selectedNode.title}</div>
                {selectedNode.subtitle && <div className="text-neutral-600 mt-0.5">{selectedNode.subtitle}</div>}
              </div>

              <div>
                <div className="font-semibold text-neutral-700 mb-1">
                  Upstream Connections ({selectedNodeEdges.upstream.length})
                </div>
                {selectedNodeEdges.upstream.length === 0 ? (
                  <div className="text-neutral-400 italic">None</div>
                ) : (
                  <ul className="space-y-1">
                    {selectedNodeEdges.upstream.map(item => (
                      <li key={item.edge.id} className="text-neutral-700 bg-neutral-50 px-2 py-1 rounded border border-neutral-100">
                        <span className="font-mono text-[10px] text-neutral-400 mr-1.5">[{item.node!.stage}]</span>
                        {item.node!.title}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <div className="font-semibold text-neutral-700 mb-1">
                  Downstream Connections ({selectedNodeEdges.downstream.length})
                </div>
                {selectedNodeEdges.downstream.length === 0 ? (
                  <div className="text-neutral-400 italic">None</div>
                ) : (
                  <ul className="space-y-1">
                    {selectedNodeEdges.downstream.map(item => (
                      <li key={item.edge.id} className="text-neutral-700 bg-neutral-50 px-2 py-1 rounded border border-neutral-100">
                        <span className="font-mono text-[10px] text-neutral-400 mr-1.5">[{item.node!.stage}]</span>
                        {item.node!.title}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="pt-2 border-t border-neutral-100">
                <Button
                  size="sm"
                  onClick={() => handleOpenRealRecord(selectedNode)}
                  leftIcon={<EditIcon className="w-3.5 h-3.5" />}
                >
                  Open &amp; Edit Actual Record
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Planning Integrity & Missing Relationship Diagnostics */}
        <div className="lg:col-span-2 bg-white border border-neutral-200 rounded-md p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-100 pb-2">
            <div className="flex items-center gap-2">
              <ShieldCheckIcon className="w-4 h-4 text-amber-600" />
              <h2 className="text-sm font-bold text-neutral-900">
                Missing Relationships &amp; Planning Diagnostics ({filteredGaps.length})
              </h2>
            </div>

            <select
              value={gapFilter}
              onChange={(e) => setGapFilter(e.target.value as any)}
              className="px-2.5 py-1 border border-neutral-300 rounded text-xs bg-white"
            >
              <option value="all">All Diagnostics ({graph?.gaps.length || 0})</option>
              <option value="outcome_without_indicator">Outcomes Without Indicators</option>
              <option value="indicator_without_collection_method">Indicators Without Collection Methods</option>
              <option value="form_without_indicator">Forms Unlinked to Indicators</option>
              <option value="activity_without_responsibility">Activities Missing Responsibility</option>
            </select>
          </div>

          {graph?.schemaRequirements && graph.schemaRequirements.length > 0 && (
            <div className="p-2.5 bg-sky-50 border border-sky-200 rounded text-xs text-sky-900 space-y-1">
              <div className="font-semibold">Schema &amp; Linkage Notes:</div>
              {graph.schemaRequirements.map((note, idx) => (
                <div key={idx}>• {note}</div>
              ))}
            </div>
          )}

          {filteredGaps.length === 0 ? (
            <div className="p-6 text-center text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded">
              All monitored relational planning links are intact for this project.
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {filteredGaps.map(gap => (
                <div
                  key={gap.id}
                  className={`p-3 rounded border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                    gap.severity === 'error'
                      ? 'bg-rose-50/70 border-rose-200'
                      : 'bg-amber-50/70 border-amber-200'
                  }`}
                >
                  <div>
                    <div className="font-semibold text-neutral-900">{gap.message}</div>
                    <div className="text-neutral-600 mt-0.5">{gap.recommendedAction}</div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      if (targetProject && activeProject?.id !== targetProject.id) {
                        onSelectProject(targetProject.id);
                      }
                      onNavigateView(gap.targetView as FeatureViewType);
                    }}
                  >
                    Resolve
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ProgrammeFlowMapView;
