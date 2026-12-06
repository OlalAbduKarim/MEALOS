import React from 'react';
import Modal from './Modal';
import Button from './Button';

interface UnsavedChangesModalProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  isOpen,
  onConfirm,
  onCancel
}) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onCancel}
      title="Unsaved Changes Detected"
      size="sm"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs">
          <span className="text-amber-500 font-bold text-base leading-none">⚠️</span>
          <div>
            <p className="font-semibold text-amber-950 mb-0.5">You have unsaved changes in this section.</p>
            <p className="text-amber-800">
              Leaving or switching sections now will discard any uncommitted inputs. Are you sure you want to proceed?
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-neutral-200">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onCancel}
          >
            Keep Editing
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={onConfirm}
          >
            Discard & Switch Section
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default UnsavedChangesModal;
