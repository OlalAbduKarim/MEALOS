import React, { useCallback, useEffect, useState } from 'react';
import {
  DataPoint,
  FeatureViewType,
  Indicator,
  Organisation,
  Project,
  Questionnaire
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { fieldStudioService } from '../../services/fieldStudioService';
import { supabase } from '../../services/supabaseClient';
import { accessControl } from '../../services/authService';
import { exportRowsToSpreadsheet } from '../../utils/datasetAnalytics';
import Button from '../ui/Button';
import { ArchiveIcon, CodeBracketIcon, DownloadIcon, GlobeAltIcon, PlusIcon } from '../../constants';

interface SystemToolsViewProps {
  mode: 'localization_settings' | 'backup_recovery_tools' | 'api_management';
  organisation: Organisation | null;
  activeProject: Project | null;
  projects: Project[];
  indicators: Indicator[];
  dataPoints: DataPoint[];
  onOrganisationUpdated: (org: Organisation) => void;
  onWorkspaceRestored?: () => Promise<void> | void;
  onNavigateView: (view: FeatureViewType | null) => void;
}

interface WorkspaceBackupBundle {
  backupVersion: number;
  exportedAt: string;
  organisation: Partial<Organisation> | null;
  projects: Project[];
  indicators: Indicator[];
  dataPoints: DataPoint[];
  questionnaires?: Questionnaire[];
  theoriesOfChange?: any[];
  logFrames?: any[];
  resultsChains?: any[];
  risks?: any[];
  evaluations?: any[];
  successStories?: any[];
  lessonsLearned?: any[];
  geoSites?: any[];
}

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

interface WebhookRow {
  id: string;
  name: string;
  url: string;
  secret_hint: string | null;
  events: string[];
  active: boolean;
  last_status: number | null;
  last_error: string | null;
  last_triggered_at: string | null;
  created_at: string;
}

const WEBHOOK_EVENTS = [
  'submission.created',
  'submission.approved',
  'indicator.updated',
  'report.published',
  'risk.escalated'
];

const SystemToolsView: React.FC<SystemToolsViewProps> = ({
  mode,
  organisation,
  activeProject,
  projects,
  indicators,
  dataPoints,
  onOrganisationUpdated,
  onWorkspaceRestored,
  onNavigateView
}) => {
  // Localization state
  const [orgName, setOrgName] = useState(organisation?.name || '');
  const [country, setCountry] = useState(organisation?.country || '');
  const [currency, setCurrency] = useState(organisation?.currency || 'USD');
  const [dateFormat, setDateFormat] = useState(organisation?.dateFormat || 'YYYY-MM-DD');
  const [sector, setSector] = useState(organisation?.sector || '');
  const [savingOrg, setSavingOrg] = useState(false);

  // Backup / Restore state
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<WorkspaceBackupBundle | null>(null);
  const [restoreFilename, setRestoreFilename] = useState<string>('');
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreLog, setRestoreLog] = useState<string[]>([]);

  // API Keys & Webhooks state
  const [apiKeys, setApiKeys] = useState<ApiKeyRow[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRow[]>([]);
  const [loadingIntegrations, setLoadingIntegrations] = useState(false);
  const [v7Missing, setV7Missing] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [revealedSecretKey, setRevealedSecretKey] = useState<string | null>(null);
  const [creatingKey, setCreatingKey] = useState(false);

  const [newHookName, setNewHookName] = useState('');
  const [newHookUrl, setNewHookUrl] = useState('');
  const [newHookEvents, setNewHookEvents] = useState<string[]>(['submission.created', 'indicator.updated']);
  const [revealedHookSecret, setRevealedHookSecret] = useState<string | null>(null);
  const [creatingHook, setCreatingHook] = useState(false);
  const [testingHookId, setTestingHookId] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    setOrgName(organisation?.name || '');
    setCountry(organisation?.country || '');
    setCurrency(organisation?.currency || 'USD');
    setDateFormat(organisation?.dateFormat || 'YYYY-MM-DD');
    setSector(organisation?.sector || '');
  }, [organisation]);

  const getBearerToken = async (): Promise<string | null> => {
    if (!supabase) return null;
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  };

  const loadIntegrations = useCallback(async () => {
    if (mode !== 'api_management') return;
    const token = await getBearerToken();
    if (!token) return;

    setLoadingIntegrations(true);
    setV7Missing(false);
    try {
      const [keysResp, hooksResp] = await Promise.all([
        fetch('/api/integrations/keys', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/integrations/webhooks', { headers: { Authorization: `Bearer ${token}` } })
      ]);

      const keysJson = await keysResp.json().catch(() => ({}));
      const hooksJson = await hooksResp.json().catch(() => ({}));

      if (keysJson?.code === 'V7_MIGRATION_REQUIRED' || hooksJson?.code === 'V7_MIGRATION_REQUIRED') {
        setV7Missing(true);
        return;
      }

      if (keysResp.ok) setApiKeys(keysJson.keys || []);
      if (hooksResp.ok) setWebhooks(hooksJson.webhooks || []);
    } finally {
      setLoadingIntegrations(false);
    }
  }, [mode]);

  useEffect(() => {
    loadIntegrations();
  }, [loadIntegrations]);

  const handleSaveLocalization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organisation) return;
    setSavingOrg(true);
    setFeedback(null);
    const updated: Organisation = {
      ...organisation,
      name: orgName.trim() || organisation.name,
      country: country.trim() || organisation.country,
      currency: currency.trim() || 'USD',
      dateFormat: dateFormat.trim() || 'YYYY-MM-DD',
      sector: sector.trim() || organisation.sector
    };
    const res = await mealApiClient.saveOrganisation(updated);
    setSavingOrg(false);
    if (!res.success || !res.data) {
      setFeedback({ type: 'error', message: res.error || 'Failed to save organisation settings.' });
      return;
    }
    onOrganisationUpdated(res.data);
    setFeedback({ type: 'success', message: 'Organisation localization settings saved to Supabase.' });
  };

  const handleDownloadFullBackup = async () => {
    setIsExportingBackup(true);
    setFeedback(null);
    try {
      const allInds: Indicator[] = [];
      const allDps: DataPoint[] = [];
      const allQuestionnaires: Questionnaire[] = [];
      const tocs: any[] = [];
      const lfs: any[] = [];
      const rcs: any[] = [];
      const risks: any[] = [];
      const evals: any[] = [];
      const stories: any[] = [];
      const lessons: any[] = [];
      const sites: any[] = [];

      for (const proj of projects) {
        const [indRes, toc, lf, rc, rRes, eRes, sRes, lRes, gRes, qRes] = await Promise.all([
          mealApiClient.getIndicatorsPage({ projectId: proj.id, page: 1, pageSize: 200 }),
          mealApiClient.getTheoryOfChange(proj.id),
          mealApiClient.getLogFrame(proj.id),
          mealApiClient.getResultsChain(proj.id),
          mealApiClient.getRiskItems(proj.id),
          mealApiClient.getEvaluations(proj.id),
          mealApiClient.getSuccessStories(proj.id),
          mealApiClient.getLessonsLearned(proj.id),
          mealApiClient.getGeoSites(proj.id),
          fieldStudioService.listQuestionnaires(proj.id)
        ]);

        const projInds = indRes.data?.items || [];
        allInds.push(...projInds);
        if (projInds.length > 0) {
          const dpRes = await mealApiClient.getDataPointsPage({
            projectId: proj.id,
            indicatorIds: projInds.map(i => i.id),
            page: 1,
            pageSize: 1000
          });
          if (dpRes.data?.items) allDps.push(...dpRes.data.items);
        }

        if (toc) tocs.push(toc);
        if (lf) lfs.push(lf);
        if (rc) rcs.push(rc);
        if (rRes.success && rRes.data) risks.push(...rRes.data);
        if (eRes.success && eRes.data) evals.push(...eRes.data);
        if (sRes.success && sRes.data) stories.push(...sRes.data);
        if (lRes.success && lRes.data) lessons.push(...lRes.data);
        if (gRes.success && gRes.data) sites.push(...gRes.data);
        if (qRes.success && qRes.data) allQuestionnaires.push(...qRes.data);
      }

      const payload: WorkspaceBackupBundle = {
        backupVersion: 2,
        exportedAt: new Date().toISOString(),
        organisation: organisation
          ? {
              id: organisation.id,
              name: organisation.name,
              code: organisation.code,
              sector: organisation.sector,
              country: organisation.country,
              currency: organisation.currency,
              dateFormat: organisation.dateFormat
            }
          : null,
        projects,
        indicators: allInds.length > 0 ? allInds : indicators,
        dataPoints: allDps.length > 0 ? allDps : dataPoints,
        questionnaires: allQuestionnaires,
        theoriesOfChange: tocs,
        logFrames: lfs,
        resultsChains: rcs,
        risks,
        evaluations: evals,
        successStories: stories,
        lessonsLearned: lessons,
        geoSites: sites
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(organisation?.code || activeProject?.name || 'mealos_workspace').replace(/[^a-z0-9]/gi, '_')}_full_backup.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setFeedback({
        type: 'success',
        message: `Exported complete workspace backup (${payload.projects.length} project(s), ${payload.indicators.length} indicator(s), ${payload.dataPoints.length} data point(s)).`
      });
    } finally {
      setIsExportingBackup(false);
    }
  };

  const handleSelectBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    setRestoreLog([]);
    setRestoreFilename(file.name);

    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || ''));
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.projects)) {
          setPendingRestore(null);
          setFeedback({
            type: 'error',
            message: 'Invalid backup file: expected a Mealos Analytica JSON snapshot containing a projects array.'
          });
          return;
        }
        setPendingRestore(parsed as WorkspaceBackupBundle);
      } catch {
        setPendingRestore(null);
        setFeedback({ type: 'error', message: 'Could not parse JSON backup file.' });
      }
    };
    reader.readAsText(file);
  };

  const handleExecuteRestore = async () => {
    if (!pendingRestore || !organisation?.id) return;
    setIsRestoring(true);
    setFeedback(null);
    const logs: string[] = [];

    try {
      const targetOrgId = organisation.id;
      let projOk = 0;
      let indOk = 0;
      let dpOk = 0;
      let qOk = 0;
      let extraOk = 0;

      for (const proj of pendingRestore.projects || []) {
        const res = await mealApiClient.saveProject({
          ...proj,
          organisationId: targetOrgId
        });
        if (res.success) projOk++;
        else logs.push(`Project "${proj.name}": ${res.error}`);
      }

      for (const ind of pendingRestore.indicators || []) {
        const res = await mealApiClient.saveIndicator(ind);
        if (res.success) indOk++;
        else logs.push(`Indicator "${ind.name}": ${res.error}`);
      }

      for (const dp of pendingRestore.dataPoints || []) {
        const res = await mealApiClient.saveDataPoint(dp);
        if (res.success) dpOk++;
        else logs.push(`Data point ${dp.id}: ${res.error}`);
      }

      for (const q of pendingRestore.questionnaires || []) {
        const res = await fieldStudioService.saveQuestionnaire(q);
        if (res.success) qOk++;
        else logs.push(`Questionnaire "${q.title}": ${res.error}`);
      }

      for (const toc of pendingRestore.theoriesOfChange || []) {
        const res = await mealApiClient.saveTheoryOfChange(toc);
        if (res) extraOk++;
      }
      for (const lf of pendingRestore.logFrames || []) {
        const res = await mealApiClient.saveLogFrame(lf);
        if (res) extraOk++;
      }
      for (const rc of pendingRestore.resultsChains || []) {
        const res = await mealApiClient.saveResultsChain(rc);
        if (res) extraOk++;
      }
      for (const r of pendingRestore.risks || []) {
        const res = await mealApiClient.saveRiskItem(r);
        if (res.success) extraOk++;
      }
      for (const ev of pendingRestore.evaluations || []) {
        const res = await mealApiClient.saveEvaluation(ev);
        if (res.success) extraOk++;
      }
      for (const st of pendingRestore.successStories || []) {
        const res = await mealApiClient.saveSuccessStory(st);
        if (res.success) extraOk++;
      }
      for (const ls of pendingRestore.lessonsLearned || []) {
        const res = await mealApiClient.saveLessonLearned(ls);
        if (res.success) extraOk++;
      }
      for (const site of pendingRestore.geoSites || []) {
        const res = await mealApiClient.saveGeoSite(site);
        if (res.success) extraOk++;
      }

      const cu = accessControl.getCurrentUser();
      await mealApiClient.logAudit({
        organisationId: targetOrgId,
        actorName: cu.name,
        actorRole: cu.role,
        action: 'Workspace Backup Restored',
        entityType: 'Organisation',
        entityId: targetOrgId,
        details: `Restored ${projOk} projects, ${indOk} indicators, ${dpOk} data points, ${qOk} questionnaires, ${extraOk} supporting records from ${restoreFilename}`
      });

      mealApiClient.clearCache();
      if (onWorkspaceRestored) {
        await onWorkspaceRestored();
      }

      setRestoreLog(logs);
      setPendingRestore(null);
      setFeedback({
        type: logs.length > 0 ? 'error' : 'success',
        message: `Restore completed: ${projOk} project(s), ${indOk} indicator(s), ${dpOk} data point(s), ${qOk} questionnaire(s), and ${extraOk} framework/learning record(s) upserted into Supabase.`
      });
    } finally {
      setIsRestoring(false);
    }
  };

  const handleDownloadIndicatorsExcel = () => {
    const rows = indicators.map(ind => ({
      Code: ind.code || '',
      Indicator: ind.name,
      Level: ind.frameworkLevel || '',
      Unit: ind.unit || ind.unitOfMeasure,
      Baseline: ind.baselineValue ?? '',
      Target: ind.targetValue,
      Frequency: ind.frequency || '',
      Responsible: ind.responsibleOfficer || ''
    }));
    exportRowsToSpreadsheet(
      `${(activeProject?.name || 'organisation').replace(/[^a-z0-9]/gi, '_')}_indicators_backup`,
      rows,
      'xlsx',
      'Indicators'
    );
    setFeedback({ type: 'success', message: 'Exported indicators backup (.xlsx).' });
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    const token = await getBearerToken();
    if (!token) return;
    setCreatingKey(true);
    setFeedback(null);
    setRevealedSecretKey(null);
    try {
      const resp = await fetch('/api/integrations/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: newKeyName.trim(),
          scopes: ['read:projects', 'read:indicators']
        })
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setFeedback({ type: 'error', message: json?.error || 'Failed to generate API key.' });
        return;
      }
      setRevealedSecretKey(json.secretKey);
      setNewKeyName('');
      await loadIntegrations();
      setFeedback({ type: 'success', message: 'Generated new API key. Copy it now—it will not be shown again.' });
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (id: string) => {
    const token = await getBearerToken();
    if (!token) return;
    const resp = await fetch(`/api/integrations/keys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    if (resp.ok) {
      await loadIntegrations();
      setFeedback({ type: 'success', message: 'API key revoked.' });
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHookName.trim() || !newHookUrl.trim()) return;
    const token = await getBearerToken();
    if (!token) return;
    setCreatingHook(true);
    setFeedback(null);
    setRevealedHookSecret(null);
    try {
      const resp = await fetch('/api/integrations/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: newHookName.trim(),
          url: newHookUrl.trim(),
          events: newHookEvents
        })
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setFeedback({ type: 'error', message: json?.error || 'Failed to register webhook.' });
        return;
      }
      setRevealedHookSecret(json.signingSecret);
      setNewHookName('');
      setNewHookUrl('');
      await loadIntegrations();
      setFeedback({ type: 'success', message: 'Webhook endpoint registered.' });
    } finally {
      setCreatingHook(false);
    }
  };

  const handleTestWebhook = async (id: string) => {
    const token = await getBearerToken();
    if (!token) return;
    setTestingHookId(id);
    setFeedback(null);
    try {
      const resp = await fetch(`/api/integrations/webhooks/${encodeURIComponent(id)}/test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      const json = await resp.json().catch(() => ({}));
      await loadIntegrations();
      setFeedback({
        type: json.delivered ? 'success' : 'error',
        message: json.delivered
          ? `Test webhook delivered successfully (HTTP ${json.statusCode}).`
          : `Test webhook failed: ${json.error || `HTTP ${json.statusCode || 'error'}`}`
      });
    } finally {
      setTestingHookId(null);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    const token = await getBearerToken();
    if (!token) return;
    const resp = await fetch(`/api/integrations/webhooks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    if (resp.ok) {
      await loadIntegrations();
      setFeedback({ type: 'success', message: 'Webhook removed.' });
    }
  };

  if (mode === 'localization_settings') {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">
        <div className="bg-white border border-neutral-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-3 border-b border-neutral-200 pb-3">
            <GlobeAltIcon className="w-6 h-6 text-primary" />
            <div>
              <h2 className="text-lg font-bold text-neutral-900">Organisation &amp; Localization Settings</h2>
              <p className="text-xs text-neutral-500">
                Configure institutional currency, date format, and sector metadata stored in your organisation profile.
              </p>
            </div>
          </div>

          {feedback && (
            <div className={`px-3 py-2 rounded text-xs border ${feedback.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
              {feedback.message}
            </div>
          )}

          {!organisation ? (
            <p className="text-xs text-neutral-500">No organisation profile loaded.</p>
          ) : (
            <form onSubmit={handleSaveLocalization} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Organisation Name</label>
                  <input
                    type="text"
                    required
                    value={orgName}
                    onChange={e => setOrgName(e.target.value)}
                    className="w-full border border-neutral-300 rounded px-3 py-2 text-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Country / Region</label>
                  <input
                    type="text"
                    value={country}
                    onChange={e => setCountry(e.target.value)}
                    className="w-full border border-neutral-300 rounded px-3 py-2 text-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Default Currency</label>
                  <select
                    value={currency}
                    onChange={e => setCurrency(e.target.value)}
                    className="w-full border border-neutral-300 rounded px-3 py-2 bg-white text-neutral-900"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="KES">KES (KSh)</option>
                    <option value="UGX">UGX (USh)</option>
                    <option value="TZS">TZS</option>
                    <option value="NGN">NGN</option>
                    <option value="INR">INR</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Standard Date Format</label>
                  <select
                    value={dateFormat}
                    onChange={e => setDateFormat(e.target.value)}
                    className="w-full border border-neutral-300 rounded px-3 py-2 bg-white text-neutral-900"
                  >
                    <option value="YYYY-MM-DD">ISO (YYYY-MM-DD)</option>
                    <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                    <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-neutral-700 mb-1">Primary Sector</label>
                  <input
                    type="text"
                    value={sector}
                    onChange={e => setSector(e.target.value)}
                    className="w-full border border-neutral-300 rounded px-3 py-2 text-neutral-900"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <Button type="submit" size="sm" variant="primary" disabled={savingOrg}>
                  {savingOrg ? 'Saving...' : 'Save Settings'}
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'backup_recovery_tools') {
    return (
      <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-4">
        <div className="bg-white border border-neutral-200 rounded-lg p-5 space-y-5">
          <div className="flex items-center gap-3 border-b border-neutral-200 pb-3">
            <ArchiveIcon className="w-6 h-6 text-primary" />
            <div>
              <h2 className="text-lg font-bold text-neutral-900">Workspace Backup &amp; Recovery</h2>
              <p className="text-xs text-neutral-500">
                Download complete JSON workspace archives or restore projects, indicators, frameworks, and questionnaires back into Supabase.
              </p>
            </div>
          </div>

          {feedback && (
            <div className={`px-3 py-2 rounded text-xs border ${feedback.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
              {feedback.message}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3.5 bg-neutral-50 border border-neutral-200 rounded">
              <div className="text-neutral-500">Organisation Projects</div>
              <div className="text-xl font-bold font-mono text-neutral-900 mt-1">{projects.length}</div>
            </div>
            <div className="p-3.5 bg-neutral-50 border border-neutral-200 rounded">
              <div className="text-neutral-500">Active Project Indicators</div>
              <div className="text-xl font-bold font-mono text-neutral-900 mt-1">{indicators.length}</div>
            </div>
            <div className="p-3.5 bg-neutral-50 border border-neutral-200 rounded">
              <div className="text-neutral-500">Loaded Observations</div>
              <div className="text-xl font-bold font-mono text-neutral-900 mt-1">{dataPoints.length}</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              leftIcon={<DownloadIcon className="w-4 h-4" />}
              disabled={isExportingBackup}
              onClick={handleDownloadFullBackup}
            >
              {isExportingBackup ? 'Building Full Backup...' : 'Download Full Workspace Backup (.json)'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={handleDownloadIndicatorsExcel}
              disabled={indicators.length === 0}
            >
              Export Indicators (.xlsx)
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onNavigateView('pdf_studio')}>
              Generate Project Dossier PDF
            </Button>
          </div>

          {/* Restore Section */}
          <div className="border-t border-neutral-200 pt-5 space-y-3">
            <h3 className="text-sm font-bold text-neutral-900">Restore From JSON Backup File</h3>
            <p className="text-xs text-neutral-500">
              Select a previously exported <span className="font-mono">.json</span> workspace backup to merge/upsert records into your active organisation.
            </p>

            <input
              type="file"
              accept="application/json,.json"
              onChange={handleSelectBackupFile}
              className="block w-full text-xs text-neutral-700 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-primary-50 file:text-primary hover:file:bg-primary-100 cursor-pointer"
            />

            {pendingRestore && (
              <div className="p-4 rounded-lg border border-blue-200 bg-blue-50/70 space-y-3 text-xs">
                <div className="font-bold text-neutral-900">
                  Backup Ready to Restore: <span className="font-mono">{restoreFilename}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="bg-white p-2 rounded border border-blue-100">
                    <span className="text-neutral-500 block">Projects</span>
                    <strong className="text-sm font-mono">{pendingRestore.projects?.length || 0}</strong>
                  </div>
                  <div className="bg-white p-2 rounded border border-blue-100">
                    <span className="text-neutral-500 block">Indicators</span>
                    <strong className="text-sm font-mono">{pendingRestore.indicators?.length || 0}</strong>
                  </div>
                  <div className="bg-white p-2 rounded border border-blue-100">
                    <span className="text-neutral-500 block">Data Points</span>
                    <strong className="text-sm font-mono">{pendingRestore.dataPoints?.length || 0}</strong>
                  </div>
                  <div className="bg-white p-2 rounded border border-blue-100">
                    <span className="text-neutral-500 block">Questionnaires</span>
                    <strong className="text-sm font-mono">{pendingRestore.questionnaires?.length || 0}</strong>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isRestoring}
                    onClick={() => setPendingRestore(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={isRestoring}
                    onClick={handleExecuteRestore}
                  >
                    {isRestoring ? 'Restoring to Supabase...' : 'Restore Workspace Now'}
                  </Button>
                </div>
              </div>
            )}

            {restoreLog.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-900 space-y-1 max-h-40 overflow-y-auto">
                <div className="font-bold">Restore Warnings ({restoreLog.length}):</div>
                {restoreLog.map((line, idx) => (
                  <div key={idx} className="font-mono">
                    {line}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // API & Webhook Management Mode
  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
      <div className="bg-white border border-neutral-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-3">
          <div className="flex items-center gap-3">
            <CodeBracketIcon className="w-6 h-6 text-primary" />
            <div>
              <h2 className="text-lg font-bold text-neutral-900">API Keys, Webhooks &amp; Integrations</h2>
              <p className="text-xs text-neutral-500">
                Manage REST API keys, configure outbound event webhooks, and test integration endpoints for{' '}
                <strong>{organisation?.name || 'your workspace'}</strong>.
              </p>
            </div>
          </div>
          <div className="text-right text-[11px]">
            <span className="text-neutral-500 block">Tenant Scope ID</span>
            <code className="font-mono font-bold text-neutral-800">{organisation?.id || 'Unassigned'}</code>
          </div>
        </div>

        {feedback && (
          <div className={`px-3 py-2 rounded text-xs border ${feedback.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
            {feedback.message}
          </div>
        )}

        {v7Missing && (
          <div className="p-4 bg-amber-50 border border-amber-300 rounded-lg text-xs text-amber-950 space-y-1">
            <div className="font-bold">Database Migration Required (v7 Integrations)</div>
            <p>
              Run <span className="font-mono font-semibold">supabase_migrations_v7_integrations.sql</span> once in your Supabase SQL Editor to create the{' '}
              <span className="font-mono">api_keys</span> and <span className="font-mono">webhook_endpoints</span> tables.
            </p>
          </div>
        )}

        {/* REST API Reference */}
        <div className="p-3.5 rounded border border-neutral-200 bg-neutral-50 text-xs space-y-1.5">
          <div className="font-bold text-neutral-900">Available Read-Only REST API Endpoints</div>
          <div className="font-mono text-[11px] text-neutral-700 space-y-1">
            <div>GET {originUrl}/api/v1/projects <span className="text-neutral-500">(Header: X-API-Key or Authorization: Bearer)</span></div>
            <div>GET {originUrl}/api/v1/indicators?projectId=&lt;id&gt;</div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* API KEYS SECTION */}
          <div className="border border-neutral-200 rounded-lg p-4 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-neutral-900">Organisation API Keys</h3>
              <p className="text-[11px] text-neutral-500">Keys are stored as SHA-256 hashes; raw tokens are revealed only once upon creation.</p>
            </div>

            {revealedSecretKey && (
              <div className="p-3 bg-emerald-50 border border-emerald-300 rounded text-xs space-y-1">
                <div className="font-bold text-emerald-900">Copy Your New API Key Now:</div>
                <div className="font-mono bg-white p-2 rounded border border-emerald-200 break-all select-all">
                  {revealedSecretKey}
                </div>
              </div>
            )}

            <form onSubmit={handleCreateApiKey} className="flex gap-2">
              <input
                type="text"
                required
                value={newKeyName}
                onChange={e => setNewKeyName(e.target.value)}
                placeholder="Key label (e.g. PowerBI Connector)"
                className="flex-1 px-3 py-1.5 border border-neutral-300 rounded text-xs"
              />
              <Button type="submit" size="sm" disabled={creatingKey || v7Missing} leftIcon={<PlusIcon className="w-3.5 h-3.5" />}>
                {creatingKey ? 'Generating...' : 'Generate Key'}
              </Button>
            </form>

            {loadingIntegrations ? (
              <p className="text-xs text-neutral-400">Loading API keys...</p>
            ) : apiKeys.length === 0 ? (
              <p className="text-xs text-neutral-500 italic">No API keys created yet.</p>
            ) : (
              <div className="divide-y divide-neutral-100 border border-neutral-200 rounded">
                {apiKeys.map(k => (
                  <div key={k.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-neutral-900">
                        {k.name}{' '}
                        {k.revoked_at && (
                          <span className="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-rose-100 text-rose-700">
                            Revoked
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-500">
                        {k.key_prefix}•••••••• · Created {new Date(k.created_at).toLocaleDateString()}
                      </div>
                    </div>
                    {!k.revoked_at && (
                      <button
                        type="button"
                        onClick={() => handleRevokeKey(k.id)}
                        className="text-rose-600 hover:text-rose-800 font-semibold cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* WEBHOOKS SECTION */}
          <div className="border border-neutral-200 rounded-lg p-4 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-neutral-900">Outbound Webhooks</h3>
              <p className="text-[11px] text-neutral-500">Deliver real-time HTTPS JSON payloads to external dashboards or automation flows.</p>
            </div>

            {revealedHookSecret && (
              <div className="p-3 bg-emerald-50 border border-emerald-300 rounded text-xs space-y-1">
                <div className="font-bold text-emerald-900">Webhook Signing Secret (Copy Once):</div>
                <div className="font-mono bg-white p-2 rounded border border-emerald-200 break-all select-all">
                  {revealedHookSecret}
                </div>
              </div>
            )}

            <form onSubmit={handleCreateWebhook} className="space-y-2 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={newHookName}
                  onChange={e => setNewHookName(e.target.value)}
                  placeholder="Webhook name"
                  className="px-3 py-1.5 border border-neutral-300 rounded"
                />
                <input
                  type="url"
                  required
                  value={newHookUrl}
                  onChange={e => setNewHookUrl(e.target.value)}
                  placeholder="https://example.org/webhook"
                  className="px-3 py-1.5 border border-neutral-300 rounded font-mono"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {WEBHOOK_EVENTS.map(ev => (
                  <label key={ev} className="inline-flex items-center gap-1 text-[11px] text-neutral-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newHookEvents.includes(ev)}
                      onChange={e =>
                        setNewHookEvents(prev =>
                          e.target.checked ? [...prev, ev] : prev.filter(item => item !== ev)
                        )
                      }
                    />
                    <span className="font-mono">{ev}</span>
                  </label>
                ))}
              </div>
              <Button type="submit" size="sm" disabled={creatingHook || v7Missing} leftIcon={<PlusIcon className="w-3.5 h-3.5" />}>
                {creatingHook ? 'Registering...' : 'Add Webhook Endpoint'}
              </Button>
            </form>

            {webhooks.length === 0 ? (
              <p className="text-xs text-neutral-500 italic">No webhook endpoints registered yet.</p>
            ) : (
              <div className="divide-y divide-neutral-100 border border-neutral-200 rounded">
                {webhooks.map(w => (
                  <div key={w.id} className="p-2.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-neutral-900">{w.name}</span>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={testingHookId === w.id}
                          onClick={() => handleTestWebhook(w.id)}
                        >
                          {testingHookId === w.id ? 'Testing...' : 'Send Test'}
                        </Button>
                        <button
                          type="button"
                          onClick={() => handleDeleteWebhook(w.id)}
                          className="text-rose-600 hover:text-rose-800 font-semibold cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <div className="font-mono text-[11px] text-neutral-600 truncate">{w.url}</div>
                    <div className="text-[10px] text-neutral-500">
                      Events: {w.events.join(', ')}
                      {w.last_triggered_at && (
                        <> · Last check: {w.last_status ? `HTTP ${w.last_status}` : w.last_error || 'Failed'}</>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SystemToolsView;
