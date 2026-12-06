import React, { useState, useEffect, useCallback } from 'react';
import {
  Organisation,
  Project,
  KoboConnection,
  KoboProjectLink,
  KoboFormLink,
  KoboSyncLog,
  KoboServerType,
  CollectionForm,
  FeatureViewType
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import { koboClient, KoboRemoteAssetSummary } from '../../services/koboClient';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { GlobeAltIcon, ShieldCheckIcon } from '../../constants';

interface KoboIntegrationViewProps {
  organisation: Organisation | null;
  projects: Project[];
  activeProject: Project | null;
  onSelectProject: (projectId: string) => void;
  onNavigateView: (view: FeatureViewType) => void;
}

export const KoboIntegrationView: React.FC<KoboIntegrationViewProps> = ({
  organisation,
  projects,
  activeProject,
  onSelectProject,
  onNavigateView
}) => {
  const [subTab, setSubTab] = useState<'settings' | 'projects' | 'kobocollect' | 'sync'>('settings');
  const [connections, setConnections] = useState<KoboConnection[]>([]);
  const [projectLinks, setProjectLinks] = useState<KoboProjectLink[]>([]);
  const [formLinks, setFormLinks] = useState<KoboFormLink[]>([]);
  const [syncLogs, setSyncLogs] = useState<KoboSyncLog[]>([]);
  const [forms, setForms] = useState<CollectionForm[]>([]);
  const [remoteAssets, setRemoteAssets] = useState<KoboRemoteAssetSummary[]>([]);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Settings form state (apiToken is cleared immediately after sending to backend)
  const [serverType, setServerType] = useState<KoboServerType>('global');
  const [customUrl, setCustomUrl] = useState('https://');
  const [apiTokenInput, setApiTokenInput] = useState('');
  const [isMutating, setIsMutating] = useState(false);

  // Project management state
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>('');
  const [targetMealProjectId, setTargetMealProjectId] = useState<string>(
    activeProject?.id || projects[0]?.id || ''
  );
  const [newKoboProjectName, setNewKoboProjectName] = useState('');
  const [selectedRemoteUid, setSelectedRemoteUid] = useState('');

  const role = accessControl.getCurrentRole();
  const isAdmin = role === 'org_admin' || role === 'platform_admin';
  const canOperate = isAdmin || role === 'meal_officer' || role === 'project_manager';

  useEffect(() => {
    if (activeProject?.id) {
      setTargetMealProjectId(activeProject.id);
    } else if (!targetMealProjectId && projects.length > 0) {
      setTargetMealProjectId(projects[0].id);
    }
  }, [activeProject?.id, projects, targetMealProjectId]);

  const loadKoboData = useCallback(async () => {
    if (!organisation?.id) return;
    setIsLoading(true);
    setError(null);
    try {
      const [connRes, projLinkRes, formLinkRes, logRes, formRes] = await Promise.all([
        mealApiClient.getKoboConnections(organisation.id),
        mealApiClient.getKoboProjectLinks(organisation.id),
        mealApiClient.getKoboFormLinks({ organisationId: organisation.id }),
        mealApiClient.getKoboSyncLogs(organisation.id),
        targetMealProjectId
          ? mealApiClient.getCollectionForms(targetMealProjectId)
          : Promise.resolve({ success: true, data: [] as CollectionForm[] })
      ]);

      if (!connRes.success && connRes.error) {
        setError(connRes.error);
      }

      const loadedConns = connRes.data || [];
      setConnections(loadedConns);
      if (!selectedConnectionId && loadedConns.length > 0) {
        const connected = loadedConns.find(c => c.status === 'connected') || loadedConns[0];
        setSelectedConnectionId(connected.id);
      }
      setProjectLinks(projLinkRes.data || []);
      setFormLinks(formLinkRes.data || []);
      setSyncLogs(logRes.data || []);
      setForms(formRes.data || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load KoboToolbox integration metadata.');
    } finally {
      setIsLoading(false);
    }
  }, [organisation?.id, targetMealProjectId, selectedConnectionId]);

  useEffect(() => {
    loadKoboData();
  }, [loadKoboData]);

  const activeConnection =
    connections.find(c => c.id === selectedConnectionId) ||
    connections.find(c => c.status === 'connected') ||
    connections[0] ||
    null;

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organisation?.id) return;
    setError(null);
    setNotice(null);
    setIsMutating(true);
    try {
      const res = await koboClient.connectAccount({
        organisationId: organisation.id,
        serverType,
        serverUrl: serverType === 'custom' ? customUrl.trim() : undefined,
        apiToken: apiTokenInput.trim()
      });
      setApiTokenInput(''); // Immediately clear sensitive token from React state
      if (!res.success) {
        setError(res.error || 'Failed to connect KoboToolbox account.');
      } else {
        setNotice(`Connected to ${res.data?.serverUrl} (${res.data?.accountUsername || 'verified account'}).`);
        if (res.data?.id) setSelectedConnectionId(res.data.id);
        await loadKoboData();
      }
    } finally {
      setIsMutating(false);
    }
  };

  const handleTestConnection = async (connectionId: string) => {
    setError(null);
    setNotice(null);
    setIsMutating(true);
    try {
      const res = await koboClient.testConnection(connectionId);
      if (!res.success) {
        setError(res.error || 'Connection test failed.');
      } else {
        setNotice(`Connection verified (${res.data?.accountUsername || res.data?.serverUrl}).`);
      }
      await loadKoboData();
    } finally {
      setIsMutating(false);
    }
  };

  const handleDisconnect = async (connectionId: string) => {
    setError(null);
    setNotice(null);
    setIsMutating(true);
    try {
      const res = await koboClient.disconnectConnection(connectionId);
      if (!res.success) {
        setError(res.error || 'Failed to disconnect.');
      } else {
        setNotice('KoboToolbox credentials removed from server vault and integration disconnected.');
        setRemoteAssets([]);
      }
      await loadKoboData();
    } finally {
      setIsMutating(false);
    }
  };

  const handleFetchRemoteProjects = async () => {
    if (!activeConnection) return;
    setError(null);
    setIsMutating(true);
    try {
      const res = await koboClient.listRemoteProjects(activeConnection.id);
      if (!res.success) {
        setError(res.error || 'Unable to list projects from KoboToolbox.');
      } else {
        setRemoteAssets(res.data || []);
        setNotice(`Retrieved ${(res.data || []).length} survey projects from ${activeConnection.serverUrl}.`);
      }
    } finally {
      setIsMutating(false);
    }
  };

  const handleAssociateRemoteProject = async (uid: string) => {
    if (!activeConnection || !targetMealProjectId || !uid) return;
    setError(null);
    setNotice(null);
    setIsMutating(true);
    try {
      const res = await koboClient.associateRemoteProject({
        connectionId: activeConnection.id,
        projectId: targetMealProjectId,
        koboAssetUid: uid
      });
      if (!res.success) {
        setError(res.error || 'Failed to link Kobo project.');
      } else {
        setNotice(`Associated Kobo project (${uid}) with MEAL Insights OS project.`);
        await loadKoboData();
      }
    } finally {
      setIsMutating(false);
    }
  };

  const handleCreateRemoteProject = async () => {
    if (!activeConnection || !targetMealProjectId || !newKoboProjectName.trim()) return;
    setError(null);
    setNotice(null);
    setIsMutating(true);
    try {
      const res = await koboClient.createRemoteProject({
        connectionId: activeConnection.id,
        projectId: targetMealProjectId,
        name: newKoboProjectName.trim()
      });
      if (!res.success) {
        setError(res.error || 'Failed to create Kobo project.');
      } else {
        setNewKoboProjectName('');
        setNotice('Created survey project on KoboToolbox and linked to MEAL project.');
        await loadKoboData();
        await handleFetchRemoteProjects();
      }
    } finally {
      setIsMutating(false);
    }
  };

  const handleManualSync = async (formLinkId: string) => {
    setError(null);
    setNotice(null);
    setIsMutating(true);
    try {
      const res = await koboClient.pullSubmissions({ formLinkId, syncMode: 'manual' });
      if (!res.success) {
        setError(res.error || 'Kobo submission sync failed.');
      } else {
        const log = res.data;
        setNotice(
          `Sync completed: ${log?.recordsFetched ?? 0} fetched, ${log?.recordsInserted ?? 0} new queued for verification, ${log?.recordsSkippedDuplicate ?? 0} duplicates skipped, ${log?.conflictsDetected ?? 0} conflicts detected.`
        );
        await loadKoboData();
      }
    } finally {
      setIsMutating(false);
    }
  };

  const handleUpdateSchedule = async (fl: KoboFormLink, intervalMinutes: number) => {
    setError(null);
    setNotice(null);
    setIsMutating(true);
    try {
      const res = await koboClient.updateSyncSchedule({
        formLinkId: fl.id,
        syncEnabled: intervalMinutes > 0,
        autoSyncIntervalMinutes: intervalMinutes
      });
      if (!res.success) {
        setError(res.error || 'Failed to update auto-sync schedule.');
      } else {
        setNotice(
          intervalMinutes > 0
            ? `Scheduled automatic submission sync every ${intervalMinutes} minutes.`
            : 'Automatic background polling disabled (manual / webhook sync only).'
        );
        await loadKoboData();
      }
    } finally {
      setIsMutating(false);
    }
  };

  const handleRegisterWebhook = async (fl: KoboFormLink) => {
    setError(null);
    setNotice(null);
    setIsMutating(true);
    try {
      const res = await koboClient.registerWebhook({
        formLinkId: fl.id,
        webhookBaseUrl: window.location.origin
      });
      if (!res.success) {
        setError(res.error || 'Failed to register Kobo REST webhook.');
      } else {
        setNotice('Registered KoboToolbox REST Service webhook for real-time incoming submissions.');
        await loadKoboData();
      }
    } finally {
      setIsMutating(false);
    }
  };

  if (!organisation) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <Card className="p-8 text-center">
          <p className="text-xs text-neutral-600">Select or sign into an organisation to manage KoboToolbox integrations.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {/* Header */}
      <div className="bg-white border border-neutral-200 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <GlobeAltIcon className="w-5 h-5 text-sky-700" />
            <h1 className="text-lg font-bold text-neutral-900">KoboToolbox &amp; KoboCollect Integration</h1>
          </div>
          <p className="text-xs text-neutral-500 mt-0.5">
            Secure server-side integration for {organisation.name}. API tokens are encrypted and stored strictly on the backend.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeConnection && (
            <span
              className={`px-2.5 py-1 rounded text-xs font-semibold border ${
                activeConnection.status === 'connected'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : activeConnection.status === 'error'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : 'bg-neutral-100 text-neutral-600 border-neutral-200'
              }`}
            >
              Status: {activeConnection.status.toUpperCase()}
              {activeConnection.accountUsername ? ` (${activeConnection.accountUsername})` : ''}
            </span>
          )}
          <Button size="sm" variant="secondary" onClick={loadKoboData} disabled={isLoading || isMutating}>
            Refresh
          </Button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap border-b border-neutral-200 bg-white px-3 rounded-t-md">
        {[
          { id: 'settings', label: 'A. Server Settings & Credentials' },
          { id: 'projects', label: 'B. Kobo Projects' },
          { id: 'kobocollect', label: 'E. KoboCollect Support' },
          { id: 'sync', label: 'F. Submission Sync Logs' }
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as any)}
            className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
              subTab === t.id
                ? 'border-primary text-primary'
                : 'border-transparent text-neutral-600 hover:text-neutral-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {/* TAB A: ORGANISATION INTEGRATION SETTINGS */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5">
            <Card className="p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-neutral-100 pb-2">
                <ShieldCheckIcon className="w-4 h-4 text-emerald-700" />
                <h2 className="text-sm font-bold text-neutral-900">Connect KoboToolbox Account</h2>
              </div>

              {!isAdmin ? (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900">
                  Only Organisation Administrators or Platform Administrators can connect, rotate, or disconnect KoboToolbox API credentials.
                </div>
              ) : (
                <form onSubmit={handleConnect} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 mb-1">
                      KoboToolbox Server Region
                    </label>
                    <select
                      value={serverType}
                      onChange={(e) => setServerType(e.target.value as KoboServerType)}
                      className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
                    >
                      <option value="global">Global Server (kf.kobotoolbox.org)</option>
                      <option value="eu">European Union Server (eu.kobotoolbox.org)</option>
                      <option value="custom">Custom Self-Hosted KoboToolbox URL</option>
                    </select>
                  </div>

                  {serverType === 'custom' && (
                    <div>
                      <label className="block text-xs font-semibold text-neutral-700 mb-1">
                        Custom HTTPS Server URL
                      </label>
                      <input
                        type="url"
                        required
                        value={customUrl}
                        onChange={(e) => setCustomUrl(e.target.value)}
                        placeholder="https://kf.your-organisation.org"
                        className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 mb-1">
                      KoboToolbox API Token (Encrypted Server-Side)
                    </label>
                    <input
                      type="password"
                      required
                      autoComplete="off"
                      value={apiTokenInput}
                      onChange={(e) => setApiTokenInput(e.target.value)}
                      placeholder="Paste token from Kobo Account Settings -> Security"
                      className="w-full px-3 py-2 border border-neutral-300 rounded text-xs font-mono"
                    />
                    <p className="text-[11px] text-neutral-500 mt-1">
                      Transmitted securely to the backend server, encrypted with AES-256-GCM, and never exposed in browser state or client tables.
                    </p>
                  </div>

                  <Button type="submit" size="sm" disabled={isMutating || !apiTokenInput.trim()}>
                    {isMutating ? 'Verifying & Encrypting...' : 'Verify & Connect Account'}
                  </Button>
                </form>
              )}
            </Card>
          </div>

          <div className="lg:col-span-7">
            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-bold text-neutral-900 border-b border-neutral-100 pb-2">
                Configured Connections ({connections.length})
              </h2>

              {connections.length === 0 ? (
                <p className="text-xs text-neutral-500 py-6 text-center">
                  No KoboToolbox connection configured for {organisation.name} yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {connections.map(conn => (
                    <div key={conn.id} className="p-3.5 border border-neutral-200 rounded-md space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-neutral-900">{conn.serverUrl}</div>
                          <div className="text-neutral-500 text-[11px]">
                            Type: <span className="uppercase">{conn.serverType}</span> • Account:{' '}
                            <strong>{conn.accountUsername || '—'}</strong> • Last Tested:{' '}
                            {conn.lastTestedAt ? new Date(conn.lastTestedAt).toLocaleString() : 'Never'}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded font-semibold uppercase text-[10px] ${
                            conn.status === 'connected'
                              ? 'bg-emerald-100 text-emerald-800'
                              : conn.status === 'error'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-neutral-200 text-neutral-700'
                          }`}
                        >
                          {conn.status}
                        </span>
                      </div>

                      {conn.lastError && (
                        <div className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-800 text-[11px]">
                          Last Error: {conn.lastError}
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2 text-[11px] text-neutral-600 bg-neutral-50 p-2 rounded border border-neutral-100">
                        <span>API v2: {conn.capabilities?.supportsApiV2 ? 'Yes' : 'No'}</span>
                        <span>• Create Assets: {conn.capabilities?.supportsProjectCreation ? 'Yes' : 'No'}</span>
                        <span>• Pagination: {conn.capabilities?.supportsSubmissionsPagination ? 'Yes' : 'No'}</span>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        {canOperate && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => handleTestConnection(conn.id)}
                            disabled={isMutating}
                          >
                            Test Connection
                          </Button>
                        )}
                        {isAdmin && conn.status !== 'disconnected' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => handleDisconnect(conn.id)}
                            disabled={isMutating}
                          >
                            Disconnect
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB B: KOBO PROJECT MANAGEMENT */}
      {subTab === 'projects' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-col md:flex-row md:items-end justify-between gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Active MEAL Project</label>
                <select
                  value={targetMealProjectId}
                  onChange={(e) => setTargetMealProjectId(e.target.value)}
                  className="w-full px-3 py-1.5 border border-neutral-300 rounded text-xs bg-white"
                >
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Create New Kobo Survey Project
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newKoboProjectName}
                    onChange={(e) => setNewKoboProjectName(e.target.value)}
                    placeholder="New Kobo survey asset name..."
                    className="flex-1 px-3 py-1.5 border border-neutral-300 rounded text-xs"
                  />
                  <Button
                    size="sm"
                    onClick={handleCreateRemoteProject}
                    disabled={!activeConnection || activeConnection.status !== 'connected' || !newKoboProjectName.trim() || isMutating || !canOperate}
                  >
                    Create on Kobo
                  </Button>
                </div>
              </div>
            </div>

            <Button
              size="sm"
              variant="secondary"
              onClick={handleFetchRemoteProjects}
              disabled={!activeConnection || activeConnection.status !== 'connected' || isMutating}
            >
              Fetch Kobo Projects
            </Button>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-bold text-neutral-900">
                Linked Kobo Projects ({projectLinks.length})
              </h3>
              {projectLinks.length === 0 ? (
                <p className="text-xs text-neutral-500 py-4">No Kobo projects linked to MEAL Insights OS yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {projectLinks.map(link => {
                    const mealProj = projects.find(p => p.id === link.projectId);
                    return (
                      <div key={link.id} className="p-3 border border-neutral-200 rounded flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-neutral-900">{link.koboProjectName}</div>
                          <div className="text-[11px] text-neutral-500 font-mono">
                            UID: {link.koboAssetUid} • Status: {link.deploymentStatus}
                          </div>
                          <div className="text-[11px] text-primary">
                            Linked MEAL Project: {mealProj?.name || link.projectId}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => handleAssociateRemoteProject(link.koboAssetUid)}
                            disabled={isMutating}
                          >
                            Refresh
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => {
                              onSelectProject(link.projectId);
                              onNavigateView('form_builder');
                            }}
                          >
                            Open Form Builder
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-bold text-neutral-900">
                Remote KoboToolbox Survey Assets ({remoteAssets.length})
              </h3>
              {remoteAssets.length === 0 ? (
                <p className="text-xs text-neutral-500 py-4">
                  Click &ldquo;Fetch Kobo Projects&rdquo; above to retrieve live survey assets from your connected Kobo server.
                </p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
                  {remoteAssets.map(asset => (
                    <div
                      key={asset.uid}
                      className={`p-3 border rounded flex items-center justify-between gap-2 ${
                        selectedRemoteUid === asset.uid ? 'border-primary bg-teal-50/40' : 'border-neutral-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-neutral-900 truncate">{asset.name}</div>
                        <div className="text-[11px] text-neutral-500 font-mono">
                          {asset.uid} • {asset.deploymentActive ? 'Deployed' : 'Draft'} • {asset.submissionCount} subs
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSelectedRemoteUid(asset.uid);
                          handleAssociateRemoteProject(asset.uid);
                        }}
                        disabled={isMutating || !targetMealProjectId || !canOperate}
                      >
                        Associate
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB E: KOBOCOLLECT SUPPORT */}
      {subTab === 'kobocollect' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5">
            <Card className="p-5 space-y-3 text-xs">
              <h2 className="text-sm font-bold text-neutral-900">KoboCollect Android Setup Guide</h2>
              <p className="text-neutral-600 leading-relaxed">
                MEAL Insights OS provides verified server URLs and deployed form metadata so enumerators can configure the KoboCollect Android application. External device control is not performed directly by this platform.
              </p>
              <div className="p-3 bg-neutral-50 border border-neutral-200 rounded space-y-1.5">
                <div className="font-semibold text-neutral-800">OpenRosa Server URL for KoboCollect:</div>
                <div className="font-mono text-primary break-all">
                  {formLinks[0]?.kobocollectServerUrl ||
                    (activeConnection?.serverType === 'eu'
                      ? 'https://kc-eu.kobotoolbox.org'
                      : activeConnection?.serverUrl.replace('://kf.', '://kc.') || 'https://kc.kobotoolbox.org')}
                </div>
                <div className="text-neutral-500">
                  Account Username: <strong>{activeConnection?.accountUsername || 'Configured Kobo Account'}</strong>
                </div>
              </div>
              <ol className="list-decimal list-inside space-y-1.5 text-neutral-700">
                <li>Open KoboCollect on the Android field device and tap <strong>Settings → Server</strong>.</li>
                <li>Select Type: <strong>KoboToolbox</strong> and enter the OpenRosa Server URL above.</li>
                <li>Enter your authorised enumerator username or scan the project QR code.</li>
                <li>Tap <strong>Get Blank Form</strong> to download deployed questionnaires for offline collection.</li>
                <li>Tap <strong>Send Finalized Form</strong> once connectivity returns; pull submissions into MEAL Insights OS under Tab F.</li>
              </ol>
            </Card>
          </div>

          <div className="lg:col-span-7">
            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-bold text-neutral-900">
                Deployed Forms Available to Enumerators ({formLinks.length})
              </h2>
              {formLinks.length === 0 ? (
                <p className="text-xs text-neutral-500 py-6 text-center">
                  No forms deployed to KoboToolbox yet. Deploy a questionnaire from Form Builder to populate KoboCollect links and sync controls.
                </p>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {formLinks.map(fl => {
                    const localForm = forms.find(f => f.id === fl.formId);
                    return (
                      <div key={fl.id} className="p-3 border border-neutral-200 rounded space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-bold text-neutral-900">{localForm?.title || fl.formId}</div>
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold text-[10px] uppercase">
                            {fl.deploymentStatus} (v{fl.deployedVersionNumber})
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-neutral-500">
                          Asset UID: {fl.koboAssetUid} • Last Sync:{' '}
                          {fl.lastSubmissionSyncAt ? new Date(fl.lastSubmissionSyncAt).toLocaleString() : 'Never'}
                        </div>
                        <div className="p-2 bg-neutral-50 border border-neutral-100 rounded text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="truncate">
                            <span className="font-semibold text-neutral-700">Webhook URL: </span>
                            <code className="text-neutral-600">{`${window.location.origin}/api/kobo/webhook/${fl.id}`}</code>
                          </div>
                          {fl.webhookUid ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold shrink-0">
                              Hook Active
                            </span>
                          ) : canOperate ? (
                            <button
                              type="button"
                              onClick={() => handleRegisterWebhook(fl)}
                              disabled={isMutating}
                              className="px-2 py-0.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 font-semibold text-neutral-700 shrink-0 cursor-pointer"
                            >
                              Register REST Hook
                            </button>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {fl.enketoUrl && (
                              <a
                                href={fl.enketoUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2.5 py-1 bg-sky-50 text-sky-800 border border-sky-200 rounded font-semibold hover:bg-sky-100"
                              >
                                Open Enketo Web Form
                              </a>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleManualSync(fl.id)}
                              disabled={isMutating}
                            >
                              Pull Kobo Submissions Now
                            </Button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <label className="text-[11px] text-neutral-600 font-medium">Auto-Sync:</label>
                            <select
                              value={fl.syncEnabled ? fl.autoSyncIntervalMinutes || 60 : 0}
                              onChange={(e) => handleUpdateSchedule(fl, Number(e.target.value))}
                              disabled={isMutating || !canOperate}
                              className="px-2 py-1 border border-neutral-300 rounded text-[11px] bg-white"
                            >
                              <option value={0}>Manual / Webhook Only</option>
                              <option value={15}>Every 15 min</option>
                              <option value={30}>Every 30 min</option>
                              <option value={60}>Every 60 min</option>
                              <option value={360}>Every 6 hours</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB F: SYNC LOGS */}
      {subTab === 'sync' && (
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-neutral-900">
              Synchronisation Audit Logs ({syncLogs.length})
            </h2>
            <Button size="sm" variant="secondary" onClick={() => onNavigateView('form_submissions')}>
              Review Queued Submissions
            </Button>
          </div>
          {syncLogs.length === 0 ? (
            <p className="text-xs text-neutral-500 py-6 text-center">
              No KoboToolbox synchronisation runs logged yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 text-neutral-600 border-b border-neutral-200 font-semibold">
                  <tr>
                    <th className="p-2.5">Started</th>
                    <th className="p-2.5">Mode</th>
                    <th className="p-2.5">Status</th>
                    <th className="p-2.5">Fetched</th>
                    <th className="p-2.5">Inserted</th>
                    <th className="p-2.5">Duplicates</th>
                    <th className="p-2.5">Conflicts</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 font-mono">
                  {syncLogs.map(log => (
                    <tr key={log.id}>
                      <td className="p-2.5 text-neutral-700">{new Date(log.startedAt).toLocaleString()}</td>
                      <td className="p-2.5 uppercase">{log.syncMode}</td>
                      <td className="p-2.5 uppercase font-bold">{log.status}</td>
                      <td className="p-2.5">{log.recordsFetched}</td>
                      <td className="p-2.5 text-emerald-700">{log.recordsInserted}</td>
                      <td className="p-2.5 text-neutral-500">{log.recordsSkippedDuplicate}</td>
                      <td className="p-2.5 text-amber-700">
                        {log.conflictsDetected > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(log.projectId);
                              onNavigateView('form_submissions');
                            }}
                            className="underline font-bold cursor-pointer hover:text-amber-900"
                          >
                            {log.conflictsDetected} (Resolve)
                          </button>
                        ) : (
                          log.conflictsDetected
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
};

export default KoboIntegrationView;
