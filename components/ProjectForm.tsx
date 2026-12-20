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

const CURRENCY_OPTIONS = ['USD ($)', 'EUR (€)', 'GBP (£)', 'KES (KSh)', 'NGN (₦)', 'UGX', 'TZS', 'GHS (₵)', 'ZAR (R)'];

const ProjectForm: React.FC<ProjectFormProps> = ({ isOpen, onClose, onSubmit, initialData }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [donorName, setDonorName] = useState('');
  const [grantCode, setGrantCode] = useState('');
  const [fundingAmount, setFundingAmount] = useState('');
  const [currency, setCurrency] = useState('USD ($)');
  const [targetLocation, setTargetLocation] = useState('');
  const [implementingOrg, setImplementingOrg] = useState('');
  const [sector, setSector] = useState('');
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
      setDonorName(initialData.donorName || '');
      setGrantCode(initialData.grantCode || initialData.code || '');
      const amt = initialData.fundingAmount ?? initialData.budget;
      setFundingAmount(amt !== undefined && amt !== null ? String(amt) : '');
      setCurrency(initialData.currency || 'USD ($)');
      setTargetLocation(initialData.targetLocation || initialData.location || '');
      setImplementingOrg(initialData.implementingOrg || '');
      setSector(initialData.sector || '');
    } else {
      try {
        const draft = window?.sessionStorage?.getItem('meal_draft_new_project');
        if (draft) {
          const parsed = JSON.parse(draft);
          setName(parsed.name || '');
          setDescription(parsed.description || '');
          setStartDate(parsed.startDate || new Date().toISOString().split('T')[0]);
          setEndDate(parsed.endDate || new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0]);
          setDonorName(parsed.donorName || '');
          setGrantCode(parsed.grantCode || '');
          setFundingAmount(parsed.fundingAmount || '');
          setCurrency(parsed.currency || 'USD ($)');
          setTargetLocation(parsed.targetLocation || '');
          setImplementingOrg(parsed.implementingOrg || '');
          setSector(parsed.sector || '');
          return;
        }
      } catch {
        // ignore
      }
      setName('');
      setDescription('');
      const today = new Date().toISOString().split('T')[0];
      setStartDate(today);
      setEndDate(new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0]);
      setDonorName('');
      setGrantCode('');
      setFundingAmount('');
      setCurrency('USD ($)');
      setTargetLocation('');
      setImplementingOrg('');
      setSector('');
    }
  }, [initialData, isOpen]);

  const saveDraft = (overrides: Record<string, string>) => {
    if (!initialData && typeof window !== 'undefined') {
      try {
        window.sessionStorage?.setItem(
          'meal_draft_new_project',
          JSON.stringify({
            name,
            description,
            startDate,
            endDate,
            donorName,
            grantCode,
            fundingAmount,
            currency,
            targetLocation,
            implementingOrg,
            sector,
            ...overrides
          })
        );
      } catch {
        // ignore
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (new Date(startDate) > new Date(endDate)) {
      setFormError('Start date cannot be after end date.');
      return;
    }
    const parsedFunding = fundingAmount.trim() !== '' ? Number(fundingAmount) : undefined;
    if (parsedFunding !== undefined && Number.isNaN(parsedFunding)) {
      setFormError('Funding amount must be a valid number.');
      return;
    }

    const projectData: Omit<Project, 'id'> = {
      name: name.trim(),
      description: description.trim(),
      startDate,
      endDate,
      donorName: donorName.trim() || undefined,
      grantCode: grantCode.trim() || undefined,
      code: grantCode.trim() || initialData?.code || undefined,
      fundingAmount: parsedFunding,
      budget: parsedFunding,
      currency: currency || 'USD ($)',
      targetLocation: targetLocation.trim() || undefined,
      location: targetLocation.trim() || undefined,
      implementingOrg: implementingOrg.trim() || undefined,
      sector: sector.trim() || undefined
    };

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
    <Modal isOpen={isOpen} onClose={onClose} title={initialData ? 'Edit Project & Donor Details' : 'Create New Project'} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700">
            {formError}
          </div>
        )}
        <Input
          label="Project Title"
          id="projectName"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            saveDraft({ name: e.target.value });
          }}
          required
          placeholder="e.g., Maternal & Child Health Initiative"
        />
        <Textarea
          label="Project Description"
          id="projectDescription"
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            saveDraft({ description: e.target.value });
          }}
          required
          rows={3}
          placeholder="Briefly describe the project's goals, target group, and scope."
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            label="Start Date"
            id="projectStartDate"
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              saveDraft({ startDate: e.target.value });
            }}
            required
          />
          <Input
            label="End Date"
            id="projectEndDate"
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              saveDraft({ endDate: e.target.value });
            }}
            required
          />
        </div>

        <div className="pt-2 border-t border-neutral-200 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider text-neutral-500">
            Donor &amp; Grant Profile (Optional — appears on Live Reports)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Donor / Funder Name"
              id="projectDonorName"
              value={donorName}
              onChange={(e) => {
                setDonorName(e.target.value);
                saveDraft({ donorName: e.target.value });
              }}
              placeholder="e.g., Global Health Foundation"
            />
            <Input
              label="Grant / Award Code"
              id="projectGrantCode"
              value={grantCode}
              onChange={(e) => {
                setGrantCode(e.target.value);
                saveDraft({ grantCode: e.target.value });
              }}
              placeholder="e.g., GHF-2026-041"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <Input
                label="Funding Amount / Budget"
                id="projectFundingAmount"
                type="number"
                step="any"
                min="0"
                value={fundingAmount}
                onChange={(e) => {
                  setFundingAmount(e.target.value);
                  saveDraft({ fundingAmount: e.target.value });
                }}
                placeholder="e.g., 250000"
              />
            </div>
            <div>
              <label htmlFor="projectCurrency" className="block text-sm font-medium text-neutral-700 mb-1">
                Currency
              </label>
              <select
                id="projectCurrency"
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
                  saveDraft({ currency: e.target.value });
                }}
                className="w-full px-3 py-2 border border-neutral-300 rounded-md shadow-sm text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary"
              >
                {CURRENCY_OPTIONS.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Input
              label="Target Location"
              id="projectTargetLocation"
              value={targetLocation}
              onChange={(e) => {
                setTargetLocation(e.target.value);
                saveDraft({ targetLocation: e.target.value });
              }}
              placeholder="e.g., Northern Region"
            />
            <Input
              label="Implementing Org"
              id="projectImplementingOrg"
              value={implementingOrg}
              onChange={(e) => {
                setImplementingOrg(e.target.value);
                saveDraft({ implementingOrg: e.target.value });
              }}
              placeholder="Lead organisation"
            />
            <Input
              label="Sector / Theme"
              id="projectSector"
              value={sector}
              onChange={(e) => {
                setSector(e.target.value);
                saveDraft({ sector: e.target.value });
              }}
              placeholder="e.g., WASH, Health"
            />
          </div>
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
