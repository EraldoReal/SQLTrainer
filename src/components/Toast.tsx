import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { Language, localizeText } from '../i18n/translations';

export interface ToastMessage {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

interface ToastProps {
  language: Language;
  toast: ToastMessage;
  onClose: () => void;
}

/** Non-blocking notification; confirmations fade out, errors stay until closed. */
export const Toast: React.FC<ToastProps> = ({ language, toast, onClose }) => {
  useEffect(() => {
    if (toast.kind === 'error') return;
    const timer = window.setTimeout(onClose, 3500);
    return () => window.clearTimeout(timer);
  }, [onClose, toast]);

  const isError = toast.kind === 'error';
  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`fixed bottom-9 right-3 z-40 flex items-start gap-2 max-w-md p-3 rounded-lg border shadow-lg text-xs bg-white dark:bg-slate-900 ${
        isError ? 'border-rose-300 dark:border-rose-800' : 'border-slate-200 dark:border-slate-700'
      }`}
    >
      {isError ? (
        <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
      ) : (
        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
      )}
      <span className="min-w-0 max-h-32 overflow-y-auto break-words">{toast.text}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label={localizeText(language, 'Meldung schließen', 'Dismiss message')}
        className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
