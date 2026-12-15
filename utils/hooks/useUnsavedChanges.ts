import { useState, useEffect, useCallback, createContext, useContext } from 'react';

interface UnsavedChangesContextType {
  isDirty: boolean;
  setIsDirty: (dirty: boolean) => void;
  confirmNavigation: (proceedAction: () => void) => void;
  showConfirmModal: boolean;
  cancelNavigation: () => void;
  proceedNavigation: () => void;
  saveDraft: (key: string, data: any) => void;
  loadDraft: <T>(key: string) => T | null;
  clearDraft: (key: string) => void;
}

export const UnsavedChangesContext = createContext<UnsavedChangesContextType>({
  isDirty: false,
  setIsDirty: () => {},
  confirmNavigation: (fn) => fn(),
  showConfirmModal: false,
  cancelNavigation: () => {},
  proceedNavigation: () => {},
  saveDraft: () => {},
  loadDraft: () => null,
  clearDraft: () => {}
});

export const useUnsavedChanges = () => useContext(UnsavedChangesContext);

export const useUnsavedChangesManager = () => {
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  // Warn on browser tab close or hard reload
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = 'You have unsaved changes. Are you sure you want to leave?';
        return e.returnValue;
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const confirmNavigation = useCallback((proceedAction: () => void) => {
    if (!isDirty) {
      proceedAction();
    } else {
      setPendingAction(() => proceedAction);
      setShowConfirmModal(true);
    }
  }, [isDirty]);

  const cancelNavigation = useCallback(() => {
    setShowConfirmModal(false);
    setPendingAction(null);
  }, []);

  const proceedNavigation = useCallback(() => {
    setIsDirty(false);
    setShowConfirmModal(false);
    if (pendingAction) {
      pendingAction();
      setPendingAction(null);
    }
  }, [pendingAction]);

  const saveDraft = useCallback((key: string, data: any) => {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(`meal_draft_${key}`, JSON.stringify(data));
      }
    } catch (e) {
      console.warn('Could not save draft to session storage:', e);
    }
  }, []);

  const loadDraft = useCallback(<T>(key: string): T | null => {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        const item = window.sessionStorage.getItem(`meal_draft_${key}`);
        if (item) return JSON.parse(item) as T;
      }
    } catch (e) {
      console.warn('Could not load draft from session storage:', e);
    }
    return null;
  }, []);

  const clearDraft = useCallback((key: string) => {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.removeItem(`meal_draft_${key}`);
      }
    } catch (e) {
      console.warn('Could not clear draft from session storage:', e);
    }
  }, []);

  return {
    isDirty,
    setIsDirty,
    confirmNavigation,
    showConfirmModal,
    cancelNavigation,
    proceedNavigation,
    saveDraft,
    loadDraft,
    clearDraft
  };
};
