import React, { useEffect, useState } from 'react';
import {
  DataPoint,
  FeatureViewType,
  Indicator,
  KoboConnection,
  Organisation,
  Project
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { exportRowsToSpreadsheet } from '../../utils/datasetAnalytics';
import Button from '../ui/Button';
import { ArchiveIcon, CodeBracketIcon, DownloadIcon, GlobeAltIcon } from '../../constants';

interface SystemToolsViewProps {
  mode: 'localization_settings' | 'backup_recovery_tools' | 'api_management';
  organisation: Organisation | null;
  activeProject: Project | null;
  projects: Project[];
  indicators: Indicator[];
  dataPoints: DataPoint[];
  onOrganisationUpdated: (org: Organisation) => void;
  onNavigateView: (view: FeatureViewType | null) => void;
}

const SystemToolsView: React.FC<SystemToolsViewProps> = ({
  mode,
  organisation,
  activeProject,
  projects,
  indicators,
  dataPoints,
  onOrganisationUpdated,
  onNavigateView
}) => {
  // Localization state
  const [orgName, setOrgName] = useState(organisation?.name || '');
  const [country, setCountry] = useState(organisation?.country || '');
  const [currency, setCurrency] = useState(organisation?.currency || 'USD');
  const [dateFormat, setDateFormat] = useState(organisation?.dateFormat || 'YYYY-MM-DD');
  const [sector, setSector] = useState(organisation?.sector || '');
  const [savingOrg, setSavingOrg] = useState(false);

  // API / Integration connections
  const [koboConnections, setKoboConnections] = useState<KoboConnection[]>([]);
  const [loadingKobo, setLoadingKobo] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    setOrgName(organisation?.name || '');
    setCountry(organisation?.country || '');
    setCurrency(organisation?.currency || 'USD');
    setDateFormat(organisation?.dateFormat || 'YYYY-MM-DD');
    setSector(organisation?.sector || '');
  }, [organisation]);

  useEffect(() => {
    if (mode !== 'api_management' || !organisation?.id) return;
    let active = true;
    setLoadingKobo(true);
    mealApiClient.getKoboConnections(organisation.id).then(res => {
      if (!active) return;
      if (res.success && res.data) {
        setKoboConnections(res.data);
      }
      setLoadingKobo(false);
    });
    return () => {
      active = false;
    };
  }, [mode, organisation?.id]);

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

  const handleDownloadJsonSnapshot = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      organisation: organisation ? { id: organisation.id, name: organisation.name, code: organisation.code, currency: organisation.currency } : null,
      activeProject,
      projects,
      indicators,
      dataPoints
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeProject?.name || organisation?.code || 'meal_workspace').replace(/[^a-z0-9]/gi, '_')}_backup.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setFeedback({ type: 'success', message: 'Downloaded workspace JSON snapshot.' });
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

  if (mode === 'localization_settings') {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-4">
        <div className="bg-white border border-neutral-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-3 border-b border-neutral-200 pb-3">
            <GlobeAltIcon className="w-6 h-6 text-primary" />
            <div>
              <h2 className="text-lg font-bold text-neutral-900">Organisation & Localization Settings</h2>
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
                    onChange={(e) => setOrgName(e.target.value)}
                    className="w-full border border-neutral-300 rounded px-3 py-2 text-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Country / Region</label>
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full border border-neutral-300 rounded px-3 py-2 text-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Default Currency</label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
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
                    onChange={(e) => setDateFormat(e.target.value)}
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
                    onChange={(e) => setSector(e.target.value)}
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
        <div className="bg-white border border-neutral-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center gap-3 border-b border-neutral-200 pb-3">
            <ArchiveIcon className="w-6 h-6 text-primary" />
            <div>
              <h2 className="text-lg font-bold text-neutral-900">Workspace Archive & Data Backup</h2>
              <p className="text-xs text-neutral-500">
                Download complete JSON archives or spreadsheet exports of your active project and indicator records.
              </p>
            </div>
          </div>

          {feedback && (
            <div className="px-3 py-2 rounded text-xs border bg-emerald-50 border-emerald-200 text-emerald-800">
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

          <div className="flex flex-wrap gap-2 pt-2">
            <Button size="sm" variant="primary" leftIcon={<DownloadIcon className="w-4 h-4" />} onClick={handleDownloadJsonSnapshot}>
              Download Full JSON Backup
            </Button>
            <Button size="sm" variant="secondary" onClick={handleDownloadIndicatorsExcel} disabled={indicators.length === 0}>
              Export Indicators (.xlsx)
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onNavigateView('export_data')}>
              Open Raw Data Exporter
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onNavigateView('pdf_studio')}>
              Generate Project Dossier PDF
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-4">
      <div className="bg-white border border-neutral-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 border-b border-neutral-200 pb-3">
          <div className="flex items-center gap-3">
            <CodeBracketIcon className="w-6 h-6 text-primary" />
            <div>
              <h2 className="text-lg font-bold text-neutral-900">API & External Integrations</h2>
              <p className="text-xs text-neutral-500">
                Inspect connected KoboToolbox endpoints and jump to live data import/export pipelines.
              </p>
            </div>
          </div>
          <Button size="sm" variant="primary" onClick={() => onNavigateView('kobo_integration')}>
            Configure KoboToolbox
          </Button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="p-3.5 rounded border border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-neutral-900">Tenant Scope ID</div>
              <div className="font-mono text-neutral-600 mt-0.5">{organisation?.id || 'Unassigned'}</div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => onNavigateView('datasets_workspace')}>
                Data Sheets (CSV/Excel)
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onNavigateView('audit_trail')}>
                Audit Trail
              </Button>
            </div>
          </div>

          <div>
            <h3 className="font-semibold text-neutral-800 mb-2">KoboToolbox Server Connections</h3>
            {loadingKobo ? (
              <p className="text-neutral-500">Loading connections...</p>
            ) : koboConnections.length === 0 ? (
              <div className="p-4 border border-neutral-200 rounded text-neutral-600">
                No external KoboToolbox connections configured yet. Use <strong>Configure KoboToolbox</strong> above if you sync field forms with KoboCollect.
              </div>
            ) : (
              <div className="divide-y divide-neutral-200 border border-neutral-200 rounded">
                {koboConnections.map(conn => (
                  <div key={conn.id} className="p-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-neutral-900">{conn.serverUrl}</div>
                      <div className="text-neutral-500 font-mono">
                        Type: {conn.serverType} · Account: {conn.accountUsername || 'Token Auth'}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold uppercase ${conn.status === 'connected' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                      {conn.status}
                    </span>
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
