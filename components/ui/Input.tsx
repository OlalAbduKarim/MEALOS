
import React, { useState } from 'react';
import { EyeIcon, EyeOffIcon } from '../../constants';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  step?: string | number; // Added to support 'any' for decimals in number inputs
}

const Input: React.FC<InputProps> = ({ label, id, error, className = '', type, ...props }) => {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === 'password';
  const computedType = isPassword ? (showPassword ? 'text' : 'password') : type;

  return (
    <div className="w-full">
      {label && (
        <label htmlFor={id} className="block text-sm font-medium text-neutral-700 mb-1">
          {label}
        </label>
      )}
      <div className="relative mt-1">
        <input
          id={id}
          type={computedType}
          className={`block w-full px-3 py-2 bg-white border border-neutral-300 rounded-md shadow-sm focus:outline-none focus:ring-primary-light focus:border-primary-light sm:text-sm ${isPassword ? 'pr-10' : ''} ${className} ${error ? 'border-red-500' : ''}`}
          {...props}
        />
        {isPassword && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword(prev => !prev)}
            className="absolute inset-y-0 right-0 pr-3 flex items-center text-neutral-400 hover:text-neutral-700 active:text-neutral-900 focus:outline-none cursor-pointer"
          >
            {showPassword ? (
              <EyeOffIcon className="w-4 h-4 text-neutral-600" />
            ) : (
              <EyeIcon className="w-4 h-4 text-neutral-500" />
            )}
          </button>
        )}
      </div>
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
};

export default Input;
