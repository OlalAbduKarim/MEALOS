import React, { useState } from 'react';
import { CollectionForm, FormField, Project } from '../../types';
import { DocumentDuplicateIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import Card from '../ui/Card';
import Button from '../ui/Button';

interface FormTemplatesViewProps {
  activeProject: Project | null;
  onUseTemplateComplete?: () => void;
}

interface FormTemplateSpec {
  id: string;
  name: string;
  category: string;
  description: string;
  fields: FormField[];
}

const STANDARD_FORM_TEMPLATES: FormTemplateSpec[] = [
  {
    id: 'kap',
    name: 'KAP Survey Template',
    category: 'Outcome & Behaviour',
    description: 'Knowledge, Attitudes, and Practices survey with respondent demographics, Likert items, and GPS.',
    fields: [
      { id: 'kap_resp_id', label: 'Respondent ID', fieldType: 'text', required: true, placeholder: 'e.g., KAP-001' },
      { id: 'kap_gender', label: 'Gender', fieldType: 'select', required: true, options: ['Female', 'Male', 'Other', 'Prefer not to say'] },
      { id: 'kap_age', label: 'Age (Years)', fieldType: 'number', required: true, minValue: 10, maxValue: 110 },
      { id: 'kap_heard', label: 'Aware of programme services?', fieldType: 'radio', required: true, options: ['Yes', 'No', 'Unsure'] },
      { id: 'kap_knowledge_score', label: 'Knowledge Assessment Score (0-10)', fieldType: 'number', required: true, minValue: 0, maxValue: 10 },
      { id: 'kap_practice', label: 'Practices adopted in past 30 days', fieldType: 'checkbox', required: false, options: ['Regular hygiene practice', 'Attended community session', 'Shared guidance with household'] },
      { id: 'kap_gps', label: 'Enumeration Location (GPS)', fieldType: 'gps', required: false }
    ]
  },
  {
    id: 'household',
    name: 'Household Interview Form',
    category: 'Baseline / Endline',
    description: 'Standard household roster, vulnerability indicators, livelihoods, and access tracking.',
    fields: [
      { id: 'hh_code', label: 'Household Code', fieldType: 'text', required: true, placeholder: 'HH-0001' },
      { id: 'hh_date', label: 'Interview Date', fieldType: 'date', required: true },
      { id: 'hh_head_gender', label: 'Head of Household Gender', fieldType: 'radio', required: true, options: ['Female', 'Male'] },
      { id: 'hh_size', label: 'Total Household Members', fieldType: 'number', required: true, minValue: 1, maxValue: 40 },
      { id: 'hh_income', label: 'Primary Income Source', fieldType: 'select', required: true, options: ['Agriculture', 'Small Trade', 'Casual Labour', 'Salaried', 'Remittances / Assistance', 'None'] },
      { id: 'hh_water', label: 'Access to Safe Drinking Water', fieldType: 'radio', required: true, options: ['Yes - Year-round', 'Seasonal Only', 'No'] },
      { id: 'hh_notes', label: 'Enumerator Field Observations', fieldType: 'textarea', required: false }
    ]
  },
  {
    id: 'checklist',
    name: 'Facility / Activity Observation Checklist',
    category: 'Process & DQA',
    description: 'Structured quality assurance checklist for site visits, distributions, or training sessions.',
    fields: [
      { id: 'obs_site', label: 'Facility or Site Name', fieldType: 'text', required: true },
      { id: 'obs_date', label: 'Observation Date', fieldType: 'date', required: true },
      { id: 'obs_participants', label: 'Participants Present', fieldType: 'number', required: true, minValue: 0 },
      { id: 'obs_standards', label: 'Core Quality Standards Met?', fieldType: 'radio', required: true, options: ['Fully Met', 'Partially Met', 'Not Met'] },
      { id: 'obs_safeguarding', label: 'Safeguarding & Feedback Signage Visible?', fieldType: 'radio', required: true, options: ['Yes', 'No'] },
      { id: 'obs_actions', label: 'Immediate Corrective Actions Required', fieldType: 'textarea', required: false }
    ]
  },
  {
    id: 'fgd_guide',
    name: 'Focus Group Discussion (FGD) Guide',
    category: 'Qualitative Evidence',
    description: 'Capture group composition, participatory themes, community feedback, and adaptation ideas.',
    fields: [
      { id: 'fgd_community', label: 'Community / District', fieldType: 'text', required: true },
      { id: 'fgd_date', label: 'Session Date', fieldType: 'date', required: true },
      { id: 'fgd_group', label: 'Participant Group Profile', fieldType: 'select', required: true, options: ['Women', 'Men', 'Youth', 'Community Leaders', 'Mixed Group'] },
      { id: 'fgd_count', label: 'Number of Participants', fieldType: 'number', required: true, minValue: 2, maxValue: 50 },
      { id: 'fgd_themes', label: 'Key Emerging Themes & Quotes', fieldType: 'textarea', required: true },
      { id: 'fgd_recs', label: 'Recommended Programme Adjustments', fieldType: 'textarea', required: false }
    ]
  }
];

const FormTemplatesView: React.FC<FormTemplatesViewProps> = ({ activeProject, onUseTemplateComplete }) => {
  const [previewTemplate, setPreviewTemplate] = useState<FormTemplateSpec | null>(null);
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const canCreateForms = accessControl.canMutateIndicator();

  const handleUseTemplate = async (template: FormTemplateSpec) => {
    if (!activeProject) {
      setFeedback({ type: 'error', message: 'Select an active project first to create a form from this template.' });
      return;
    }
    if (!canCreateForms) {
      setFeedback({ type: 'error', message: 'Your role does not have permission to create forms.' });
      return;
    }

    setCreatingId(template.id);
    setFeedback(null);

    const newForm: CollectionForm = {
      id: `form_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      projectId: activeProject.id,
      title: `${template.name} (${activeProject.code || activeProject.name})`,
      description: template.description,
      version: 1,
      status: 'draft',
      fields: template.fields.map((f, idx) => ({
        ...f,
        id: `${f.id}_${idx + 1}`
      })),
      createdAt: new Date().toISOString()
    };

    const res = await mealApiClient.saveCollectionForm(newForm);
    setCreatingId(null);

    if (!res.success) {
      setFeedback({ type: 'error', message: res.error || 'Failed to create form in Supabase.' });
      return;
    }

    setPreviewTemplate(null);
    setFeedback({ type: 'success', message: `Created "${newForm.title}" in Form Builder.` });
    if (onUseTemplateComplete) {
      onUseTemplateComplete();
    }
  };

  return (
    <div className="p-4 sm:p-6 bg-neutral-50 min-h-[calc(100vh-200px)] space-y-4">
      <Card className="w-full">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-neutral-200 pb-4 mb-5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-primary-50 text-primary">
              <DocumentDuplicateIcon className="w-7 h-7" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-neutral-900">Standard MEAL Form Templates</h2>
              <p className="text-xs text-neutral-600 mt-0.5">
                {activeProject
                  ? `Preview and clone ready-to-collect questionnaires directly into "${activeProject.name}".`
                  : 'Select a project to clone a template into Form Builder.'}
              </p>
            </div>
          </div>
          {onUseTemplateComplete && activeProject && (
            <Button size="sm" variant="secondary" onClick={() => onUseTemplateComplete()}>
              Open Form Builder &rarr;
            </Button>
          )}
        </div>

        {feedback && (
          <div
            className={`mb-4 px-4 py-2.5 rounded-md text-xs border ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.message}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {STANDARD_FORM_TEMPLATES.map(template => (
            <Card key={template.id} className="bg-white border border-neutral-200 hover:border-primary-300 transition-colors">
              <div className="flex flex-col justify-between h-full space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[11px] font-mono uppercase font-semibold text-primary-700">
                      {template.category}
                    </span>
                    <span className="text-[11px] font-mono text-neutral-500">
                      {template.fields.length} questions
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-neutral-900 mb-1">{template.name}</h3>
                  <p className="text-xs text-neutral-600 leading-relaxed">{template.description}</p>
                </div>

                <div className="pt-2 border-t border-neutral-100 flex items-center justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setPreviewTemplate(template)}>
                    Preview Fields
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!activeProject || !canCreateForms || creatingId === template.id}
                    onClick={() => handleUseTemplate(template)}
                  >
                    {creatingId === template.id ? 'Creating...' : 'Use Template'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </Card>

      {previewTemplate && (
        <div className="fixed inset-0 z-[105] bg-neutral-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-neutral-200 shadow-2xl max-w-xl w-full p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-neutral-900">{previewTemplate.name}</h3>
                <p className="text-xs text-neutral-500">{previewTemplate.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTemplate(null)}
                className="text-neutral-500 hover:text-neutral-900 text-lg cursor-pointer"
              >
                &times;
              </button>
            </div>

            <div className="overflow-y-auto space-y-2 pr-1">
              {previewTemplate.fields.map((field, idx) => (
                <div key={field.id} className="p-2.5 rounded border border-neutral-200 bg-neutral-50 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-neutral-900">
                      {idx + 1}. {field.label}
                      {field.required && <span className="text-rose-600 ml-1">*</span>}
                    </span>
                    <span className="font-mono text-[11px] text-neutral-500 uppercase">{field.fieldType}</span>
                  </div>
                  {field.options && field.options.length > 0 && (
                    <div className="text-[11px] text-neutral-600 mt-1">
                      Options: {field.options.join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200">
              <Button size="sm" variant="secondary" onClick={() => setPreviewTemplate(null)}>
                Close
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!activeProject || !canCreateForms || creatingId === previewTemplate.id}
                onClick={() => handleUseTemplate(previewTemplate)}
              >
                {creatingId === previewTemplate.id ? 'Creating...' : 'Create Form From Template'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FormTemplatesView;
