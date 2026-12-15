import React, { useState, useEffect, useCallback } from 'react';
import { Project, GeoSite } from '../../types';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { MapIcon, PlusIcon, DownloadIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';

interface ProjectMapViewProps {
  activeProject: Project | null;
}

export const ProjectMapView: React.FC<ProjectMapViewProps> = ({ activeProject }) => {
  const [sites, setSites] = useState<GeoSite[]>([]);
  const [selectedSite, setSelectedSite] = useState<GeoSite | null>(null);
  const [filterType, setFilterType] = useState<string>('all');
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Add site modal state
  const [isAdding, setIsAdding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [siteName, setSiteName] = useState('');
  const [siteType, setSiteType] = useState<GeoSite['type']>('health_facility');
  const [district, setDistrict] = useState('');
  const [latitude, setLatitude] = useState('0.3476');
  const [longitude, setLongitude] = useState('32.5825');
  const [beneficiariesTargeted, setBeneficiariesTargeted] = useState('500');
  const [indicatorsText, setIndicatorsText] = useState('');

  const canEdit = accessControl.canMutateProject(activeProject);

  const loadSites = useCallback(async () => {
    if (!activeProject?.id) {
      setSites([]);
      setSelectedSite(null);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await mealApiClient.getGeoSites(activeProject.id);
      if (!res.success) {
        setLoadError(res.error || 'Failed to load implementation sites from Supabase.');
        setSites([]);
        setSelectedSite(null);
      } else {
        const loaded = res.data || [];
        setSites(loaded);
        setSelectedSite(prev => (prev ? loaded.find(s => s.id === prev.id) || loaded[0] || null : loaded[0] || null));
      }
    } catch (e: any) {
      setLoadError(e.message || 'Failed to load implementation sites from Supabase.');
    } finally {
      setIsLoading(false);
    }
  }, [activeProject?.id]);

  useEffect(() => {
    loadSites();
  }, [loadSites]);

  const handleAddSite = async () => {
    if (!activeProject) return;
    setSaveError(null);
    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);
    const beneficiaries = parseInt(beneficiariesTargeted, 10);

    if (!siteName.trim() || !district.trim()) {
      setSaveError('Site name and district are required.');
      return;
    }
    if (isNaN(lat) || lat < -90 || lat > 90 || isNaN(lng) || lng < -180 || lng > 180) {
      setSaveError('Please enter valid WGS-84 latitude (-90 to 90) and longitude (-180 to 180) coordinates.');
      return;
    }

    const newSite: GeoSite = {
      id: `site_${Date.now()}`,
      projectId: activeProject.id,
      name: siteName.trim(),
      type: siteType,
      district: district.trim(),
      latitude: lat,
      longitude: lng,
      beneficiariesTargeted: isNaN(beneficiaries) ? 0 : Math.max(0, beneficiaries),
      indicatorsMeasured: indicatorsText
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    };

    setIsSaving(true);
    try {
      const res = await mealApiClient.saveGeoSite(newSite);
      if (!res.success) {
        setSaveError(res.error || 'Failed to save geographic site to Supabase.');
        return;
      }

      const currentUser = accessControl.getCurrentUser();
      await mealApiClient.logAudit({
        organisationId: activeProject.organisationId || currentUser.organisationId || '',
        projectId: activeProject.id,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: 'Implementation Site Registered',
        entityType: 'GeoSite',
        entityId: newSite.id,
        details: `Added ${newSite.name} (${newSite.district}) at ${newSite.latitude}, ${newSite.longitude}`
      });

      setSites(prev => [...prev, newSite]);
      setSelectedSite(newSite);
      setIsAdding(false);
      setSiteName('');
      setDistrict('');
      setIndicatorsText('');
    } catch (e: any) {
      setSaveError(e.message || 'Failed to save geographic site.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadGeoJson = (site: GeoSite) => {
    const geojson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            id: site.id,
            name: site.name,
            type: site.type,
            district: site.district,
            beneficiariesTargeted: site.beneficiariesTargeted,
            indicatorsMeasured: site.indicatorsMeasured
          },
          geometry: {
            type: 'Point',
            coordinates: [site.longitude, site.latitude]
          }
        }
      ]
    };
    const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${site.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.geojson`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const filteredSites = sites.filter(s => {
    if (filterType !== 'all' && s.type !== filterType) return false;
    return true;
  });

  const totalBeneficiaries = sites.reduce((sum, s) => sum + (s.beneficiariesTargeted || 0), 0);

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <MapIcon className="w-12 h-12 text-neutral-400 mx-auto mb-2" />
        <p className="text-neutral-600">Please select an active project to view GIS spatial monitoring.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-blue-50 text-primary rounded-md">
              <MapIcon className="w-6 h-6" />
            </span>
            <div>
              <h2 className="text-xl font-bold text-neutral-800">GIS & Spatial Project Monitoring</h2>
              <p className="text-xs text-neutral-500">
                Geotagged health facilities, coverage zones, and field operational coordinates from Supabase for {activeProject.name}.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Layer Filters */}
          <div className="flex items-center gap-2 bg-neutral-100 p-1 rounded-lg text-xs">
            {['all', 'health_facility', 'community_center', 'school', 'water_point'].map(type => (
              <button
                key={type}
                onClick={() => setFilterType(type)}
                className={`px-3 py-1 rounded font-semibold capitalize transition ${
                  filterType === type ? 'bg-white text-primary shadow-xs' : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {type.replace('_', ' ')}
              </button>
            ))}
          </div>

          {canEdit && (
            <Button size="sm" onClick={() => { setSaveError(null); setIsAdding(true); }} leftIcon={<PlusIcon />}>
              Register Site
            </Button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs flex items-center justify-between">
          <span>{loadError}</span>
          <Button size="sm" variant="secondary" onClick={loadSites}>Retry</Button>
        </div>
      )}

      {isLoading ? (
        <div className="p-12 text-center bg-white rounded-lg border border-neutral-200">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-2" />
          <p className="text-xs text-neutral-500">Loading implementation sites from Supabase...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Spatial Map Canvas */}
          <div className="lg:col-span-2 bg-slate-900 rounded-xl p-5 shadow-lg border border-slate-800 relative overflow-hidden min-h-[440px] flex flex-col justify-between">
            <div className="flex items-center justify-between text-xs text-slate-400 border-b border-slate-800 pb-3">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Live Field Coordinates (WGS-84 Projection)
              </span>
              <span>Target Population: <strong className="text-white font-bold">{totalBeneficiaries.toLocaleString()}</strong></span>
            </div>

            {/* Interactive Scaled SVG Map Canvas */}
            <div className="relative my-4 flex-1 flex items-center justify-center">
              <svg viewBox="0 0 600 360" className="w-full h-auto max-h-[340px]">
                {/* Regional Districts Boundaries */}
                <path
                  d="M 50 120 Q 150 40 300 80 T 550 140 L 520 300 Q 300 360 80 320 Z"
                  fill="#1e293b"
                  stroke="#334155"
                  strokeWidth="2"
                />
                <path
                  d="M 80 140 Q 200 130 280 200 L 260 310 Q 140 310 80 280 Z"
                  fill="#0f172a"
                  stroke="#475569"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                />
                <path
                  d="M 280 200 Q 380 120 520 180 L 480 310 Q 360 340 260 310 Z"
                  fill="#1e293b"
                  stroke="#475569"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                />

                {/* District Labels */}
                <text x="140" y="240" fill="#64748b" fontSize="11" fontWeight="bold">Operational Zone A</text>
                <text x="360" y="250" fill="#64748b" fontSize="11" fontWeight="bold">Operational Zone B</text>
                <text x="240" y="110" fill="#64748b" fontSize="11" fontWeight="bold">Project Coverage Area</text>

                {/* Geo Facility Pins */}
                {filteredSites.map((site, idx) => {
                  const col = idx % 4;
                  const row = Math.floor(idx / 4);
                  const cx = 120 + col * 115;
                  const cy = 140 + row * 75 + ((idx % 2 === 0 ? -1 : 1) * 20);
                  const isSelected = selectedSite?.id === site.id;

                  return (
                    <g
                      key={site.id}
                      onClick={() => setSelectedSite(site)}
                      className="cursor-pointer group"
                    >
                      <circle cx={cx} cy={cy} r={isSelected ? '18' : '12'} fill="rgba(59, 130, 246, 0.2)" />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isSelected ? '8' : '6'}
                        fill={isSelected ? '#3b82f6' : '#10b981'}
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                      <text
                        x={cx + 12}
                        y={cy + 4}
                        fill="#e2e8f0"
                        fontSize="10"
                        fontWeight="bold"
                        className="group-hover:fill-blue-400 transition"
                      >
                        {site.name}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-400 pt-2 border-t border-slate-800">
              <div className="flex items-center gap-4">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Registered Site</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" /> Selected Hub</span>
              </div>
              <span>Click any node to inspect site specifics</span>
            </div>
          </div>

          {/* Selected Site Details Card */}
          <div className="space-y-4">
            <Card className="p-5 border border-neutral-200">
              <span className="text-xs font-bold text-neutral-400 uppercase tracking-wider block mb-1">
                Selected Site Dossier
              </span>

              {selectedSite ? (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-lg font-bold text-neutral-800">{selectedSite.name}</h3>
                    <span className="text-xs text-neutral-500 font-mono">
                      {selectedSite.district} · {selectedSite.type.replace('_', ' ').toUpperCase()}
                    </span>
                  </div>

                  <div className="bg-neutral-50 p-3 rounded border border-neutral-200 text-xs space-y-2">
                    <div className="flex justify-between">
                      <span className="text-neutral-500">Latitude / Longitude:</span>
                      <strong className="font-mono text-neutral-800">
                        {selectedSite.latitude.toFixed(4)}, {selectedSite.longitude.toFixed(4)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-500">Target Beneficiaries:</span>
                      <strong className="text-primary font-bold">{selectedSite.beneficiariesTargeted.toLocaleString()}</strong>
                    </div>
                  </div>

                  <div>
                    <span className="text-xs font-bold text-neutral-700 block mb-1.5">Tracked MEAL Indicators at Site:</span>
                    {selectedSite.indicatorsMeasured.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedSite.indicatorsMeasured.map(ind => (
                          <span key={ind} className="px-2 py-0.5 bg-blue-50 text-blue-800 text-[11px] font-semibold rounded">
                            {ind}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-neutral-400 italic">No indicators tagged for this site yet.</p>
                    )}
                  </div>

                  <div className="pt-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      className="w-full"
                      leftIcon={<DownloadIcon className="w-3.5 h-3.5" />}
                      onClick={() => handleDownloadGeoJson(selectedSite)}
                    >
                      Download Geotagged GeoJSON
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-neutral-500 py-4">
                  {sites.length === 0
                    ? 'No implementation sites recorded in Supabase for this project yet.'
                    : 'Select a point on the map to inspect.'}
                </p>
              )}
            </Card>

            {/* Quick List of Sites */}
            <Card className="p-4 border border-neutral-200">
              <h4 className="text-xs font-bold text-neutral-700 uppercase tracking-wider mb-2">
                Project Implementation Sites ({filteredSites.length})
              </h4>
              {filteredSites.length === 0 ? (
                <p className="text-xs text-neutral-400 py-3 text-center">No matching implementation sites.</p>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto text-xs">
                  {filteredSites.map(site => (
                    <div
                      key={site.id}
                      onClick={() => setSelectedSite(site)}
                      className={`p-2 rounded cursor-pointer transition flex items-center justify-between ${
                        selectedSite?.id === site.id ? 'bg-blue-50 text-primary font-bold' : 'hover:bg-neutral-50 text-neutral-700'
                      }`}
                    >
                      <span>{site.name}</span>
                      <span className="text-[10px] text-neutral-400 font-mono">{site.district}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* Register Site Modal */}
      {isAdding && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-neutral-800 border-b pb-3">Register Implementation Site</h3>

            {saveError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-md">
                {saveError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Facility / Site Name *</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                placeholder="e.g., Nakivale Health Center III"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Site Type</label>
                <select
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm bg-white"
                  value={siteType}
                  onChange={(e) => setSiteType(e.target.value as GeoSite['type'])}
                >
                  <option value="health_facility">Health Facility</option>
                  <option value="community_center">Community Center</option>
                  <option value="school">School</option>
                  <option value="water_point">Water Point</option>
                  <option value="other">Other Site</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">District / Zone *</label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="e.g., Isingiro District"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Latitude *</label>
                <input
                  type="number"
                  step="0.0001"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm font-mono"
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Longitude *</label>
                <input
                  type="number"
                  step="0.0001"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm font-mono"
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Target Population</label>
                <input
                  type="number"
                  min={0}
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                  value={beneficiariesTargeted}
                  onChange={(e) => setBeneficiariesTargeted(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Indicators Tracked (Comma-separated)</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                value={indicatorsText}
                onChange={(e) => setIndicatorsText(e.target.value)}
                placeholder="e.g., ANC 4+ Visits, Skilled Birth Attendance"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button variant="secondary" size="sm" onClick={() => setIsAdding(false)} disabled={isSaving}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleAddSite} disabled={isSaving}>
                {isSaving ? 'Saving to Supabase...' : 'Save Site'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProjectMapView;
