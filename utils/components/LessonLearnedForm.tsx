
import React, { useState, useEffect } from 'react';
import { LessonLearned, Option } from '../types';
import Modal from './ui/Modal';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import Select from './ui/Select';
import Button from './ui/Button';

interface LessonLearnedFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (lessonData: Omit<LessonLearned, 'id' | 'projectId'> | LessonLearned) => void;
  initialData?: LessonLearned;
  projectId: string;
}

const lessonCategories: Option[] = [
  { value: 'Positive', label: 'Positive Outcome / Success Factor' },
  { value: 'Negative', label: 'Challenge / Obstacle Faced' },
  { value: 'Neutral', label: 'General Observation' },
  { value: 'Observation', label: 'Key Observation' },
  { value: 'Recommendation', label: 'Recommendation for Future' },
];

const LessonLearnedForm: React.FC<LessonLearnedFormProps> = ({ isOpen, onClose, onSubmit, initialData, projectId }) => {
  const getInitialState = () => ({
    title: initialData?.title || '',
    description: initialData?.description || '',
    category: initialData?.category || 'Observation',
    dateDocumented: initialData?.dateDocumented || new Date().toISOString().split('T')[0],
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

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (formError) setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim() || !formData.description.trim()) {
      setFormError("Title and description are required for a lesson learned.");
      return;
    }
    
    setIsSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        ...formData,
        category: formData.category as LessonLearned['category'],
      };

      if (initialData) {
        await onSubmit({ ...initialData, ...payload });
      } else {
        await onSubmit({ ...payload, projectId });
      }
      onClose();
    } catch (err: any) {
      setFormError(err?.message || "Failed to save lesson learned.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={initialData ? 'Edit Lesson Learned' : 'Add New Lesson Learned'} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm">
            {formError}
          </div>
        )}
        <Input label="Title / Key Finding" id="lessonTitle" name="title" value={formData.title} onChange={handleChange} required placeholder="e.g., Importance of early community engagement"/>
        <Textarea label="Detailed Description" id="lessonDescription" name="description" value={formData.description} onChange={handleChange} required rows={5} placeholder="Elaborate on the lesson, context, and implications..."/>
        <Select label="Category" id="lessonCategory" name="category" options={lessonCategories} value={formData.category} onChange={handleChange} required />
        <Input label="Date Documented" id="lessonDateDocumented" name="dateDocumented" type="date" value={formData.dateDocumented} onChange={handleChange} required />
        
        <div className="flex justify-end space-x-3 pt-4">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : (initialData ? 'Save Changes' : 'Add Lesson')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default LessonLearnedForm;
