
import React, { useState, useEffect } from 'react';
import { SuccessStory } from '../types';
import Modal from './ui/Modal';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import Button from './ui/Button';

interface SuccessStoryFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (storyData: Omit<SuccessStory, 'id' | 'projectId'> | SuccessStory) => void;
  initialData?: SuccessStory;
  projectId: string;
}

const SuccessStoryForm: React.FC<SuccessStoryFormProps> = ({ isOpen, onClose, onSubmit, initialData, projectId }) => {
  const getInitialState = () => ({
    title: initialData?.title || '',
    narrative: initialData?.narrative || '',
    dateAdded: initialData?.dateAdded || new Date().toISOString().split('T')[0],
  });

  const [formData, setFormData] = useState(getInitialState());
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormData(getInitialState());
      setFormError(null);
      setIsSubmitting(false);
    }
  }, [initialData, isOpen]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (formError) setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim() || !formData.narrative.trim()) {
      setFormError("Title and narrative are required.");
      return;
    }
    
    setIsSubmitting(true);
    setFormError(null);
    try {
      if (initialData) {
        await onSubmit({ ...initialData, ...formData });
      } else {
        await onSubmit({ ...formData, projectId });
      }
      onClose();
    } catch (err: any) {
      setFormError(err?.message || "Failed to save success story.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={initialData ? 'Edit Success Story' : 'Add New Success Story'} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm">
            {formError}
          </div>
        )}
        <Input label="Title" id="storyTitle" name="title" value={formData.title} onChange={handleChange} required placeholder="e.g., Health Clinic Transformation in Siyancoba"/>
        <Textarea label="Narrative" id="storyNarrative" name="narrative" value={formData.narrative} onChange={handleChange} required rows={6} placeholder="Describe the success story in detail..."/>
        <Input label="Date Documented" id="storyDateAdded" name="dateAdded" type="date" value={formData.dateAdded} onChange={handleChange} required />
        
        <div className="flex justify-end space-x-3 pt-4">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : (initialData ? 'Save Changes' : 'Add Story')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default SuccessStoryForm;
