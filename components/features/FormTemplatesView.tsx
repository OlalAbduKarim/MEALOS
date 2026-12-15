import React, { useState } from 'react';
import {
  Questionnaire,
  QuestionnaireQuestion,
  QuestionnaireQuestionType,
  QuestionnaireSection
} from '../../types';
import { Project } from '../../types';
import { DocumentDuplicateIcon } from '../../constants';
import {
  DEFAULT_QUESTIONNAIRE_SETTINGS,
  fieldStudioService
} from '../../services/fieldStudioService';
import { fieldOfflineSync } from '../../services/fieldOfflineDb';
import {
  applySmartValidationDefaults,
  sanitizeQuestionKey
} from '../../utils/questionnaireEngine';
import { accessControl } from '../../services/authService';
import Card from '../ui/Card';
import Button from '../ui/Button';

interface FormTemplatesViewProps {
  activeProject: Project | null;
  onUseTemplateComplete?: (createdQuestionnaireId?: string) => void;
}

interface TemplateQuestionSpec {
  key: string;
  label: string;
  type: QuestionnaireQuestionType;
  required: boolean;
  helperText?: string;
  placeholder?: string;
  options?: string[];
  displayVariant?: 'radio' | 'dropdown';
  gridRows?: Array<{ key: string; label: string }>;
  gridColumns?: string[];
  ratingMax?: number;
}

interface TemplateSectionSpec {
  title: string;
  description: string;
  questions: TemplateQuestionSpec[];
}

interface FormTemplateSpec {
  id: string;
  name: string;
  category: string;
  description: string;
  sections: TemplateSectionSpec[];
}

