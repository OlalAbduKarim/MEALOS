
import React, { useState, useEffect } from 'react';
import { Indicator, IndicatorDataType, Option, AggregationType, ProjectObjective } from '../types';
import { parsePersistedStatusThresholds, resolveStatusThresholds, normalizeIndicatorDataType } from '../utils/mneUtils';
import { mealApiClient } from '../services/apiClient';
import Modal from './ui/Modal';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import Select from './ui/Select';
import Button from './ui/Button';

interface IndicatorFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (indicatorData: Omit<Indicator, 'id' | 'projectId'> | Indicator) => void;
  initialData?: Indicator;
  projectId: string;
}

const IndicatorForm: React.FC<IndicatorFormProps> = ({ isOpen, onClose, onSubmit, initialData, projectId }) => {
  const getInitialState = () => {
    const existingThresholds = parsePersistedStatusThresholds(initialData?.statusThresholds);
    const initialThresholds = existingThresholds || resolveStatusThresholds(undefined);
    return {
      name: initialData?.name || '',
      description: initialData?.description || '',
      unitOfMeasure: initialData?.unitOfMeasure || '',
      dataType: initialData?.dataType ? normalizeIndicatorDataType(initialData.dataType) : IndicatorDataType.Numeric,
      targetValue: initialData?.targetValue ?? '',
      baselineValue: initialData?.baselineValue ?? '',
      directionality: initialData?.directionality || 'higher_is_better',
      calculationFormula: initialData?.calculationFormula || '',
      aggregationType: initialData?.aggregationType || AggregationType.NONE,
      dependsOnIndicatorIds: initialData?.dependsOnIndicatorIds?.join(', ') || '',
      disaggregationCategories: initialData?.disaggregationCategories?.join(', ') || '',
      minValue: initialData?.minValue ?? '',
      maxValue: initialData?.maxValue ?? '',
      offTrackLessThanInput: String(initialThresholds.offTrackLessThan),
      atRiskLessThanInput: String(initialThresholds.atRiskLessThan),
      objectiveId: initialData?.objectiveId || '',
      frameworkLevel: initialData?.frameworkLevel || '',
      collectionMethod: initialData?.collectionMethod || '',
    };
  };

  const [formData, setFormData] = useState(getInitialState());
  const [objectives, setObjectives] = useState<ProjectObjective[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormData(getInitialState());
      setFormError(null);
      setIsSubmitting(false);
      if (projectId) {
        mealApiClient.getProjectObjectives(projectId).then(res => {
          if (res.success && res.data) {
            setObjectives(res.data);
          }
        }).catch(() => {});
      }
    }
  }, [initialData, isOpen, projectId]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    let finalTargetValue: string | number = formData.targetValue;
    if (formData.dataType === IndicatorDataType.Numeric || formData.dataType === IndicatorDataType.Percentage) {
        finalTargetValue = parseFloat(String(formData.targetValue));
        if (isNaN(finalTargetValue)) {
            setFormError("Target value must be a valid number for Numeric or Percentage types.");
            return;
        }
    }

    const parsedOffTrack = parseFloat(formData.offTrackLessThanInput);
    const parsedAtRisk = parseFloat(formData.atRiskLessThanInput);
    if (!Number.isFinite(parsedOffTrack) || !Number.isFinite(parsedAtRisk)) {
      setFormError("Both 'Off Track Less Than' and 'At Risk Less Than' thresholds must be valid numbers.");
      return;
    }
    if (parsedOffTrack < 0 || parsedAtRisk < 0) {
      setFormError("Status thresholds cannot be negative.");
      return;
    }
    if (parsedOffTrack >= parsedAtRisk) {
      setFormError("'Off Track Less Than' threshold must be lower than 'At Risk Less Than' threshold.");
      return;
    }

    const parsedBaseline = formData.baselineValue !== '' ? parseFloat(String(formData.baselineValue)) : undefined;

    const {
      offTrackLessThanInput: _offInput,
      atRiskLessThanInput: _atRiskInput,
      ...restFormData
    } = formData;

    const indicatorPayload = {
      ...restFormData,
      targetValue: finalTargetValue,
      baselineValue: parsedBaseline !== undefined && Number.isFinite(parsedBaseline) ? parsedBaseline : 0,
      directionality: formData.directionality as Indicator['directionality'],
      minValue: formData.minValue !== '' ? parseFloat(String(formData.minValue)) : undefined,
      maxValue: formData.maxValue !== '' ? parseFloat(String(formData.maxValue)) : undefined,
      dependsOnIndicatorIds: formData.dependsOnIndicatorIds.split(',').map(s => s.trim()).filter(s => s),
      disaggregationCategories: formData.disaggregationCategories.split(',').map(s => s.trim()).filter(s => s),
      statusThresholds: {
        offTrackLessThan: parsedOffTrack,
        atRiskLessThan: parsedAtRisk,
      },
      objectiveId: formData.objectiveId || undefined,
      frameworkLevel: (formData.frameworkLevel || undefined) as Indicator['frameworkLevel'],
      collectionMethod: formData.collectionMethod.trim() || undefined,
    };

    setIsSubmitting(true);
    try {
      if (initialData) {
        await onSubmit({ ...initialData, ...indicatorPayload });
      } else {
        await onSubmit({ ...indicatorPayload, projectId });
      }
      onClose();
    } catch (err: any) {
      setFormError(err.message || 'Failed to save indicator.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const dataTypeOptions: Option[] = Object.values(IndicatorDataType).map(value => ({ value, label: value }));
  const aggregationTypeOptions: Option[] = Object.values(AggregationType).map(value => ({ value, label: value }));
  const directionalityOptions: Option[] = [
    { value: 'higher_is_better', label: 'Higher is Better (Standard Progress)' },
    { value: 'lower_is_better', label: 'Lower is Better (e.g. Defect Rate / Cost / Incidence)' },
    { value: 'target_range', label: 'Target Range (Within Tolerance Bounds)' }
  ];

  const previewOff = parseFloat(formData.offTrackLessThanInput);
  const previewAtRisk = parseFloat(formData.atRiskLessThanInput);
  const hasValidPreview = Number.isFinite(previewOff) && Number.isFinite(previewAtRisk) && previewOff < previewAtRisk;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={initialData ? 'Edit Indicator' : 'Add New Indicator'} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700 font-medium">
            {formError}
          </div>
        )}
        <Input label="Indicator Name" id="indicatorName" name="name" value={formData.name} onChange={handleChange} required />
        <Textarea label="Description" id="indicatorDescription" name="description" value={formData.description} onChange={handleChange} required />
        <Input label="Unit of Measure" id="unitOfMeasure" name="unitOfMeasure" value={formData.unitOfMeasure} onChange={handleChange} required />
        <Select label="Data Type" id="dataType" name="dataType" options={dataTypeOptions} value={formData.dataType} onChange={handleChange} required />
        
        {formData.dataType === IndicatorDataType.Numeric && (
          <Input label="Target Value (Numeric)" id="targetValue" name="targetValue" type="number" step="any" value={formData.targetValue as string} onChange={handleChange} required />
        )}
        {formData.dataType === IndicatorDataType.Percentage && (
          <Input label="Target Value (Percentage 0-100)" id="targetValue" name="targetValue" type="number" step="any" min="0" max="100" value={formData.targetValue as string} onChange={handleChange} required />
        )}
        {formData.dataType === IndicatorDataType.Text && (
          <Input label="Target Value (Text)" id="targetValue" name="targetValue" type="text" value={formData.targetValue as string} onChange={handleChange} required />
        )}

        {formData.dataType !== IndicatorDataType.Text && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Baseline Value" id="baselineValue" name="baselineValue" type="number" step="any" value={formData.baselineValue as string} onChange={handleChange} placeholder="0" />
            <Select label="Performance Direction" id="directionality" name="directionality" options={directionalityOptions} value={formData.directionality} onChange={handleChange} />
          </div>
        )}

        <h4 className="text-md font-semibold pt-2 border-t mt-6 text-neutral-700">Results Alignment &amp; Data Collection Method</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select
            label="Linked Objective / Outcome"
            id="objectiveId"
            name="objectiveId"
            options={[
              { value: '', label: '— Not linked to an objective —' },
              ...objectives.map(obj => ({
                value: obj.id,
                label: `[${obj.level.toUpperCase()}] ${obj.code ? `${obj.code}: ` : ''}${obj.title}`
              }))
            ]}
            value={formData.objectiveId}
            onChange={handleChange}
          />
          <Select
            label="Framework Level"
            id="frameworkLevel"
            name="frameworkLevel"
            options={[
              { value: '', label: '— Unspecified —' },
              { value: 'goal', label: 'Goal' },
              { value: 'impact', label: 'Impact' },
              { value: 'outcome', label: 'Outcome' },
              { value: 'output', label: 'Output' },
              { value: 'activity', label: 'Activity' },
            ]}
            value={formData.frameworkLevel}
            onChange={handleChange}
          />
        </div>
        <Input
          label="Data Collection Method / Source"
          id="collectionMethod"
          name="collectionMethod"
          value={formData.collectionMethod}
          onChange={handleChange}
          placeholder="e.g., Household Survey via KoboToolbox, District Health Register, Routine Monitoring Form"
        />

        <h4 className="text-md font-semibold pt-2 border-t mt-6 text-neutral-700">Advanced Configuration (Optional)</h4>
        
        <Input label="Calculation Formula" id="calculationFormula" name="calculationFormula" value={formData.calculationFormula} onChange={handleChange} placeholder="e.g., (ind_A / ind_B) * 100" />
        <Select label="Aggregation Type" id="aggregationType" name="aggregationType" options={aggregationTypeOptions} value={formData.aggregationType} onChange={handleChange} />
        <Input label="Depends on Indicator IDs (comma-separated)" id="dependsOnIndicatorIds" name="dependsOnIndicatorIds" value={formData.dependsOnIndicatorIds} onChange={handleChange} placeholder="e.g., id_1, id_2" />
        <Input label="Disaggregation Categories (comma-separated)" id="disaggregationCategories" name="disaggregationCategories" value={formData.disaggregationCategories} onChange={handleChange} placeholder="e.g., Gender, Location" />

        {formData.dataType === IndicatorDataType.Numeric || formData.dataType === IndicatorDataType.Percentage ? (
            <>
                <Input label="Minimum Value (Validation)" id="minValue" name="minValue" type="number" step="any" value={formData.minValue as string} onChange={handleChange} />
                <Input label="Maximum Value (Validation)" id="maxValue" name="maxValue" type="number" step="any" value={formData.maxValue as string} onChange={handleChange} />
            </>
        ) : null}


        <h4 className="text-md font-semibold pt-2 border-t mt-6 text-neutral-700">Status Thresholds (RAG Rules — % of Target Achieved)</h4>
        <div className="grid grid-cols-2 gap-4">
            <Input 
                label="Off Track (Red) If Less Than (%)" 
                id="offTrackLessThan" 
                name="offTrackLessThanInput" 
                type="number" 
                step="any" 
                min="0"
                value={formData.offTrackLessThanInput} 
                onChange={handleChange}
                required
            />
            <Input 
                label="At Risk (Amber) If Less Than (%)" 
                id="atRiskLessThan" 
                name="atRiskLessThanInput" 
                type="number" 
                step="any" 
                min="0"
                value={formData.atRiskLessThanInput} 
                onChange={handleChange}
                required
            />
        </div>
        {hasValidPreview && (
          <div className="text-xs text-neutral-600 bg-neutral-50 border border-neutral-200 rounded p-2.5 flex flex-wrap gap-3">
            <span className="font-semibold text-red-700">Off Track: &lt; {previewOff}%</span>
            <span className="font-semibold text-amber-700">At Risk: {previewOff}% to &lt; {previewAtRisk}%</span>
            <span className="font-semibold text-green-700">On Track: ≥ {previewAtRisk}%</span>
          </div>
        )}
        
        <div className="flex justify-end space-x-3 pt-4">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'Saving Indicator...' : (initialData ? 'Save Changes' : 'Add Indicator')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default IndicatorForm;
