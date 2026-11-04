import React, { useState, useEffect } from 'react';
import { Project } from '../types';
import Modal from './ui/Modal';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import Button from './ui/Button';

interface ProjectFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (projectData: Omit<Project, 'id'> | Project) => void;
  initialData?: Project;
}

const ProjectForm: React.FC<ProjectFormProps> = ({ isOpen, onClose, onSubmit, initialData }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setFormError(null);
    setIsSubmitting(false);
    if (initialData) {
      setName(initialData.name);
      setDescription(initialData.description);
      setStartDate(initialData.startDate);
      setEndDate(initialData.endDate);
    } else {
      // Check session draft
      try {
        const draft = window?.sessionStorage?.getItem('meal_draft_new_project');
        if (draft) {
          const parsed = JSON.parse(draft);
          setName(parsed.name || '');
          setDescription(parsed.description || '');
          setStartDate(parsed.startDate || new Date().toISOString().split('T')[0]);
          setEndDate(parsed.endDate || new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0]);
          return;
        }
      } catch (e) {
        // ignore
      }
      // Reset form for new project
      setName('');
      setDescription('');
      const today = new Date().toISOString().split('T')[0];
      setStartDate(today);
      setEndDate(new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0]);
    }
  }, [initialData, isOpen]);

  // Preserve draft on input change when creating
  const handleNameChange = (val: string) => {
    setName(val);
    if (!initialData && typeof window !== 'undefined') {
      window.sessionStorage?.setItem('meal_draft_new_project', JSON.stringify({ name: val, description, startDate, endDate }));
    }
  };

  const handleDescChange = (val: string) => {
    setDescription(val);
    if (!initialData && typeof window !== 'undefined') {
      window.sessionStorage?.setItem('meal_draft_new_project', JSON.stringify({ name, description: val, startDate, endDate }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (new Date(startDate) > new Date(endDate)) {
      setFormError("Start date cannot be after end date.");
      return;
    }
    const projectData = { name, description, startDate, endDate };
    setIsSubmitting(true);
    try {
      if (initialData) {
        await onSubmit({ ...initialData, ...projectData });
      } else {
        await onSubmit(projectData);
        window.sessionStorage?.removeItem('meal_draft_new_project');
      }
      onClose();
    } catch (err: any) {
      setFormError(err.message || 'Failed to save project.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={initialData ? 'Edit Project Details' : 'Create New Project'} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700">
            {formError}
          </div>
        )}
        <Input 
          label="Project Name" 
          id="projectName" 
          value={name} 
          onChange={(e) => handleNameChange(e.target.value)} 
          required 
          placeholder="e.g., Maternal & Child Health Initiative"
        />
        <Textarea 
          label="Project Description" 
          id="projectDescription" 
          value={description} 
          onChange={(e) => handleDescChange(e.target.value)} 
          required 
          rows={4}
          placeholder="Briefly describe the project's goals and scope."
        />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input 
            label="Start Date" 
            id="projectStartDate" 
            type="date" 
            value={startDate} 
            onChange={(e) => setStartDate(e.target.value)} 
            required 
          />
          <Input 
            label="End Date" 
            id="projectEndDate" 
            type="date" 
            value={endDate} 
            onChange={(e) => setEndDate(e.target.value)} 
            required 
          />
        </div>
        <div className="flex justify-end space-x-3 pt-4">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'Saving Project...' : (initialData ? 'Save Changes' : 'Create Project')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default ProjectForm;
