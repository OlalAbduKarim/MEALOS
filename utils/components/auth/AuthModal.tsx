import React, { useEffect, useState } from 'react';
import { accessControl } from '../../services/authService';
import Modal from '../ui/Modal';
import Input from '../ui/Input';
import Button from '../ui/Button';

export type AuthModalMode = 'sign_in' | 'sign_up' | 'forgot_password';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess?: () => void;
  initialMode?: AuthModalMode;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onAuthSuccess,
  initialMode = 'sign_in'
}) => {
  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setErrorMessage(null);
      setSuccessMessage(null);
    }
  }, [isOpen, initialMode]);

  const resetForm = () => {
    setEmail('');
    setPassword('');
    setName('');
    setOrgName('');
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleModeChange = (newMode: AuthModalMode) => {
    setMode(newMode);
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsLoading(true);

    try {
      if (mode === 'sign_in') {
        const res = await accessControl.signIn(email.trim(), password);
        if (!res.success) {
          setErrorMessage(res.error || 'Invalid email or password.');
        } else {
          setSuccessMessage('Signed in successfully.');
          setTimeout(() => {
            resetForm();
            onClose();
            onAuthSuccess?.();
          }, 250);
        }
      } else if (mode === 'sign_up') {
        if (!name.trim()) {
          setErrorMessage('Full name is required.');
          setIsLoading(false);
          return;
        }
        if (!orgName.trim()) {
          setErrorMessage('Organisation name is required.');
          setIsLoading(false);
          return;
        }
        if (password.length < 6) {
          setErrorMessage('Password must be at least 6 characters long.');
          setIsLoading(false);
          return;
        }

        const res = await accessControl.signUp(
          email.trim(),
          password,
          name.trim(),
          'org_admin',
          orgName.trim()
        );
        if (!res.success) {
          setErrorMessage(res.error || 'Failed to create account.');
        } else {
          setSuccessMessage('Account and private workspace created! Opening Mealos Analytica...');
          setTimeout(() => {
            resetForm();
            onClose();
            onAuthSuccess?.();
          }, 300);
        }
      } else if (mode === 'forgot_password') {
        const res = await accessControl.resetPassword(email.trim());
        if (!res.success) {
          setErrorMessage(res.error || 'Could not send reset link.');
        } else {
          setSuccessMessage('Password reset instructions sent to your email.');
        }
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'An unexpected authentication error occurred.');
    } finally {
      setIsLoading(false);
    }
  };

  const modalTitle =
    mode === 'sign_in' ? 'Sign In to Mealos Analytica' :
    mode === 'sign_up' ? 'Create Mealos Analytica Account' :
    'Reset Account Password';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={modalTitle} size="md">
      <div className="space-y-4">
        {errorMessage && (
          <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700 flex items-start gap-2">
            <span className="font-bold">Error:</span>
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800 flex items-start gap-2">
            <span className="font-bold">Success:</span>
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'sign_up' && (
            <>
              <Input
                label="Full Name"
                id="auth_name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Sarah Akello"
                required
              />
              <Input
                label="Organisation Name"
                id="auth_org"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g. Horizon Community Initiative"
                required
              />
              <p className="text-[11px] text-neutral-600 bg-neutral-50 border border-neutral-200 rounded px-3 py-2">
                Your account automatically provisions a private, isolated workspace for your organisation with full access to all projects, data sheets, analysis, and reporting tools.
              </p>
            </>
          )}

          <Input
            label="Email Address"
            id="auth_email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@organisation.org"
            required
          />

          {mode !== 'forgot_password' && (
            <div>
              <Input
                label="Password"
                id="auth_password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
              {mode === 'sign_in' && (
                <div className="text-right mt-1">
                  <button
                    type="button"
                    onClick={() => handleModeChange('forgot_password')}
                    className="text-xs text-primary hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="pt-2">
            <Button
              type="submit"
              variant="primary"
              className="w-full justify-center"
              disabled={isLoading}
            >
              {isLoading ? 'Processing...' : (
                mode === 'sign_in' ? 'Sign In' :
                mode === 'sign_up' ? 'Create Account & Enter Workspace' :
                'Send Reset Link'
              )}
            </Button>
          </div>
        </form>

        <div className="border-t border-neutral-200 pt-3 text-center text-xs text-neutral-600">
          {mode === 'sign_in' ? (
            <p>
              Don&apos;t have an account yet?{' '}
              <button
                type="button"
                onClick={() => handleModeChange('sign_up')}
                className="font-semibold text-primary hover:underline"
              >
                Create Account
              </button>
            </p>
          ) : (
            <p>
              Already registered?{' '}
              <button
                type="button"
                onClick={() => handleModeChange('sign_in')}
                className="font-semibold text-primary hover:underline"
              >
                Sign In
              </button>
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default AuthModal;
