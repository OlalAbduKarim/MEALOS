import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  addEdge,
  useNodesState,
  useEdgesState,
  Connection,
  Edge,
  Node,
  OnNodesChange,
  OnEdgesChange,
  NodeProps,
  MarkerType
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Project,
  TheoryOfChangeFramework,
  TocGraph,
  TocGraphEdge,
  TocGraphNode,
  TocNodeType
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges';
import Button from '../ui/Button';
import { LightBulbIcon, PlusIcon, DeleteIcon, SparklesIcon } from '../../constants';
import DocumentVersionHistoryDrawer from '../ui/DocumentVersionHistoryDrawer';
import { accessControl } from '../../services/authService';
import { AiFrameworkApplyMode, AiFrameworkGeneratorModal } from './AiFrameworkGeneratorModal';
import { GeneratedFrameworkDraft } from '../../services/aiClient';

interface TheoryOfChangeVisualizerProps {
  activeProject: Project | null;
  frameworkData: TheoryOfChangeFramework | null;
  onSaveFramework: (data: TheoryOfChangeFramework) => Promise<void>;
  onTocGraphSaved?: (projectId: string, tocGraph: TocGraph) => void;
  isLoading: boolean;
}

const NODE_TYPE_META: Record<
  TocNodeType,
  { label: string; headerBg: string; headerText: string; cardBorder: string; defaultColor: string }
> = {
  problem: {
    label: 'Problem / Context',
    headerBg: 'bg-rose-50',
    headerText: 'text-rose-800',
    cardBorder: 'border-rose-300',
    defaultColor: '#e11d48'
  },
  input: {
    label: 'Input / Resource',
    headerBg: 'bg-slate-100',
    headerText: 'text-slate-800',
    cardBorder: 'border-slate-300',
    defaultColor: '#475569'
  },
  activity: {
    label: 'Activity',
    headerBg: 'bg-sky-50',
    headerText: 'text-sky-800',
    cardBorder: 'border-sky-300',
    defaultColor: '#0284c7'
  },
  output: {
    label: 'Output',
    headerBg: 'bg-teal-50',
    headerText: 'text-teal-800',
    cardBorder: 'border-teal-300',
    defaultColor: '#0d9488'
  },
  outcome: {
    label: 'Outcome',
    headerBg: 'bg-indigo-50',
    headerText: 'text-indigo-800',
    cardBorder: 'border-indigo-300',
    defaultColor: '#4f46e5'
  },
  impact: {
    label: 'Long-Term Impact',
    headerBg: 'bg-emerald-50',
    headerText: 'text-emerald-800',
    cardBorder: 'border-emerald-300',
    defaultColor: '#16a34a'
  },
  assumption: {
    label: 'Key Assumption',
    headerBg: 'bg-amber-50',
    headerText: 'text-amber-800',
    cardBorder: 'border-amber-300',
    defaultColor: '#d97706'
  },
  custom: {
    label: 'Custom Block',
    headerBg: 'bg-neutral-100',
    headerText: 'text-neutral-800',
    cardBorder: 'border-neutral-300',
    defaultColor: '#334155'
  }
};

const NODE_COLORS = [
  { label: 'Slate', value: '#475569' },
  { label: 'Blue', value: '#0284c7' },
  { label: 'Teal', value: '#0d9488' },
  { label: 'Indigo', value: '#4f46e5' },
  { label: 'Green', value: '#16a34a' },
  { label: 'Amber', value: '#d97706' },
  { label: 'Rose', value: '#e11d48' }
];

type FlowNodeData = {
  label: string;
  description?: string;
  nodeType: TocNodeType;
  color?: string;
};