export const STANDARD_FORM_TEMPLATES: FormTemplateSpec[] = [
  {
    id: 'kap',
    name: 'KAP Survey Template',
    category: 'Outcome & Behaviour',
    description:
      'Multi-section Knowledge, Attitudes, and Practices survey with respondent demographics, Likert matrix grid, and GPS capture.',
    sections: [
      {
        title: 'Section 1: Consent & Respondent Profile',
        description: 'Verify informed consent and core demographic disaggregation.',
        questions: [
          {
            key: 'respondent_id',
            label: 'Respondent Code / ID',
            type: 'short_text',
            required: true,
            placeholder: 'e.g., KAP-001'
          },
          {
            key: 'consent_given',
            label: 'Does the respondent consent to participate?',
            type: 'single_choice',
            required: true,
            displayVariant: 'radio',
            options: ['Yes', 'No']
          },
          {
            key: 'gender',
            label: 'Gender',
            type: 'single_choice',
            required: true,
            displayVariant: 'dropdown',
            options: ['Female', 'Male', 'Other', 'Prefer not to say']
          },
          {
            key: 'age_years',
            label: 'Age (Years)',
            type: 'age',
            required: true
          }
        ]
      },
      {
        title: 'Section 2: Knowledge, Attitudes & Practices',
        description: 'Assess service awareness, attitude statements, and adopted practices.',
        questions: [
          {
            key: 'aware_of_services',
            label: 'Aware of programme services?',
            type: 'single_choice',
            required: true,
            displayVariant: 'radio',
            options: ['Yes', 'No', 'Unsure']
          },
          {
            key: 'attitudes_likert_grid',
            label: 'Rate agreement with the following programme statements',
            type: 'multiple_choice_grid',
            required: false,
            gridRows: [
              { key: 'service_accessible', label: 'Services are easy to access in my community' },
              { key: 'staff_respectful', label: 'Staff treat participants with dignity and respect' },
              { key: 'guidance_useful', label: 'Information shared is practical and useful' }
            ],
            gridColumns: ['Strongly Disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly Agree']
          },
          {
            key: 'practices_adopted',
            label: 'Practices adopted in past 30 days',
            type: 'multiple_choice',
            required: false,
            options: [
              'Regular hygiene practice',
              'Attended community session',
              'Shared guidance with household'
            ]
          },
          {
            key: 'enumeration_gps',
            label: 'Enumeration Location (GPS)',
            type: 'gps',
            required: false
          }
        ]
      }
    ]
  },
  {
    id: 'household',
    name: 'Household Interview Form',
    category: 'Baseline / Endline',
    description:
      'Standard household roster, primary livelihoods, water access tracking, and field enumerator observations.',
    sections: [
      {
        title: 'Section 1: Household Identification',
        description: 'Record household identifiers and interview date.',
        questions: [
          {
            key: 'hh_code',
            label: 'Household Code',
            type: 'short_text',
            required: true,
            placeholder: 'HH-0001'
          },
          {
            key: 'interview_date',
            label: 'Interview Date',
            type: 'date',
            required: true
          },
          {
            key: 'head_gender',
            label: 'Head of Household Gender',
            type: 'single_choice',
            required: true,
            displayVariant: 'radio',
            options: ['Female', 'Male']
          },
          {
            key: 'household_size',
            label: 'Total Household Members',
            type: 'number',
            required: true
          }
        ]
      },
      {
        title: 'Section 2: Livelihoods & Essential Services',
        description: 'Capture household income resilience and water access.',
        questions: [
          {
            key: 'primary_income',
            label: 'Primary Income Source',
            type: 'single_choice',
            required: true,
            displayVariant: 'dropdown',
            options: [
              'Agriculture',
              'Small Trade',
              'Casual Labour',
              'Salaried',
              'Remittances / Assistance',
              'None'
            ]
          },
          {
            key: 'safe_water_access',
            label: 'Access to Safe Drinking Water',
            type: 'single_choice',
            required: true,
            displayVariant: 'radio',
            options: ['Yes - Year-round', 'Seasonal Only', 'No']
          },
          {
            key: 'enumerator_notes',
            label: 'Enumerator Field Observations',
            type: 'long_text',
            required: false
          }
        ]
      }
    ]
  },
  {
    id: 'checklist',
    name: 'Facility / Activity Observation Checklist',
    category: 'Process & DQA',
    description:
      'Structured quality assurance checklist for site visits, distributions, or training sessions with photo evidence.',
    sections: [
      {
        title: 'Section 1: Site Visit Details & Compliance',
        description: 'Verify attendance, standards compliance, and safeguarding signage.',
        questions: [
          {
            key: 'site_name',
            label: 'Facility or Site Name',
            type: 'short_text',
            required: true
          },
          {
            key: 'observation_date',
            label: 'Observation Date',
            type: 'date',
            required: true
          },
          {
            key: 'participants_present',
            label: 'Participants Present',
            type: 'number',
            required: true
          },
          {
            key: 'quality_standards_met',
            label: 'Core Quality Standards Met?',
            type: 'single_choice',
            required: true,
            displayVariant: 'radio',
            options: ['Fully Met', 'Partially Met', 'Not Met']
          },
          {
            key: 'safeguarding_signage',
            label: 'Safeguarding & Feedback Signage Visible?',
            type: 'single_choice',
            required: true,
            displayVariant: 'radio',
            options: ['Yes', 'No']
          },
          {
            key: 'site_photo',
            label: 'Site / Activity Verification Photo',
            type: 'image',
            required: false
          },
          {
            key: 'corrective_actions',
            label: 'Immediate Corrective Actions Required',
            type: 'long_text',
            required: false
          }
        ]
      }
    ]
  },
  {
    id: 'fgd_guide',
    name: 'Focus Group Discussion (FGD) Guide',
    category: 'Qualitative Evidence',
    description:
      'Capture group composition, participatory themes, audio testimony, and adaptation recommendations.',
    sections: [
      {
        title: 'Section 1: Session Profile & Qualitative Notes',
        description: 'Document community group composition and emerging insights.',
        questions: [
          {
            key: 'community_district',
            label: 'Community / District',
            type: 'short_text',
            required: true
          },
          {
            key: 'session_date',
            label: 'Session Date',
            type: 'date',
            required: true
          },
          {
            key: 'participant_group',
            label: 'Participant Group Profile',
            type: 'single_choice',
            required: true,
            displayVariant: 'dropdown',
            options: ['Women', 'Men', 'Youth', 'Community Leaders', 'Mixed Group']
          },
          {
            key: 'participant_count',
            label: 'Number of Participants',
            type: 'number',
            required: true
          },
          {
            key: 'emerging_themes',
            label: 'Key Emerging Themes & Quotes',
            type: 'long_text',
            required: true
          },
          {
            key: 'session_audio',
            label: 'Optional FGD Audio Recording / Summary Voice Note',
            type: 'audio',
            required: false
          },
          {
            key: 'programme_adjustments',
            label: 'Recommended Programme Adjustments',
            type: 'long_text',
            required: false
          }
        ]
      }
    ]
  }
];

export const buildQuestionnaireFromTemplate = (
  template: FormTemplateSpec,
  project: Project
): Questionnaire => {
  const usedKeys: string[] = [];

  const sections: QuestionnaireSection[] = template.sections.map(sec => {
    const questions: QuestionnaireQuestion[] = sec.questions.map(qSpec => {
      const cleanKey = sanitizeQuestionKey(qSpec.key || qSpec.label, usedKeys);
      usedKeys.push(cleanKey);

      const baseQ: QuestionnaireQuestion = {
        id: crypto.randomUUID(),
        key: cleanKey,
        label: qSpec.label,
        type: qSpec.type,
        required: qSpec.required,
        helperText: qSpec.helperText,
        placeholder: qSpec.placeholder,
        options: qSpec.options ? [...qSpec.options] : undefined,
        displayVariant: qSpec.displayVariant,
        gridRows: qSpec.gridRows
          ? qSpec.gridRows.map(r => ({
              id: crypto.randomUUID(),
              key: r.key,
              label: r.label
            }))
          : undefined,
        gridColumns: qSpec.gridColumns ? [...qSpec.gridColumns] : undefined,
        ratingMax: qSpec.ratingMax
      };

      const smartVal = applySmartValidationDefaults(baseQ);
      if (Object.keys(smartVal).length > 0) {
        baseQ.validation = smartVal;
      }

      return baseQ;
    });

    return {
      id: crypto.randomUUID(),
      title: sec.title,
      description: sec.description,
      questions
    };
  });

  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    title: `${template.name} (${project.code || project.name})`,
    description: template.description,
    status: 'draft',
    schema: { sections },
    settings: { ...DEFAULT_QUESTIONNAIRE_SETTINGS }
  };
};

