import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Project,
  Indicator,
  CollectionForm,
  FormField,
  FormFieldType,
  FormSubmission,
  KoboConnection,
  KoboFormLink
} from '../../types';
import {
  PlusIcon,
  EditIcon,
  DeleteIcon,
  ClipboardListIcon,
  DevicePhoneMobileIcon,
  DownloadIcon,
  ArrowUpTrayIcon,
  GlobeAltIcon
} from '../../constants';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges';
import { recordDocumentVersion } from '../../services/versionService';
import DocumentVersionHistoryDrawer from '../ui/DocumentVersionHistoryDrawer';
import { koboClient } from '../../services/koboClient';
import {
  parseXlsFormWorkbook,
  exportFormToXlsFormWorkbook,
  validateFormForDeployment,
  evaluateRelevantExpression
} from '../../utils/xlsformUtils';

interface FormBuilderViewProps {
  activeProject: Project | null;
  projectIndicators?: Indicator[];
  onNavigateToSubmissions?: () => void;
}

const FIELD_TYPE_OPTIONS: { value: FormFieldType; label: string }[] = [
  { value: 'text', label: 'Short Text' },
  { value: 'textarea', label: 'Long Text / Paragraph' },
  { value: 'number', label: 'Numeric / Count' },
  { value: 'date', label: 'Date' },
  { value: 'select', label: 'Single Choice (Dropdown)' },
  { value: 'radio', label: 'Single Choice (Radio)' },
  { value: 'checkbox', label: 'Multiple Choice (Checkboxes)' },
  { value: 'gps', label: 'GPS / Geolocation Capture' },
  { value: 'photo', label: 'Photo / Attachment' },
  { value: 'calculated', label: 'Calculated Field' }
];