const TocCustomNode: React.FC<NodeProps<Node<FlowNodeData>>> = ({ data, selected }) => {
  const nodeType: TocNodeType = data?.nodeType || 'custom';
  const meta = NODE_TYPE_META[nodeType] || NODE_TYPE_META.custom;
  const accentColor = data?.color || meta.defaultColor;

  return (
    <div
      className={`min-w-[200px] max-w-[250px] bg-white rounded-md border transition-shadow ${
        selected ? 'border-slate-900 ring-2 ring-slate-900/15 shadow-md' : 'border-slate-300 shadow-xs'
      }`}
    >
      <Handle type="target" position={Position.Left} className="w-2.5 h-2.5 bg-slate-500 border-2 border-white" />
      <Handle type="target" position={Position.Top} id="top-target" className="w-2.5 h-2.5 bg-slate-500 border-2 border-white" />
      <div
        className={`px-3 py-1.5 border-b border-slate-200 rounded-t-md flex items-center justify-between gap-2 ${meta.headerBg}`}
        style={{ borderTopWidth: '3px', borderTopColor: accentColor }}
      >
        <span className={`text-[10px] font-semibold uppercase tracking-wider ${meta.headerText}`}>
          {meta.label}
        </span>
      </div>
      <div className="p-3">
        <div className="text-xs font-semibold text-slate-900 leading-snug break-words">
          {data?.label || 'Untitled Block'}
        </div>
        {data?.description && (
          <p className="mt-1.5 text-[11px] text-slate-600 leading-relaxed line-clamp-3 break-words">
            {data.description}
          </p>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="w-2.5 h-2.5 bg-slate-700 border-2 border-white" />
      <Handle type="source" position={Position.Bottom} id="bottom-source" className="w-2.5 h-2.5 bg-slate-700 border-2 border-white" />
    </div>
  );
};

const nodeTypes = { tocNode: TocCustomNode };

function buildGraphFromLegacyFramework(fw: TheoryOfChangeFramework): TocGraph {
  const columns: Array<{ type: TocNodeType; raw: string; x: number }> = [
    { type: 'input', raw: fw.inputs || '', x: 40 },
    { type: 'activity', raw: fw.activities || '', x: 310 },
    { type: 'output', raw: fw.outputs || '', x: 580 },
    { type: 'outcome', raw: fw.outcomes || '', x: 850 },
    { type: 'impact', raw: fw.impact || '', x: 1120 }
  ];

  const nodes: TocGraphNode[] = [];
  const columnNodeIds: string[][] = [];

  columns.forEach((col) => {
    const lines = col.raw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const ids: string[] = [];
    lines.forEach((line, idx) => {
      const id = `toc_${col.type}_${idx}_${Date.now()}`;
      ids.push(id);
      nodes.push({
        id,
        type: 'tocNode',
        position: { x: col.x, y: 60 + idx * 140 },
        data: {
          label: line,
          description: '',
          nodeType: col.type,
          color: NODE_TYPE_META[col.type].defaultColor
        }
      });
    });
    columnNodeIds.push(ids);
  });

  if ((fw.assumptions || '').trim()) {
    const assumptionLines = fw.assumptions!.split('\n').map((s) => s.trim()).filter(Boolean);
    assumptionLines.forEach((line, idx) => {
      nodes.push({
        id: `toc_assumption_${idx}_${Date.now()}`,
        type: 'tocNode',
        position: { x: 440 + idx * 250, y: 460 },
        data: {
          label: line,
          description: 'Program assumption',
          nodeType: 'assumption',
          color: NODE_TYPE_META.assumption.defaultColor
        }
      });
    });
  }

  const edges: TocGraphEdge[] = [];
  for (let c = 0; c < columnNodeIds.length - 1; c++) {
    const sources = columnNodeIds[c];
    const targets = columnNodeIds[c + 1];
    if (sources.length > 0 && targets.length > 0) {
      sources.forEach((src, sIdx) => {
        const tgt = targets[Math.min(sIdx, targets.length - 1)];
        edges.push({
          id: `e_${src}_${tgt}`,
          source: src,
          target: tgt,
          label: 'leads to',
          data: { assumptionNote: '' }
        });
      });
    }
  }

  return { nodes, edges };
}

const TheoryOfChangeVisualizer: React.FC<TheoryOfChangeVisualizerProps> = ({
  activeProject,
  frameworkData,
  onSaveFramework,
  onTocGraphSaved,
  isLoading: appIsLoading
}) => {
  const [nodes, setNodes, applyNodesChangeBase] = useNodesState<Node<FlowNodeData>>([]);
  const [edges, setEdges, applyEdgesChangeBase] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const [newNodeType, setNewNodeType] = useState<TocNodeType>('outcome');
  const [newNodeTitle, setNewNodeTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);

  const { setIsDirty } = useUnsavedChanges();
  const canEdit = accessControl.canMutateIndicator();
  const lastLoadedSignatureRef = useRef<string>('');

  const handleApplyAiDraft = useCallback(async (draft: GeneratedFrameworkDraft, mode: AiFrameworkApplyMode = 'replace') => {
    if (!activeProject) return;
    const isMerge = mode === 'merge';
    const mergeText = (existing?: string, incoming?: string) => {
      const a = (existing || '').trim();
      const b = (incoming || '').trim();
      if (!isMerge) return b;
      if (!a) return b;
      if (!b) return a;
      return `${a}\n${b}`;
    };

    const nextFramework: TheoryOfChangeFramework = {
      ...(frameworkData || { projectId: activeProject.id, lastUpdated: '' }),
      projectId: activeProject.id,
      inputs: mergeText(frameworkData?.inputs, draft.toc.inputs),
      activities: mergeText(frameworkData?.activities, draft.toc.activities),
      outputs: mergeText(frameworkData?.outputs, draft.toc.outputs),
      outcomes: mergeText(frameworkData?.outcomes, draft.toc.outcomes),
      impact: mergeText(frameworkData?.impact, draft.toc.impact),
      assumptions: mergeText(frameworkData?.assumptions, draft.toc.assumptions),
      lastUpdated: new Date().toISOString()
    };

    const draftGraph = buildGraphFromLegacyFramework({
      projectId: activeProject.id,
      inputs: draft.toc.inputs || '',
      activities: draft.toc.activities || '',
      outputs: draft.toc.outputs || '',
      outcomes: draft.toc.outcomes || '',
      impact: draft.toc.impact || '',
      assumptions: draft.toc.assumptions || '',
      lastUpdated: nextFramework.lastUpdated
    });

    const maxExistingY = isMerge && nodes.length > 0
      ? Math.max(...nodes.map(n => (n.position?.y || 0))) + 180
      : 0;
    const idSuffix = isMerge ? `_ai_${Date.now().toString(36)}` : '';
    const addedNodes = draftGraph.nodes.map(n => ({
      ...n,
      id: `${n.id}${idSuffix}`,
      position: { x: n.position.x, y: n.position.y + maxExistingY }
    }));
    const addedEdges = draftGraph.edges.map(e => ({
      ...e,
      id: `${e.id}${idSuffix}`,
      source: `${e.source}${idSuffix}`,
      target: `${e.target}${idSuffix}`
    }));

    const existingGraphNodes = isMerge
      ? nodes.map(n => ({ id: n.id, position: n.position, data: n.data }))
      : [];
    const existingGraphEdges = isMerge
      ? edges.map(e => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle ?? null,
          targetHandle: e.targetHandle ?? null,
          label: typeof e.label === 'string' ? e.label : undefined,
          data: e.data
        }))
      : [];

    const combinedGraph: TocGraph = {
      nodes: [...existingGraphNodes, ...addedNodes],
      edges: [...existingGraphEdges, ...addedEdges]
    };

    setNodes(
      combinedGraph.nodes.map((n) => ({
        id: n.id,
        type: 'tocNode',
        position: n.position,
        data: n.data
      }))
    );
    setEdges(
      combinedGraph.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? undefined,
        targetHandle: e.targetHandle ?? undefined,
        label: e.label,
        data: e.data,
        markerEnd: { type: MarkerType.ArrowClosed, color: '#475569' },
        style: { stroke: '#64748b', strokeWidth: 1.75 }
      }))
    );
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setIsDirty(true);

    await onSaveFramework(nextFramework);
    lastLoadedSignatureRef.current = `${activeProject.id}:graph:${JSON.stringify(combinedGraph)}`;
    const saveRes = await mealApiClient.saveProjectTocGraph(activeProject.id, combinedGraph);
    if (saveRes.success) {
      onTocGraphSaved?.(activeProject.id, combinedGraph);
      setIsDirty(false);
      setSaveNotice({
        type: 'success',
        text: isMerge ? 'AI nodes added to your canvas.' : 'AI draft replaced canvas and saved.'
      });
    } else {
      setSaveNotice({
        type: 'success',
        text: 'AI draft placed on canvas. Review blocks and click Save Canvas to finish syncing.'
      });
    }
  }, [activeProject, edges, frameworkData, nodes, onSaveFramework, onTocGraphSaved, setEdges, setIsDirty, setNodes]);

  useEffect(() => {
    if (!activeProject) {
      lastLoadedSignatureRef.current = '';
      setSaveNotice(null);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setIsDirty(false);
      setNodes([]);
      setEdges([]);
      return;
    }

    const graph = activeProject.tocGraph;
    const hasSavedGraph = Boolean(graph && Array.isArray(graph.nodes) && graph.nodes.length > 0);
    const nextSignature = hasSavedGraph
      ? `${activeProject.id}:graph:${JSON.stringify(graph)}`
      : `${activeProject.id}:legacy:${JSON.stringify(frameworkData || null)}`;

    if (lastLoadedSignatureRef.current === nextSignature) {
      return;
    }
    lastLoadedSignatureRef.current = nextSignature;

    setSaveNotice(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setIsDirty(false);

    if (hasSavedGraph && graph) {
      setNodes(
        graph.nodes.map((n) => ({
          id: n.id,
          type: 'tocNode',
          position: n.position || { x: 80, y: 80 },
          data: {
            label: n.data?.label || 'Untitled',
            description: n.data?.description || '',
            nodeType: (n.data?.nodeType as TocNodeType) || 'custom',
            color: n.data?.color || NODE_TYPE_META[(n.data?.nodeType as TocNodeType) || 'custom']?.defaultColor
          }
        }))
      );
      setEdges(
        (graph.edges || []).map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle ?? undefined,
          targetHandle: e.targetHandle ?? undefined,
          label: e.label || e.data?.assumptionNote || '',
          data: e.data || { assumptionNote: e.label || '' },
          markerEnd: { type: MarkerType.ArrowClosed, color: '#475569' },
          style: { stroke: '#64748b', strokeWidth: 1.75 }
        }))
      );
    } else if (
      frameworkData &&
      (frameworkData.inputs || frameworkData.activities || frameworkData.outputs || frameworkData.outcomes || frameworkData.impact)
    ) {
      const legacy = buildGraphFromLegacyFramework(frameworkData);
      setNodes(
        legacy.nodes.map((n) => ({
          id: n.id,
          type: 'tocNode',
          position: n.position,
          data: n.data
        }))
      );
      setEdges(
        legacy.edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle ?? undefined,
          targetHandle: e.targetHandle ?? undefined,
          label: e.label,
          data: e.data,
          markerEnd: { type: MarkerType.ArrowClosed, color: '#475569' },
          style: { stroke: '#64748b', strokeWidth: 1.75 }
        }))
      );
    } else {
      setNodes([]);
      setEdges([]);
    }

    return () => setIsDirty(false);
  }, [activeProject, frameworkData, setEdges, setIsDirty, setNodes]);

  const onNodesChange: OnNodesChange<Node<FlowNodeData>> = useCallback(
    (changes) => {
      applyNodesChangeBase(changes);
      setIsDirty(true);
      setSaveNotice(null);
    },
    [applyNodesChangeBase, setIsDirty]
  );

  const onEdgesChange: OnEdgesChange<Edge> = useCallback(
    (changes) => {
      applyEdgesChangeBase(changes);
      setIsDirty(true);
      setSaveNotice(null);
    },
    [applyEdgesChangeBase, setIsDirty]
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!canEdit) return;
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            id: `edge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            label: '',
            data: { assumptionNote: '' },
            markerEnd: { type: MarkerType.ArrowClosed, color: '#475569' },
            style: { stroke: '#64748b', strokeWidth: 1.75 }
          },
          eds
        )
      );
      setIsDirty(true);
      setSaveNotice(null);
    },
    [canEdit, setIsDirty]
  );

  const handleAddNode = () => {
    if (!canEdit) return;
    const title = newNodeTitle.trim() || `New ${NODE_TYPE_META[newNodeType].label}`;
    const columnOrder: Record<TocNodeType, number> = {
      problem: 40,
      input: 220,
      activity: 480,
      output: 740,
      outcome: 1000,
      impact: 1260,
      assumption: 480,
      custom: 360
    };
    const sameTypeCount = nodes.filter((n) => n.data?.nodeType === newNodeType).length;
    const id = `node_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newNode: Node<FlowNodeData> = {
      id,
      type: 'tocNode',
      position: {
        x: columnOrder[newNodeType] ?? 200,
        y: newNodeType === 'assumption' ? 420 + sameTypeCount * 120 : 60 + sameTypeCount * 135
      },
      data: {
        label: title,
        description: '',
        nodeType: newNodeType,
        color: NODE_TYPE_META[newNodeType].defaultColor
      }
    };
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    setNewNodeTitle('');
    setIsDirty(true);
    setSaveNotice(null);
  };

  const handleAutoArrange = () => {
    const stageX: Record<TocNodeType, number> = {
      problem: 40,
      input: 280,
      activity: 520,
      output: 760,
      outcome: 1000,
      impact: 1240,
      assumption: 520,
      custom: 280
    };
    const rowCounters: Record<string, number> = {};
    setNodes((prev) =>
      prev.map((n) => {
        const t: TocNodeType = n.data?.nodeType || 'custom';
        const idx = rowCounters[t] || 0;
        rowCounters[t] = idx + 1;
        return {
          ...n,
          position: {
            x: stageX[t] ?? 280,
            y: t === 'assumption' ? 440 + idx * 120 : 50 + idx * 145
          }
        };
      })
    );
    setIsDirty(true);
    setSaveNotice(null);
  };

  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedNodeId) || null, [nodes, selectedNodeId]);
  const selectedEdge = useMemo(() => edges.find((e) => e.id === selectedEdgeId) || null, [edges, selectedEdgeId]);

  const updateSelectedNodeData = (patch: Partial<FlowNodeData>) => {
    if (!selectedNodeId || !canEdit) return;
    setNodes((prev) =>
      prev.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n))
    );
    setIsDirty(true);
    setSaveNotice(null);
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId || !canEdit) return;
    setNodes((prev) => prev.filter((n) => n.id !== selectedNodeId));
    setEdges((prev) => prev.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId(null);
    setIsDirty(true);
    setSaveNotice(null);
  };

  const updateSelectedEdgeNote = (note: string) => {
    if (!selectedEdgeId || !canEdit) return;
    setEdges((prev) =>
      prev.map((e) =>
        e.id === selectedEdgeId
          ? { ...e, label: note, data: { ...(e.data || {}), assumptionNote: note } }
          : e
      )
    );
    setIsDirty(true);
    setSaveNotice(null);
  };

  const deleteSelectedEdge = () => {
    if (!selectedEdgeId || !canEdit) return;
    setEdges((prev) => prev.filter((e) => e.id !== selectedEdgeId));
    setSelectedEdgeId(null);
    setIsDirty(true);
    setSaveNotice(null);
  };

  const handleSaveCanvas = async () => {
    if (!activeProject || saving || !canEdit) return;
    setSaving(true);
    setSaveNotice(null);

    const payload: TocGraph = {
      nodes: nodes.map((n) => ({
        id: n.id,
        type: 'tocNode',
        position: n.position,
        data: {
          label: n.data?.label || 'Untitled',
          description: n.data?.description || '',
          nodeType: (n.data?.nodeType as TocNodeType) || 'custom',
          color: n.data?.color
        }
      })),
      edges: edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
        label: typeof e.label === 'string' ? e.label : '',
        data: { assumptionNote: String((e.data as any)?.assumptionNote || e.label || '') }
      }))
    };

    try {
      const res = await mealApiClient.saveProjectTocGraph(activeProject.id, payload);
      if (!res.success) {
        setSaveNotice({ type: 'error', text: res.error || 'Failed to save Theory of Change graph.' });
        return;
      }

      lastLoadedSignatureRef.current = `${activeProject.id}:graph:${JSON.stringify(payload)}`;
      onTocGraphSaved?.(activeProject.id, payload);

      // Also sync text summary into theories_of_change so PDF exports & legacy consumers remain accurate
      const summarizeType = (t: TocNodeType) =>
        nodes
          .filter((n) => n.data?.nodeType === t)
          .map((n) => n.data?.label?.trim())
          .filter(Boolean)
          .join('\n');

      const assumptionNodes = summarizeType('assumption');
      const edgeAssumptions = edges
        .map((e) => String((e.data as any)?.assumptionNote || e.label || '').trim())
        .filter(Boolean)
        .join('\n');
      const combinedAssumptions = [assumptionNodes, edgeAssumptions].filter(Boolean).join('\n');

      await onSaveFramework({
        ...(frameworkData || { projectId: activeProject.id, lastUpdated: '' }),
        projectId: activeProject.id,
        inputs: summarizeType('input'),
        activities: summarizeType('activity'),
        outputs: summarizeType('output'),
        outcomes: summarizeType('outcome'),
        impact: summarizeType('impact'),
        assumptions: combinedAssumptions,
        lastUpdated: new Date().toISOString()
      });

      setIsDirty(false);
      setSaveNotice({ type: 'success', text: 'Canvas saved to database.' });
    } catch (e: any) {
      setSaveNotice({ type: 'error', text: e?.message || 'Could not save Theory of Change canvas.' });
    } finally {
      setSaving(false);
    }
  };

  if (!activeProject) {
    return (
      <div className="p-8 bg-white border border-slate-200 rounded-lg text-center m-6">
        <p className="text-sm text-slate-600">Select a project first to open its Theory of Change canvas.</p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <LightBulbIcon className="w-5 h-5 text-slate-700" />
            <h2 className="text-lg font-semibold text-slate-900">Theory of Change Canvas</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Drag blocks freely, connect pathways between handles, and click any arrow to document assumptions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {saveNotice && (
            <span
              className={`text-xs font-medium px-2.5 py-1 rounded border ${
                saveNotice.type === 'success'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}
            >
              {saveNotice.text}
            </span>
          )}
          {canEdit && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<SparklesIcon className="w-3.5 h-3.5 text-indigo-600" />}
              onClick={() => setIsAiModalOpen(true)}
              disabled={typeof navigator !== 'undefined' && !navigator.onLine}
              title={
                typeof navigator !== 'undefined' && !navigator.onLine
                  ? 'Connect to internet to use AI Generator — manual editing works offline'
                  : 'Optional: generate a Theory of Change from your project description'
              }
              className="whitespace-nowrap shrink-0"
            >
              Generate from Project Description
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={handleAutoArrange} className="whitespace-nowrap shrink-0">
            Tidy Layout
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setIsHistoryOpen(true)} className="whitespace-nowrap shrink-0">
            History
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleSaveCanvas}
            disabled={saving || appIsLoading || !canEdit}
            className="whitespace-nowrap shrink-0"
          >
            {saving ? 'Saving...' : 'Save Canvas'}
          </Button>
        </div>
      </div>

      {/* Add Block Bar */}
      {canEdit && (
        <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-slate-600 shrink-0">Add Block:</label>
          <select
            value={newNodeType}
            onChange={(e) => setNewNodeType(e.target.value as TocNodeType)}
            className="border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-800 bg-white focus:outline-none focus:border-slate-500"
          >
            {(Object.keys(NODE_TYPE_META) as TocNodeType[]).map((key) => (
              <option key={key} value={key}>
                {NODE_TYPE_META[key].label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newNodeTitle}
            onChange={(e) => setNewNodeTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddNode();
              }
            }}
            placeholder="Block headline (e.g., Youth complete 8-week resilience group)..."
            className="flex-1 min-w-[220px] border border-slate-300 rounded px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
          />
          <Button size="sm" variant="primary" onClick={handleAddNode} leftIcon={<PlusIcon className="w-4 h-4" />} className="whitespace-nowrap shrink-0">
            Add Node
          </Button>
        </div>
      )}

      {/* Main Canvas + Inspector Split */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden h-[560px] relative">
          {nodes.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-10 pointer-events-none">
              <p className="text-sm font-medium text-slate-700">Your Theory of Change canvas is empty</p>
              <p className="text-xs text-slate-500 mt-1 max-w-md">
                Use the Add Block bar above to place Problems, Activities, Outputs, Outcomes, or Assumptions anywhere on the workspace, then connect them by dragging between handles.
              </p>
            </div>
          ) : null}
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => {
              setSelectedNodeId(node.id);
              setSelectedEdgeId(null);
            }}
            onEdgeClick={(_, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeId(null);
            }}
            onPaneClick={() => {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
            }}
            fitView
            nodesDraggable={canEdit}
            nodesConnectable={canEdit}
            elementsSelectable
          >
            <Background color="#e2e8f0" gap={20} />
            <Controls />
            <MiniMap nodeStrokeWidth={2} zoomable pannable />
          </ReactFlow>
        </div>

        {/* Right-Hand Inspector Panel */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between h-full min-h-[280px]">
          {selectedNode ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">Edit Block</h3>
                {canEdit && (
                  <button
                    onClick={deleteSelectedNode}
                    className="text-xs text-rose-600 hover:text-rose-800 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <DeleteIcon className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Node Type</label>
                <select
                  value={selectedNode.data?.nodeType || 'custom'}
                  disabled={!canEdit}
                  onChange={(e) => {
                    const nextType = e.target.value as TocNodeType;
                    updateSelectedNodeData({
                      nodeType: nextType,
                      color: NODE_TYPE_META[nextType].defaultColor
                    });
                  }}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  {(Object.keys(NODE_TYPE_META) as TocNodeType[]).map((key) => (
                    <option key={key} value={key}>
                      {NODE_TYPE_META[key].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={selectedNode.data?.label || ''}
                  onChange={(e) => updateSelectedNodeData({ label: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Description / Mechanism</label>
                <textarea
                  rows={4}
                  disabled={!canEdit}
                  value={selectedNode.data?.description || ''}
                  onChange={(e) => updateSelectedNodeData({ description: e.target.value })}
                  placeholder="Describe why or how this step works..."
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Accent Color</label>
                <div className="flex flex-wrap gap-1.5">
                  {NODE_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => updateSelectedNodeData({ color: c.value })}
                      title={c.label}
                      className={`w-6 h-6 rounded border cursor-pointer ${
                        selectedNode.data?.color === c.value ? 'ring-2 ring-slate-900 border-white' : 'border-slate-300'
                      }`}
                      style={{ backgroundColor: c.value }}
                    />
                  ))}
                </div>
              </div>
            </div>
          ) : selectedEdge ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">Causal Pathway</h3>
                {canEdit && (
                  <button
                    onClick={deleteSelectedEdge}
                    className="text-xs text-rose-600 hover:text-rose-800 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <DeleteIcon className="w-3.5 h-3.5" />
                    Remove Link
                  </button>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assumption / Link Note
                </label>
                <textarea
                  rows={4}
                  disabled={!canEdit}
                  value={String((selectedEdge.data as any)?.assumptionNote || selectedEdge.label || '')}
                  onChange={(e) => updateSelectedEdgeNote(e.target.value)}
                  placeholder="e.g., Assumes caregivers reinforce skills at home..."
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs text-slate-600">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 border-b border-slate-200 pb-2">
                Canvas Summary
              </h3>
              <div className="grid grid-cols-2 gap-2 tabular-nums">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Total Blocks</div>
                  <div className="text-lg font-semibold text-slate-900">{nodes.length}</div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Pathways</div>
                  <div className="text-lg font-semibold text-slate-900">{edges.length}</div>
                </div>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Click any block to edit its label, description, or color. Click any connecting line to annotate causal assumptions.
              </p>
            </div>
          )}
        </div>
      </div>

      <DocumentVersionHistoryDrawer
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        entityType="theory_of_change"
        entityId={frameworkData?.id || `toc_${activeProject.id}`}
        entityTitle={`${activeProject.name} — Theory of Change`}
        currentLiveSnapshot={frameworkData}
        canRestore={canEdit}
        onRestoreSnapshot={async (snap) => {
          await onSaveFramework({ ...snap, projectId: activeProject.id } as TheoryOfChangeFramework);
          return true;
        }}
      />

      <AiFrameworkGeneratorModal
        isOpen={isAiModalOpen}
        onClose={() => setIsAiModalOpen(false)}
        project={activeProject}
        focusMode="toc"
        onApplyDraft={handleApplyAiDraft}
      />
    </div>
  );
};

export default TheoryOfChangeVisualizer;