const FormTemplatesView: React.FC<FormTemplatesViewProps> = ({
  activeProject,
  onUseTemplateComplete
}) => {
  const [previewTemplate, setPreviewTemplate] = useState<FormTemplateSpec | null>(null);
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const canCreateForms = accessControl.canMutateIndicator();

  const handleUseTemplate = async (template: FormTemplateSpec) => {
    if (!activeProject) {
      setFeedback({
        type: 'error',
        message: 'Select an active project first to create a questionnaire from this template.'
      });
      return;
    }
    if (!canCreateForms) {
      setFeedback({
        type: 'error',
        message: 'Your role does not have permission to create questionnaires.'
      });
      return;
    }

    setCreatingId(template.id);
    setFeedback(null);

    const newQuestionnaire = buildQuestionnaireFromTemplate(template, activeProject);
    const res = await fieldStudioService.saveQuestionnaire(newQuestionnaire);
    setCreatingId(null);

    if (!res.success || !res.data) {
      setFeedback({
        type: 'error',
        message: res.error || 'Failed to create questionnaire in Supabase.'
      });
      return;
    }

    // Keep offline Dexie cache synced immediately
    try {
      const existingCached = await fieldOfflineSync.getCachedQuestionnaires(activeProject.id);
      await fieldOfflineSync.cacheQuestionnaires(activeProject.id, [
        res.data,
        ...existingCached.filter(q => q.id !== res.data!.id)
      ]);
    } catch {
      // non-fatal offline cache notice
    }

    setPreviewTemplate(null);
    setFeedback({
      type: 'success',
      message: `Created "${res.data.title}" directly in Questionnaire Studio.`
    });

    if (onUseTemplateComplete) {
      onUseTemplateComplete(res.data.id);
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
                  ? `Preview and clone ready-to-collect questionnaires directly into "${activeProject.name}" inside Questionnaire Studio.`
                  : 'Select a project to clone a template into Questionnaire Studio.'}
              </p>
            </div>
          </div>
          {onUseTemplateComplete && activeProject && (
            <Button size="sm" variant="secondary" onClick={() => onUseTemplateComplete()}>
              Open Form Studio &rarr;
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
          {STANDARD_FORM_TEMPLATES.map(template => {
            const totalQuestions = template.sections.reduce(
              (sum, sec) => sum + sec.questions.length,
              0
            );
            return (
              <Card
                key={template.id}
                className="bg-white border border-neutral-200 hover:border-primary-300 transition-colors"
              >
                <div className="flex flex-col justify-between h-full space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-mono uppercase font-semibold text-primary-700">
                        {template.category}
                      </span>
                      <span className="text-[11px] font-mono text-neutral-500">
                        {template.sections.length} section{template.sections.length > 1 ? 's' : ''} ·{' '}
                        {totalQuestions} questions
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-neutral-900 mb-1">{template.name}</h3>
                    <p className="text-xs text-neutral-600 leading-relaxed">
                      {template.description}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-neutral-100 flex items-center justify-end gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setPreviewTemplate(template)}
                    >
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
            );
          })}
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

            <div className="overflow-y-auto space-y-3 pr-1">
              {previewTemplate.sections.map((sec, sIdx) => (
                <div key={sIdx} className="space-y-2">
                  <div className="text-xs font-bold text-primary-700 uppercase tracking-wide">
                    {sec.title}
                  </div>
                  {sec.questions.map((field, idx) => (
                    <div
                      key={field.key}
                      className="p-2.5 rounded border border-neutral-200 bg-neutral-50 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-neutral-900">
                          {idx + 1}. {field.label}
                          {field.required && <span className="text-rose-600 ml-1">*</span>}
                        </span>
                        <span className="font-mono text-[11px] text-neutral-500 uppercase">
                          {field.type.replace(/_/g, ' ')}
                        </span>
                      </div>
                      {field.options && field.options.length > 0 && (
                        <div className="text-[11px] text-neutral-600 mt-1">
                          Options: {field.options.join(' · ')}
                        </div>
                      )}
                      {field.gridRows && field.gridRows.length > 0 && (
                        <div className="text-[11px] text-neutral-600 mt-1">
                          Grid Rows: {field.gridRows.map(r => r.label).join(' · ')}
                        </div>
                      )}
                    </div>
                  ))}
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
                {creatingId === previewTemplate.id
                  ? 'Creating...'
                  : 'Create Questionnaire From Template'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FormTemplatesView;
