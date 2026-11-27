'use client';

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import LoadingSpinner from './LoadingSpinner';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type'> & {
  children: ReactNode;
  pendingText?: string;
};

export default function SubmitButton({ children, className = 'btn', disabled, pendingText = 'Working…', ...props }: Props) {
  const { pending } = useFormStatus();
  return (
    <button {...props} type="submit" className={className} disabled={disabled || pending} aria-busy={pending || undefined}>
      {pending && <LoadingSpinner />}
      <span>{pending ? pendingText : children}</span>
    </button>
  );
}
