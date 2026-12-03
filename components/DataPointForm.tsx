
import React, { useState, useEffect } from 'react';
import { DataPoint, IndicatorDataType, Indicator } from '../types';
import { normalizeIndicatorDataType } from '../utils/mneUtils';
import Modal from './ui/Modal';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import Button from './ui/Button';

interface DataPointFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (dataPointData: Omit<DataPoint, 'id' | 'indicatorId'>) => void;
  indicator: Indicator; // Pass the full indicator object
}

const DataPointForm: React.FC<DataPointFormProps> = ({ isOpen, onClose, onSubmit, indicator }) => {
  const normalizedDataType = normalizeIndicatorDataType(indicator.dataType);
  const getInitialState = () => {
    const initialTags: Record<string, string | number> = {};
    if (indicator.disaggregationCategories) {
      indicator.disaggregationCategories.forEach(cat => {
        initialTags[cat] = '';
      });
    }
    return {
      actualValue: '',
      collectionDate: new Date().toISOString().split('T')[0],
      notes: '',
      tags: initialTags,
    };
  };
  
  const [formData, setFormData] = useState(getInitialState());
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormData(getInitialState());
      setFormError(null);
      setIsSubmitting(false);
    }
  }, [isOpen, indicator.disaggregationCategories]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleTagChange = (category: string, value: string) => {
    setFormData(prev => ({
      ...prev,
      tags: {
        ...prev.tags,
        [category]: value,
      }
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    let finalActualValue: string | number = formData.actualValue;

    if (normalizedDataType === IndicatorDataType.Numeric || normalizedDataType === IndicatorDataType.Percentage) {
        finalActualValue = parseFloat(formData.actualValue as string);
        if (isNaN(finalActualValue)) {
            setFormError("Actual value must be a valid number for this indicator type.");
            return;
        }
        // Basic Min/Max Validation
        if (indicator.minValue !== undefined && finalActualValue < indicator.minValue) {
            setFormError(`Actual value (${finalActualValue}) cannot be less than the minimum value (${indicator.minValue}).`);
            return;
        }
        if (indicator.maxValue !== undefined && finalActualValue > indicator.maxValue) {
            setFormError(`Actual value (${finalActualValue}) cannot be greater than the maximum value (${indicator.maxValue}).`);
            return;
        }
        if (normalizedDataType === IndicatorDataType.Percentage) {
            if (finalActualValue < 0 || finalActualValue > 100) {
                 setFormError("Percentage value must be between 0 and 100.");
                 return;
            }
        }
    }
    
    // Check if all disaggregation tags are filled if categories exist
    if (indicator.disaggregationCategories && indicator.disaggregationCategories.length > 0) {
      for (const category of indicator.disaggregationCategories) {
        if (!formData.tags[category] && String(formData.tags[category]).trim() === '') {
          setFormError(`Please provide a value for the disaggregation category: "${category}".`);
          return;
        }
      }
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        actualValue: finalActualValue,
        collectionDate: formData.collectionDate,
        notes: formData.notes,
        tags: formData.tags,
      });
      onClose();
    } catch (err: any) {
      setFormError(err.message || 'Failed to save data point.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Add Data for: ${indicator.name}`} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700 font-medium">
            {formError}
          </div>
        )}
        {normalizedDataType === IndicatorDataType.Numeric && (
          <Input label="Actual Value (Numeric)" id="actualValue" name="actualValue" type="number" step="any" value={formData.actualValue as string} onChange={handleChange} required />
        )}
        {normalizedDataType === IndicatorDataType.Percentage && (
          <Input label="Actual Value (Percentage 0-100)" id="actualValue" name="actualValue" type="number" step="any" min="0" max="100" value={formData.actualValue as string} onChange={handleChange} required />
        )}
        {normalizedDataType === IndicatorDataType.Text && (
          <Input label="Actual Value (Text)" id="actualValue" name="actualValue" type="text" value={formData.actualValue as string} onChange={handleChange} required />
        )}

        <Input label="Collection Date" id="collectionDate" name="collectionDate" type="date" value={formData.collectionDate} onChange={handleChange} required />
        <Textarea label="Notes (Optional)" id="notes" name="notes" value={formData.notes} onChange={handleChange} />
        
        {indicator.disaggregationCategories && indicator.disaggregationCategories.length > 0 && (
          <div className="space-y-3 pt-3 border-t">
            <h4 className="text-md font-semibold text-neutral-700">Disaggregation Data:</h4>
            {indicator.disaggregationCategories.map(category => (
              <Input 
                key={category}
                label={category}
                id={`tag-${category}`}
                name={`tag-${category}`}
                value={formData.tags[category] as string || ''}
                onChange={(e) => handleTagChange(category, e.target.value)}
                required
                placeholder={`Enter value for ${category}`}
              />
            ))}
          </div>
        )}
        
        <div className="flex justify-end space-x-3 pt-4">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'Saving Data Point...' : 'Save Data Point'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default DataPointForm;