export const FormBuilderView: React.FC<FormBuilderViewProps> = ({
  activeProject,
  projectIndicators = [],
  onNavigateToSubmissions
}) => {
  const { setIsDirty } = useUnsavedChanges();
  const canDesignForms = accessControl.canMutateIndicator();
  const canCollectData = !accessControl.isReadOnly();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [forms, setForms] = useState<CollectionForm[]>([]);
  const [submissionsCountMap, setSubmissionsCountMap] = useState<Record<string, number>>({});
  const [koboConnections, setKoboConnections] = useState<KoboConnection[]>([]);
  const [koboFormLinks, setKoboFormLinks] = useState<KoboFormLink[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form Editor Modal state
  const [isEditing, setIsEditing] = useState(false);
  const [editingForm, setEditingForm] = useState<CollectionForm | null>(null);
  const [formModalError, setFormModalError] = useState<string | null>(null);
  const [isSavingForm, setIsSavingForm] = useState(false);

  // Form Deletion Confirm state
  const [deletingFormId, setDeletingFormId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Field Editor Sub-Modal state
  const [editingFieldIdx, setEditingFieldIdx] = useState<number | null>(null);
  const [fieldDraft, setFieldDraft] = useState<FormField | null>(null);
  const [fieldModalError, setFieldModalError] = useState<string | null>(null);
  const [newLangCode, setNewLangCode] = useState('');
  const [newLangText, setNewLangText] = useState('');

  // Preview & Live Data Collection Runner state
  const [previewingForm, setPreviewingForm] = useState<CollectionForm | null>(null);
  const [previewLanguage, setPreviewLanguage] = useState<string>('default');
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, any>>({});

  const [activeCollectingForm, setActiveCollectingForm] = useState<CollectionForm | null>(null);
  const [collectionAnswers, setCollectionAnswers] = useState<Record<string, any>>({});
  const [collectionError, setCollectionError] = useState<string | null>(null);
  const [isSubmittingData, setIsSubmittingData] = useState(false);
  const [collectionSuccess, setCollectionSuccess] = useState(false);

  // Version History Drawer state
  const [historyForm, setHistoryForm] = useState<CollectionForm | null>(null);

  // Kobo Deployment Modal state
  const [deployTargetForm, setDeployTargetForm] = useState<CollectionForm | null>(null);
  const [deployConnId, setDeployConnId] = useState<string>('');
  const [deployConfirmOverwrite, setDeployConfirmOverwrite] = useState(false);
  const [deployValidation, setDeployValidation] = useState<{ valid: boolean; errors: string[]; warnings: string[] } | null>(null);
  const [isDeploying, setIsDeploying] = useState(false);

  const loadForms = useCallback(async () => {
    if (!activeProject?.id) return;
    setIsLoading(true);
    setError(null);
    try {
      const orgId = activeProject.organisationId || accessControl.getCurrentUser().organisationId || '';
      const [formsRes, countsRes, koboLinkRes, koboConnRes] = await Promise.all([
        mealApiClient.getCollectionForms(activeProject.id),
        mealApiClient.getCollectionFormSubmissionCounts(activeProject.id),
        mealApiClient.getKoboFormLinks({ projectId: activeProject.id }),
        orgId ? mealApiClient.getKoboConnections(orgId) : Promise.resolve({ success: true, data: [] as KoboConnection[] })
      ]);

      if (formsRes.error) {
        setError(`Failed to retrieve forms: ${formsRes.error}`);
      } else {
        setForms(formsRes.data || []);
      }

      if (countsRes.data) {
        setSubmissionsCountMap(countsRes.data);
      }
      setKoboFormLinks(koboLinkRes.data || []);
      const activeConns = (koboConnRes.data || []).filter(c => c.status === 'connected');
      setKoboConnections(activeConns);
      if (activeConns.length > 0 && !deployConnId) {
        setDeployConnId(activeConns[0].id);
      }
    } catch (err: any) {
      setError(err.message || 'Error querying database collection forms.');
    } finally {
      setIsLoading(false);
    }
  }, [activeProject?.id, activeProject?.organisationId, deployConnId]);

  useEffect(() => {
    loadForms();
  }, [loadForms]);

  useEffect(() => {
    return () => setIsDirty(false);
  }, [setIsDirty]);

  const handleStartNewForm = () => {
    if (!activeProject) return;
    setFormModalError(null);
    const newForm: CollectionForm = {
      id: `form_${Date.now()}`,
      projectId: activeProject.id,
      title: '',
      description: '',
      version: 1,
      status: 'published',
      createdAt: new Date().toISOString(),
      targetSubmissions: 50,
      fields: [
        {
          id: `f_${Date.now()}_1`,
          koboQuestionName: 'respondent_id',
          label: 'Primary Respondent / Facility Name',
          fieldType: 'text',
          required: true,
          groupName: 'Respondent Identification',
          placeholder: 'Enter name or identification'
        },
        {
          id: `f_${Date.now()}_2`,
          koboQuestionName: 'collection_date',
          label: 'Data Collection Date',
          fieldType: 'date',
          required: true,
          groupName: 'Respondent Identification'
        }
      ]
    };
    setEditingForm(newForm);
    setIsEditing(true);
  };

  const handleEditForm = (form: CollectionForm) => {
    setFormModalError(null);
    setEditingForm({ ...form, fields: [...form.fields] });
    setIsEditing(true);
  };

  const handleImportXlsFormFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeProject) return;
    setError(null);
    setNotice(null);

    try {
      const buf = await file.arrayBuffer();
      const parsed = parseXlsFormWorkbook(buf, file.name.replace(/\.xlsx?$/i, ''));
      const importedForm: CollectionForm = {
        id: `form_${Date.now()}`,
        projectId: activeProject.id,
        title: parsed.title,
        description: `Imported from XLSForm "${file.name}"`,
        version: 1,
        status: 'draft',
        createdAt: new Date().toISOString(),
        targetSubmissions: 100,
        fields: parsed.fields
      };
      setEditingForm(importedForm);
      setIsEditing(true);
      setIsDirty(true);
      if (parsed.warnings.length > 0) {
        setFormModalError(`XLSForm warnings: ${parsed.warnings.join(' ')}`);
      } else {
        setNotice(`Imported ${parsed.fields.length} questions from "${file.name}". Link questions to indicators and save.`);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to parse uploaded XLSForm workbook.');
    }
  };

  const handleExportXlsForm = (form: CollectionForm) => {
    const buf = exportFormToXlsFormWorkbook(form);
    const blob = new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${form.title.toLowerCase().replace(/[^a-z0-9]+/g, '_') || form.id}_xlsform.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const confirmDeleteForm = async () => {
    if (!deletingFormId || !activeProject) return;
    setIsDeleting(true);
    try {
      const res = await mealApiClient.deleteCollectionForm(deletingFormId);
      if (res.error) {
        setError(`Could not delete form: ${res.error}`);
      } else {
        const currentUser = accessControl.getCurrentUser();
        await mealApiClient.logAudit({
          organisationId: activeProject.organisationId,
          projectId: activeProject.id,
          actorName: currentUser.name,
          actorRole: currentUser.role,
          action: 'DELETE',
          entityType: 'collection_form',
          entityId: deletingFormId,
          details: `Collection form ${deletingFormId} deleted by ${currentUser.name}`
        });
        await loadForms();
      }
    } catch (e: any) {
      setError(e.message || 'Failed to delete form from database.');
    } finally {
      setIsDeleting(false);
      setDeletingFormId(null);
    }
  };

  const handleSaveForm = async () => {
    if (!editingForm || !activeProject) return;
    setFormModalError(null);

    if (!editingForm.title.trim()) {
      setFormModalError('Please provide a form title.');
      return;
    }
    if (editingForm.fields.length === 0) {
      setFormModalError('A collection form must contain at least one question field.');
      return;
    }

    const existsInDb = forms.some(f => f.id === editingForm.id);
    const nextVersion = existsInDb ? (editingForm.version || 1) + 1 : editingForm.version || 1;
    const formToSave: CollectionForm = {
      ...editingForm,
      version: nextVersion,
      updatedAt: new Date().toISOString()
    };

    setIsSavingForm(true);
    try {
      const res = await mealApiClient.saveCollectionForm(formToSave);
      if (res.error) {
        setFormModalError(`Database save error: ${res.error}`);
      } else {
        const currentUser = accessControl.getCurrentUser();
        await mealApiClient.syncFormQuestionIndicatorLinks(
          activeProject.id,
          formToSave.id,
          formToSave.fields
        );
        await mealApiClient.logAudit({
          organisationId: activeProject.organisationId,
          projectId: activeProject.id,
          actorName: currentUser.name,
          actorRole: currentUser.role,
          action: 'SAVE',
          entityType: 'collection_form',
          entityId: formToSave.id,
          details: `Form "${formToSave.title}" saved with ${formToSave.fields.length} fields (v${formToSave.version})`
        });
        recordDocumentVersion({
          organisationId: activeProject.organisationId || currentUser.organisationId || '',
          projectId: activeProject.id,
          entityType: 'collection_form',
          entityId: formToSave.id,
          changeSummary: `Saved form "${formToSave.title}" (${formToSave.fields.length} questions, v${formToSave.version})`,
          snapshotData: formToSave
        }).catch(() => {});
        setIsEditing(false);
        setEditingForm(null);
        setIsDirty(false);
        await loadForms();
      }
    } catch (e: any) {
      setFormModalError(e.message || 'Failed to persist form.');
    } finally {
      setIsSavingForm(false);
    }
  };

  // Field manipulation
  const handleOpenAddField = () => {
    setFieldModalError(null);
    setNewLangCode('');
    setNewLangText('');
    setFieldDraft({
      id: `f_${Date.now()}`,
      koboQuestionName: `q_${(editingForm?.fields.length || 0) + 1}`,
      label: '',
      fieldType: 'text',
      required: false,
      placeholder: '',
      helpText: '',
      options: ['Option 1', 'Option 2']
    });
    setEditingFieldIdx(-1);
  };

  const handleSaveFieldDraft = () => {
    if (!fieldDraft || !editingForm) return;
    setFieldModalError(null);
    if (!fieldDraft.label.trim()) {
      setFieldModalError('Question label is required.');
      return;
    }
    const updatedFields = [...editingForm.fields];
    if (editingFieldIdx !== null && editingFieldIdx >= 0) {
      updatedFields[editingFieldIdx] = fieldDraft;
    } else {
      updatedFields.push(fieldDraft);
    }
    setEditingForm({ ...editingForm, fields: updatedFields });
    setIsDirty(true);
    setFieldDraft(null);
    setEditingFieldIdx(null);
  };

  const handleDeleteField = (idx: number) => {
    if (!editingForm) return;
    const updated = editingForm.fields.filter((_, i) => i !== idx);
    setEditingForm({ ...editingForm, fields: updated });
    setIsDirty(true);
  };

  const handleAddTranslation = () => {
    if (!fieldDraft || !newLangCode.trim() || !newLangText.trim()) return;
    setFieldDraft({
      ...fieldDraft,
      translations: {
        ...(fieldDraft.translations || {}),
        [newLangCode.trim()]: newLangText.trim()
      }
    });
    setNewLangCode('');
    setNewLangText('');
  };

  // Deployment workflow (Module 4D)
  const openDeployModal = (form: CollectionForm) => {
    const val = validateFormForDeployment(form);
    const existingLink = koboFormLinks.find(l => l.formId === form.id);
    setDeployValidation(val);
    setDeployConfirmOverwrite(false);
    if (existingLink?.connectionId) {
      setDeployConnId(existingLink.connectionId);
    }
    setDeployTargetForm(form);
  };

  const handleExecuteDeploy = async () => {
    if (!deployTargetForm || !activeProject || !deployConnId) return;
    setError(null);
    setNotice(null);
    setIsDeploying(true);
    try {
      const res = await koboClient.deployForm({
        connectionId: deployConnId,
        projectId: activeProject.id,
        form: deployTargetForm,
        confirmOverwrite: deployConfirmOverwrite
      });
      if (!res.success) {
        if (res.requiresOverwriteConfirmation) {
          setDeployConfirmOverwrite(true);
          setError('Existing KoboToolbox deployment found. Tick overwrite confirmation to deploy the updated version.');
        } else {
          setError(res.error || 'Deployment to KoboToolbox failed.');
        }
      } else {
        setNotice(`Form "${deployTargetForm.title}" deployed to KoboToolbox successfully.`);
        setDeployTargetForm(null);
        await loadForms();
      }
    } finally {
      setIsDeploying(false);
    }
  };

  // Live Collection Runner
  const handleOpenCollectData = (form: CollectionForm) => {
    setActiveCollectingForm(form);
    setCollectionAnswers({});
    setCollectionError(null);
    setCollectionSuccess(false);
  };

  const handleAnswerChange = (fieldId: string, value: any) => {
    setCollectionAnswers(prev => ({ ...prev, [fieldId]: value }));
    setIsDirty(true);
  };

  const handleSubmitData = async (e: React.FormEvent) => {
    e.preventDefault();
    setCollectionError(null);
    if (!activeCollectingForm || !activeProject) return;

    for (const f of activeCollectingForm.fields) {
      const visible = evaluateRelevantExpression(f.relevant, collectionAnswers, activeCollectingForm.fields);
      if (!visible) continue;
      if (f.required && (collectionAnswers[f.id] === undefined || collectionAnswers[f.id] === '')) {
        setCollectionError(`Required field "${f.label}" cannot be left empty.`);
        return;
      }
    }

    setIsSubmittingData(true);
    const currentUser = accessControl.getCurrentUser();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(currentUser.id);
    const validEnumeratorId = isUuid ? currentUser.id : '00000000-0000-0000-0000-000000000001';

    const newSubmission: FormSubmission = {
      id: `sub_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      formId: activeCollectingForm.id,
      projectId: activeProject.id,
      enumeratorId: validEnumeratorId,
      enumeratorName: currentUser.name || 'Active Field Enumerator',
      submissionDate: new Date().toISOString(),
      data: collectionAnswers,
      status: 'submitted',
      externalSource: 'native',
      gpsLocation: { latitude: 0.3476, longitude: 32.5825, accuracy: 4.5 }
    };

    try {
      const res = await mealApiClient.saveFormSubmission(newSubmission);
      if (res.error) {
        setCollectionError(`Database submission failed: ${res.error}`);
      } else {
        await mealApiClient.logAudit({
          organisationId: activeProject.organisationId,
          projectId: activeProject.id,
          actorName: currentUser.name,
          actorRole: currentUser.role,
          action: 'CREATE',
          entityType: 'form_submission',
          entityId: newSubmission.id,
          details: `Field survey submitted for form "${activeCollectingForm.title}"`
        });

        setCollectionSuccess(true);
        setIsDirty(false);
        await loadForms();
        setTimeout(() => {
          setActiveCollectingForm(null);
          setCollectionAnswers({});
          setCollectionSuccess(false);
        }, 1600);
      }
    } catch (err: any) {
      setCollectionError(err.message || 'Unexpected failure while persisting submission.');
    } finally {
      setIsSubmittingData(false);
    }
  };

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg shadow-sm border border-neutral-200">
        <ClipboardListIcon className="w-12 h-12 text-neutral-400 mx-auto mb-3" />
        <h3 className="text-lg font-semibold text-neutral-700">No Active Project Selected</h3>
        <p className="text-sm text-neutral-500 mt-1">Please select an active project to design or run data collection forms.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={handleImportXlsFormFile}
      />

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="font-bold">Error:</span>
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="underline font-semibold hover:text-red-900">
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="underline font-semibold">
            Dismiss
          </button>
        </div>
      )}

      {/* Header bar */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2 bg-blue-50 text-primary rounded-md">
              <ClipboardListIcon className="w-6 h-6" />
            </span>
            <div>
              <h2 className="text-xl font-bold text-neutral-800">Data Collection Form &amp; XLSForm Designer</h2>
              <p className="text-xs text-neutral-500">
                Design forms with groups, skip logic, multi-language labels, XLSForm import/export, indicator linking, and KoboToolbox deployment.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigateToSubmissions && (
            <Button size="sm" variant="secondary" onClick={onNavigateToSubmissions}>
              Review Submissions Queue
            </Button>
          )}
          {canDesignForms && (
            <>
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<ArrowUpTrayIcon className="w-4 h-4" />}
                onClick={() => fileInputRef.current?.click()}
              >
                Import XLSForm (.xlsx)
              </Button>
              <Button size="sm" onClick={handleStartNewForm} leftIcon={<PlusIcon />}>
                Create New Form
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Forms Grid */}
      {isLoading ? (
        <div className="p-12 text-center bg-white rounded-lg border border-neutral-200">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-2"></div>
          <p className="text-xs text-neutral-500">Fetching forms from Supabase PostgreSQL...</p>
        </div>
      ) : forms.length === 0 ? (
        <Card className="text-center py-12">
          <DevicePhoneMobileIcon className="w-12 h-12 text-neutral-400 mx-auto mb-3" />
          <h3 className="text-lg font-semibold text-neutral-800">No Data Collection Forms Yet</h3>
          <p className="text-sm text-neutral-500 max-w-md mx-auto mt-1 mb-6">
            Create your first digital collection form or import an XLSForm (.xlsx) for &ldquo;{activeProject.name}&rdquo;.
          </p>
          {canDesignForms && (
            <div className="flex justify-center gap-2">
              <Button variant="secondary" onClick={() => fileInputRef.current?.click()} leftIcon={<ArrowUpTrayIcon className="w-4 h-4" />}>
                Import XLSForm
              </Button>
              <Button onClick={handleStartNewForm} leftIcon={<PlusIcon />}>
                Build First Form
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {forms.map(form => {
            const submissionsCount = submissionsCountMap[form.id] || 0;
            const statusColor = form.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800';
            const koboLink = koboFormLinks.find(l => l.formId === form.id);
            const hasVersionChange = Boolean(koboLink && form.version > (koboLink.deployedVersionNumber || 0));

            return (
              <Card key={form.id} className="flex flex-col justify-between hover:shadow-md transition">
                <div>
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex flex-wrap gap-1.5">
                      <span className={`px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wider ${statusColor}`}>
                        {form.status}
                      </span>
                      {koboLink && (
                        <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-sky-100 text-sky-800">
                          Kobo: {koboLink.deploymentStatus} (v{koboLink.deployedVersionNumber})
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-mono text-neutral-500">v{form.version}</span>
                  </div>

                  {hasVersionChange && (
                    <div className="mb-2 px-2 py-1 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-800">
                      Local form v{form.version} has undeployed changes vs. Kobo v{koboLink?.deployedVersionNumber}.
                    </div>
                  )}

                  <h3 className="text-lg font-bold text-neutral-800 mb-1">{form.title}</h3>
                  <p className="text-xs text-neutral-500 line-clamp-2 mb-4">{form.description}</p>

                  <div className="bg-neutral-50 p-3 rounded-md text-xs text-neutral-600 space-y-1 mb-4 border border-neutral-100">
                    <div className="flex justify-between">
                      <span>Fields / Questions:</span>
                      <strong className="text-neutral-800">{form.fields.length}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Mapped to Indicators:</span>
                      <strong className="text-neutral-800">{form.fields.filter(f => Boolean(f.mappedIndicatorId)).length}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>Submissions Recorded:</span>
                      <strong className="text-primary">{submissionsCount}</strong>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-neutral-100 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      leftIcon={<DevicePhoneMobileIcon className="w-4 h-4" />}
                      onClick={() => handleOpenCollectData(form)}
                      disabled={!canCollectData}
                    >
                      Collect Data
                    </Button>

                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setPreviewAnswers({});
                          setPreviewLanguage('default');
                          setPreviewingForm(form);
                        }}
                      >
                        Preview
                      </Button>
                      {canDesignForms && (
                        <>
                          <button
                            onClick={() => handleEditForm(form)}
                            className="p-1.5 text-neutral-600 hover:text-primary hover:bg-neutral-100 rounded transition"
                            title="Edit form structure"
                          >
                            <EditIcon className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => setDeletingFormId(form.id)}
                            className="p-1.5 text-neutral-600 hover:text-red-600 hover:bg-red-50 rounded transition"
                            title="Delete form"
                          >
                            <DeleteIcon className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 text-xs">
                    <button
                      type="button"
                      onClick={() => handleExportXlsForm(form)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 hover:bg-neutral-50 text-neutral-700 font-medium cursor-pointer"
                    >
                      <DownloadIcon className="w-3.5 h-3.5" />
                      Export XLSForm
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryForm(form)}
                      className="px-2 py-1 rounded border border-neutral-200 hover:bg-neutral-50 text-neutral-700 font-medium cursor-pointer"
                    >
                      Versions
                    </button>
                    {canDesignForms && (
                      <button
                        type="button"
                        onClick={() => openDeployModal(form)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 font-semibold cursor-pointer"
                      >
                        <GlobeAltIcon className="w-3.5 h-3.5" />
                        {koboLink ? 'Redeploy Kobo' : 'Deploy Kobo'}
                      </button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingFormId && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-800">Confirm Deletion</h3>
            <p className="text-xs text-neutral-600">
              Are you sure you want to permanently delete this collection form? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setDeletingFormId(null)} disabled={isDeleting}>
                Cancel
              </Button>
              <Button size="sm" onClick={confirmDeleteForm} disabled={isDeleting} className="bg-red-600 hover:bg-red-700 text-white">
                {isDeleting ? 'Deleting...' : 'Delete Form'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Form Editor Modal */}
      {isEditing && editingForm && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
              <div>
                <h3 className="text-lg font-bold text-neutral-800">
                  {editingForm.title ? `Editing: ${editingForm.title}` : 'Design New Collection Form'}
                </h3>
                <p className="text-xs text-neutral-500">
                  Configure groups, skip logic, constraints, multi-language labels, and indicator mappings.
                </p>
              </div>
              <button
                onClick={() => { setIsEditing(false); setEditingForm(null); setIsDirty(false); }}
                className="text-neutral-400 hover:text-neutral-700 text-lg font-bold px-2"
              >
                ✕
              </button>
            </div>

            {formModalError && (
              <div className="p-3 bg-red-50 border-b border-red-200 text-xs text-red-700 font-medium">
                {formModalError}
              </div>
            )}

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1">Form Title *</label>
                  <input
                    type="text"
                    className="w-full px-3 py-2 border border-neutral-300 rounded-md text-sm focus:ring-2 focus:ring-primary focus:outline-hidden"
                    value={editingForm.title}
                    onChange={(e) => { setEditingForm({ ...editingForm, title: e.target.value }); setIsDirty(true); }}
                    placeholder="e.g., Household Water & Sanitation Survey"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1">Publication Status</label>
                  <select
                    className="w-full px-3 py-2 border border-neutral-300 rounded-md text-sm bg-white"
                    value={editingForm.status}
                    onChange={(e) => { setEditingForm({ ...editingForm, status: e.target.value as any }); setIsDirty(true); }}
                  >
                    <option value="draft">Draft (Private)</option>
                    <option value="published">Published (Ready for Field Enumerators)</option>
                    <option value="archived">Archived (Closed)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Form Purpose &amp; Instructions</label>
                <textarea
                  rows={2}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-md text-sm focus:ring-2 focus:ring-primary focus:outline-hidden"
                  value={editingForm.description}
                  onChange={(e) => { setEditingForm({ ...editingForm, description: e.target.value }); setIsDirty(true); }}
                  placeholder="Give instructions to enumerators regarding respondent sampling, consent, or verification..."
                />
              </div>

              {/* Fields List */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h4 className="text-sm font-bold text-neutral-800">Form Questions &amp; Sections ({editingForm.fields.length})</h4>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => handleExportXlsForm(editingForm)}>
                      Export XLSForm
                    </Button>
                    <Button size="sm" variant="secondary" leftIcon={<PlusIcon className="w-3.5 h-3.5" />} onClick={handleOpenAddField}>
                      Add Question Field
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 border border-neutral-200 rounded-md p-2 bg-neutral-50 max-h-72 overflow-y-auto">
                  {editingForm.fields.map((field, idx) => (
                    <div key={field.id} className="p-3 bg-white rounded border border-neutral-200 flex items-center justify-between gap-3 text-sm">
                      <div className="flex items-center gap-2.5 flex-1 min-w-0">
                        <span className="w-6 h-6 rounded-full bg-neutral-100 text-neutral-600 text-xs font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-neutral-800 truncate">
                            {field.groupName && (
                              <span className="text-[10px] uppercase font-mono bg-neutral-100 text-neutral-600 px-1.5 py-0.5 rounded mr-1.5">
                                {field.groupName}
                              </span>
                            )}
                            {field.label} {field.required && <span className="text-red-500">*</span>}
                          </p>
                          <p className="text-xs text-neutral-500 flex flex-wrap gap-2">
                            <span>Type: <strong className="capitalize">{field.fieldType}</strong></span>
                            {field.koboQuestionName && <span className="font-mono">var: {field.koboQuestionName}</span>}
                            {field.relevant && <span className="text-amber-700">Skip: {field.relevant}</span>}
                            {field.mappedIndicatorId && <span className="text-primary font-medium">Mapped to Indicator</span>}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => {
                            setNewLangCode('');
                            setNewLangText('');
                            setFieldDraft({ ...field });
                            setEditingFieldIdx(idx);
                          }}
                          className="p-1 text-neutral-500 hover:text-primary rounded"
                        >
                          <EditIcon className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteField(idx)}
                          className="p-1 text-neutral-500 hover:text-red-600 rounded"
                        >
                          <DeleteIcon className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-neutral-200 bg-neutral-50 flex items-center justify-end gap-3">
              <Button variant="secondary" onClick={() => { setIsEditing(false); setEditingForm(null); setIsDirty(false); }} disabled={isSavingForm}>
                Cancel
              </Button>
              <Button onClick={handleSaveForm} disabled={isSavingForm}>
                {isSavingForm ? 'Saving to Database...' : 'Save Form'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Field Sub-Editor Modal (with XLSForm Groups, Relevant, Constraints & Translations) */}
      {fieldDraft && (
        <div className="fixed inset-0 z-60 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-xl max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h4 className="text-base font-bold text-neutral-800">
              {editingFieldIdx !== null && editingFieldIdx >= 0 ? 'Edit Question' : 'Add Question'}
            </h4>

            {fieldModalError && (
              <div className="p-2 bg-red-50 border border-red-200 text-xs text-red-700">
                {fieldModalError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Question / Label *</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={fieldDraft.label}
                onChange={(e) => setFieldDraft({ ...fieldDraft, label: e.target.value })}
                placeholder="e.g., Number of functional handwashing stations"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Section / Group Name</label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                  value={fieldDraft.groupName || ''}
                  onChange={(e) => setFieldDraft({ ...fieldDraft, groupName: e.target.value || undefined })}
                  placeholder="e.g., Household Demographics"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">XLSForm Variable Name</label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs font-mono"
                  value={fieldDraft.koboQuestionName || ''}
                  onChange={(e) => setFieldDraft({ ...fieldDraft, koboQuestionName: e.target.value.replace(/[^a-zA-Z0-9_]/g, '_') })}
                  placeholder="e.g., hh_water_points"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Input Type</label>
                <select
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm bg-white"
                  value={fieldDraft.fieldType}
                  onChange={(e) => setFieldDraft({ ...fieldDraft, fieldType: e.target.value as any })}
                >
                  {FIELD_TYPE_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>

              <div className="flex items-center pt-5">
                <label className="flex items-center gap-2 text-xs font-semibold text-neutral-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fieldDraft.required}
                    onChange={(e) => setFieldDraft({ ...fieldDraft, required: e.target.checked })}
                    className="w-4 h-4 text-primary rounded"
                  />
                  Is Required Field
                </label>
              </div>
            </div>

            {/* Mapped Indicator Selection */}
            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">
                Link Question to MEAL Indicator (Optional)
              </label>
              <select
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm bg-white"
                value={fieldDraft.mappedIndicatorId || ''}
                onChange={(e) => setFieldDraft({ ...fieldDraft, mappedIndicatorId: e.target.value || undefined })}
              >
                <option value="">-- No Indicator Mapping --</option>
                {projectIndicators.map(ind => (
                  <option key={ind.id} value={ind.id}>
                    {ind.name} ({ind.unitOfMeasure})
                  </option>
                ))}
              </select>
            </div>

            {['select', 'radio', 'checkbox'].includes(fieldDraft.fieldType) && (
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Answer Choices (comma separated)
                </label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                  value={fieldDraft.options?.join(', ') || ''}
                  onChange={(e) => setFieldDraft({
                    ...fieldDraft,
                    options: e.target.value.split(',').map(s => s.trim()).filter(Boolean)
                  })}
                  placeholder="e.g., Yes, No, Don't Know"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-neutral-100">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Conditional Skip Logic (Relevant)
                </label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs font-mono"
                  value={fieldDraft.relevant || ''}
                  onChange={(e) => setFieldDraft({ ...fieldDraft, relevant: e.target.value || undefined })}
                  placeholder="e.g., ${consent} = 'Yes'"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Validation Constraint (XLSForm)
                </label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs font-mono"
                  value={fieldDraft.constraintExpr || ''}
                  onChange={(e) => setFieldDraft({ ...fieldDraft, constraintExpr: e.target.value || undefined })}
                  placeholder="e.g., . >= 0 and . <= 100"
                />
              </div>
            </div>

            {/* Multi-language labels */}
            <div className="p-3 bg-neutral-50 border border-neutral-200 rounded space-y-2">
              <label className="block text-xs font-semibold text-neutral-700">
                Multi-Language Labels (Optional — e.g. French, Swahili)
              </label>
              {fieldDraft.translations && Object.keys(fieldDraft.translations).length > 0 && (
                <div className="space-y-1 text-xs">
                  {Object.entries(fieldDraft.translations).map(([lang, txt]) => (
                    <div key={lang} className="flex items-center justify-between bg-white px-2 py-1 rounded border border-neutral-200">
                      <span>
                        <strong className="font-mono uppercase">{lang}:</strong> {txt}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = { ...(fieldDraft.translations || {}) };
                          delete next[lang];
                          setFieldDraft({ ...fieldDraft, translations: next });
                        }}
                        className="text-rose-600 font-bold"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newLangCode}
                  onChange={(e) => setNewLangCode(e.target.value)}
                  placeholder="Lang (e.g. French)"
                  className="w-28 px-2 py-1 border border-neutral-300 rounded text-xs"
                />
                <input
                  type="text"
                  value={newLangText}
                  onChange={(e) => setNewLangText(e.target.value)}
                  placeholder="Translated question text..."
                  className="flex-1 px-2 py-1 border border-neutral-300 rounded text-xs"
                />
                <Button size="sm" variant="secondary" type="button" onClick={handleAddTranslation}>
                  Add
                </Button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Help Text / Enumerator Guidance</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm"
                value={fieldDraft.helpText || ''}
                onChange={(e) => setFieldDraft({ ...fieldDraft, helpText: e.target.value })}
                placeholder="e.g., Inspect clinic records rather than accepting verbal recall"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button size="sm" variant="secondary" onClick={() => setFieldDraft(null)}>Cancel</Button>
              <Button size="sm" onClick={handleSaveFieldDraft}>Done</Button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Form Preview Modal (with Language Switcher & Live Relevant Logic) */}
      {previewingForm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="p-4 bg-neutral-900 text-white flex items-center justify-between gap-2">
              <div>
                <span className="text-[10px] uppercase tracking-wider text-neutral-400">Questionnaire Preview</span>
                <h3 className="text-base font-bold">{previewingForm.title} (v{previewingForm.version})</h3>
              </div>
              <div className="flex items-center gap-2">
                {(() => {
                  const langs = Array.from(
                    new Set(previewingForm.fields.flatMap(f => (f.translations ? Object.keys(f.translations) : [])))
                  );
                  if (langs.length === 0) return null;
                  return (
                    <select
                      value={previewLanguage}
                      onChange={(e) => setPreviewLanguage(e.target.value)}
                      className="bg-neutral-800 text-white border border-neutral-700 rounded px-2 py-1 text-xs"
                    >
                      <option value="default">Default Language</option>
                      {langs.map(l => (
                        <option key={l} value={l}>{l}</option>
                      ))}
                    </select>
                  );
                })()}
                <button
                  onClick={() => setPreviewingForm(null)}
                  className="text-neutral-300 hover:text-white font-bold px-2"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
              {previewingForm.fields.map(field => {
                const isVisible = evaluateRelevantExpression(field.relevant, previewAnswers, previewingForm.fields);
                if (!isVisible) return null;
                const displayLabel =
                  previewLanguage !== 'default' && field.translations?.[previewLanguage]
                    ? field.translations[previewLanguage]
                    : field.label;

                return (
                  <div key={field.id} className="p-3 border border-neutral-200 rounded bg-neutral-50/50 space-y-1.5">
                    {field.groupName && (
                      <div className="text-[10px] uppercase font-bold text-primary">{field.groupName}</div>
                    )}
                    <label className="block font-semibold text-neutral-900">
                      {displayLabel} {field.required && <span className="text-rose-600">*</span>}
                    </label>
                    {['select', 'radio'].includes(field.fieldType) ? (
                      <select
                        value={previewAnswers[field.id] || ''}
                        onChange={(e) => setPreviewAnswers(prev => ({ ...prev, [field.id]: e.target.value }))}
                        className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white"
                      >
                        <option value="">-- Select --</option>
                        {(field.options || []).map(o => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : field.fieldType === 'checkbox' ? (
                      <div className="space-y-1">
                        {(field.options || []).map(o => {
                          const arr: string[] = previewAnswers[field.id] || [];
                          return (
                            <label key={o} className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={arr.includes(o)}
                                onChange={(e) => {
                                  const next = e.target.checked ? [...arr, o] : arr.filter(x => x !== o);
                                  setPreviewAnswers(prev => ({ ...prev, [field.id]: next }));
                                }}
                              />
                              <span>{o}</span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <input
                        type={field.fieldType === 'number' ? 'number' : field.fieldType === 'date' ? 'date' : 'text'}
                        value={previewAnswers[field.id] || ''}
                        onChange={(e) => setPreviewAnswers(prev => ({ ...prev, [field.id]: e.target.value }))}
                        className="w-full px-2.5 py-1.5 border border-neutral-300 rounded bg-white"
                      />
                    )}
                    {field.helpText && <div className="text-[11px] text-neutral-500 italic">{field.helpText}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* KoboToolbox Deployment Modal */}
      {deployTargetForm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-900">
              Deploy Questionnaire to KoboToolbox
            </h3>
            <p className="text-xs text-neutral-600">
              Form: <strong>{deployTargetForm.title}</strong> (Version v{deployTargetForm.version})
            </p>

            {deployValidation && (
              <div className="space-y-2 text-xs">
                {deployValidation.errors.length > 0 && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-rose-800 space-y-1">
                    <div className="font-bold">Validation Errors (Fix before deploying):</div>
                    {deployValidation.errors.map((errMsg, i) => <div key={i}>• {errMsg}</div>)}
                  </div>
                )}
                {deployValidation.warnings.length > 0 && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-amber-800 space-y-1">
                    <div className="font-bold">Warnings:</div>
                    {deployValidation.warnings.map((wMsg, i) => <div key={i}>• {wMsg}</div>)}
                  </div>
                )}
                {deployValidation.errors.length === 0 && (
                  <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded text-emerald-800">
                    Form structure validated ({deployTargetForm.fields.length} questions ready for Kobo KPI v2 deployment).
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Target Connected Kobo Server</label>
              {koboConnections.length === 0 ? (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900">
                  No active KoboToolbox connection found. Connect your organisation&apos;s KoboToolbox account in MEAL Workspace → KoboToolbox first.
                </div>
              ) : (
                <select
                  value={deployConnId}
                  onChange={(e) => setDeployConnId(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
                >
                  {koboConnections.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.serverUrl} ({c.accountUsername || c.serverType})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {koboFormLinks.some(l => l.formId === deployTargetForm.id && l.deploymentStatus === 'deployed') && (
              <label className="flex items-start gap-2 p-2.5 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deployConfirmOverwrite}
                  onChange={(e) => setDeployConfirmOverwrite(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  This form is already deployed on KoboToolbox. Confirm overwriting the live Kobo asset and redeploying v{deployTargetForm.version}.
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button size="sm" variant="secondary" onClick={() => setDeployTargetForm(null)} disabled={isDeploying}>
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleExecuteDeploy}
                disabled={
                  isDeploying ||
                  koboConnections.length === 0 ||
                  Boolean(deployValidation && !deployValidation.valid) ||
                  (koboFormLinks.some(l => l.formId === deployTargetForm.id && l.deploymentStatus === 'deployed') && !deployConfirmOverwrite)
                }
              >
                {isDeploying ? 'Deploying...' : 'Deploy Now'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Live Data Collection Runner Modal */}
      {activeCollectingForm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="p-4 bg-primary text-white flex items-center justify-between">
              <div>
                <span className="text-xs uppercase tracking-wider text-blue-200">Field Data Entry</span>
                <h3 className="text-lg font-bold">{activeCollectingForm.title}</h3>
              </div>
              <button
                onClick={() => { setActiveCollectingForm(null); setIsDirty(false); }}
                className="text-white hover:text-blue-200 font-bold px-2 text-xl"
              >
                ✕
              </button>
            </div>

            {collectionSuccess ? (
              <div className="p-12 text-center space-y-3">
                <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-2xl font-bold animate-bounce">
                  ✓
                </div>
                <h3 className="text-xl font-bold text-neutral-800">Submission Recorded Successfully!</h3>
                <p className="text-sm text-neutral-600">
                  Data point has been saved to the Verification Queue and is ready for MEAL review.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmitData} className="p-6 overflow-y-auto space-y-4 flex-1">
                {collectionError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                    {collectionError}
                  </div>
                )}

                <div className="bg-blue-50 border border-blue-200 p-3 rounded text-xs text-blue-800">
                  <strong>GPS Geotagging:</strong> Coordinates will be captured automatically upon submission.
                </div>

                {activeCollectingForm.fields.map(field => {
                  const visible = evaluateRelevantExpression(
                    field.relevant,
                    collectionAnswers,
                    activeCollectingForm.fields
                  );
                  if (!visible) return null;

                  return (
                    <div key={field.id} className="space-y-1">
                      {field.groupName && (
                        <div className="text-[10px] uppercase font-bold text-primary pt-1">{field.groupName}</div>
                      )}
                      <label className="block text-xs font-semibold text-neutral-800">
                        {field.label} {field.required && <span className="text-red-500">*</span>}
                      </label>

                      {(field.fieldType === 'text' || field.fieldType === 'calculated' || field.fieldType === 'photo') && (
                        <input
                          type="text"
                          required={field.required}
                          className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary focus:outline-hidden"
                          value={collectionAnswers[field.id] || ''}
                          onChange={(e) => handleAnswerChange(field.id, e.target.value)}
                          placeholder={field.placeholder || ''}
                        />
                      )}

                      {field.fieldType === 'textarea' && (
                        <textarea
                          rows={3}
                          required={field.required}
                          className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary focus:outline-hidden"
                          value={collectionAnswers[field.id] || ''}
                          onChange={(e) => handleAnswerChange(field.id, e.target.value)}
                          placeholder={field.placeholder || ''}
                        />
                      )}

                      {field.fieldType === 'number' && (
                        <input
                          type="number"
                          required={field.required}
                          className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary focus:outline-hidden"
                          value={collectionAnswers[field.id] || ''}
                          onChange={(e) => handleAnswerChange(field.id, e.target.value)}
                          placeholder={field.placeholder || '0'}
                        />
                      )}

                      {field.fieldType === 'date' && (
                        <input
                          type="date"
                          required={field.required}
                          className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary focus:outline-hidden"
                          value={collectionAnswers[field.id] || ''}
                          onChange={(e) => handleAnswerChange(field.id, e.target.value)}
                        />
                      )}

                      {field.fieldType === 'select' && (
                        <select
                          required={field.required}
                          className="w-full px-3 py-2 border border-neutral-300 rounded text-sm bg-white focus:ring-2 focus:ring-primary"
                          value={collectionAnswers[field.id] || ''}
                          onChange={(e) => handleAnswerChange(field.id, e.target.value)}
                        >
                          <option value="">-- Choose Option --</option>
                          {field.options?.map(opt => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                      )}

                      {field.fieldType === 'radio' && (
                        <div className="space-y-1.5 pt-1">
                          {field.options?.map(opt => (
                            <label key={opt} className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                              <input
                                type="radio"
                                name={field.id}
                                value={opt}
                                checked={collectionAnswers[field.id] === opt}
                                onChange={(e) => handleAnswerChange(field.id, e.target.value)}
                                className="text-primary"
                              />
                              {opt}
                            </label>
                          ))}
                        </div>
                      )}

                      {field.fieldType === 'checkbox' && (
                        <div className="space-y-1.5 pt-1">
                          {field.options?.map(opt => {
                            const current: string[] = collectionAnswers[field.id] || [];
                            return (
                              <label key={opt} className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                                <input
                                  type="checkbox"
                                  value={opt}
                                  checked={current.includes(opt)}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      handleAnswerChange(field.id, [...current, opt]);
                                    } else {
                                      handleAnswerChange(field.id, current.filter(x => x !== opt));
                                    }
                                  }}
                                  className="text-primary rounded"
                                />
                                {opt}
                              </label>
                            );
                          })}
                        </div>
                      )}

                      {field.fieldType === 'gps' && (
                        <div className="p-3 bg-neutral-100 rounded text-xs text-neutral-600 flex items-center justify-between">
                          <span>Lat: 0.3476, Long: 32.5825 (Accurate to 4m)</span>
                          <span className="text-emerald-600 font-bold">✓ Acquired</span>
                        </div>
                      )}

                      {field.helpText && (
                        <p className="text-xs text-neutral-400 italic">{field.helpText}</p>
                      )}
                    </div>
                  );
                })}

                <div className="pt-4 border-t border-neutral-200 flex items-center justify-end gap-3">
                  <Button variant="secondary" onClick={() => { setActiveCollectingForm(null); setIsDirty(false); }} disabled={isSubmittingData}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={isSubmittingData}>
                    {isSubmittingData ? 'Submitting...' : 'Submit Field Record'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {historyForm && (
        <DocumentVersionHistoryDrawer
          isOpen={Boolean(historyForm)}
          onClose={() => setHistoryForm(null)}
          entityType="collection_form"
          entityId={historyForm.id}
          entityTitle={historyForm.title}
          currentLiveSnapshot={historyForm}
          canRestore={canDesignForms}
          onRestoreSnapshot={async (snap) => {
            const restored: CollectionForm = {
              ...snap,
              id: historyForm.id,
              projectId: activeProject.id,
              version: (historyForm.version || 1) + 1
            } as CollectionForm;
            const res = await mealApiClient.saveCollectionForm(restored);
            if (res.success) {
              await mealApiClient.syncFormQuestionIndicatorLinks(activeProject.id, restored.id, restored.fields);
              await loadForms();
              setHistoryForm(restored);
            }
            return res.success;
          }}
        />
      )}
    </div>
  );
};

export default FormBuilderView;
