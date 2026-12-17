import React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils.ts';

export function MaasaiDivider({ className }: { className?: string }) {
  return (
    <div className={cn('w-full overflow-hidden', className)} aria-hidden="true">
      <svg className="w-full h-2 block" preserveAspectRatio="none" viewBox="0 0 480 8">
        <defs>
          <pattern id="maasai-diamonds" width="32" height="8" patternUnits="userSpaceOnUse">
            <rect width="32" height="8" fill="transparent" />
            <polygon points="4,4 8,1 12,4 8,7" fill="#006B3F" fillOpacity="0.9" />
            <polygon points="14,4 16,2 18,4 16,6" fill="#F8FAFC" fillOpacity="0.85" />
            <polygon points="20,4 24,1 28,4 24,7" fill="#BB1924" fillOpacity="0.9" />
            <circle cx="30" cy="4" r="1" fill="#F59E0B" fillOpacity="0.85" />
          </pattern>
        </defs>
        <rect width="480" height="8" fill="url(#maasai-diamonds)" />
      </svg>
    </div>
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'emerald' | 'danger' | 'ghost' | 'outline';
  size?: 'sm' | 'md' | 'lg';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', type = 'button', ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
      primary:
        'bg-gradient-to-r from-[#13315C] to-[#1D4ED8]/85 text-white border border-sky-400/25 hover:from-[#1A4278] hover:to-[#2563EB] shadow-lg shadow-slate-950/50',
      secondary:
        'bg-white/10 text-slate-100 border border-white/12 hover:bg-white/16',
      emerald:
        'bg-gradient-to-r from-[#006B3F] to-[#059669] text-white border border-emerald-400/35 hover:from-[#00804B] hover:to-[#10B981] shadow-lg shadow-emerald-950/50',
      danger:
        'bg-gradient-to-r from-[#BB1924] to-[#E11D48] text-white border border-rose-400/30 hover:from-[#D11D29] hover:to-[#F43F5E] shadow-lg shadow-rose-950/40',
      outline:
        'bg-white/[0.06] text-slate-100 border border-white/18 hover:bg-white/[0.12] hover:border-white/30 backdrop-blur-md',
      ghost:
        'text-slate-300 hover:text-white hover:bg-white/10',
    };
    const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
      sm: 'h-9 px-3.5 text-xs',
      md: 'h-10 px-4 text-sm',
      lg: 'h-11 px-5 text-sm',
    };

    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#070D19]',
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

export function GlassCard({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={cn('glass-panel rounded-xl p-5 text-slate-100', className)}>{children}</div>;
}

export function InteractiveGlassCard({
  className,
  children,
  onClick,
  ariaLabel,
}: {
  className?: string;
  children: React.ReactNode;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onClick) return;
    const interactiveChild = (e.target as HTMLElement).closest('a, button, input, select, textarea');
    if (interactiveChild && interactiveChild !== e.currentTarget) {
      return;
    }
    onClick();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onClick) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={cn(
        'glass-panel rounded-xl p-5 text-slate-100 cursor-pointer transition-all duration-150 hover:border-white/25 hover:bg-white/[0.04] hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#070D19] group',
        className
      )}
    >
      {children}
    </div>
  );
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        'flex h-10 w-full rounded-lg border border-white/15 bg-slate-950/65 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:border-emerald-400/50 disabled:opacity-50 backdrop-blur-md',
        className
      )}
      {...props}
    />
  )
);
Input.displayName = 'Input';

export const SelectInput = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'flex h-10 w-full rounded-lg border border-white/15 bg-slate-950/75 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:border-emerald-400/50 disabled:opacity-50 backdrop-blur-md',
        className
      )}
      {...props}
    />
  )
);
SelectInput.displayName = 'SelectInput';

export function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-xs font-medium text-slate-300 mb-1.5">
      {children}
    </label>
  );
}

export function StatusText({ status }: { status?: string | null }) {
  const safeStatus = String(status || 'UNKNOWN');
  const norm = safeStatus.toUpperCase();
  let tone = 'text-slate-300';
  if (
    [
      'AVAILABLE',
      'ACTIVE',
      'APPROVED',
      'COMPLETED',
      'REVIEWED',
      'PASS',
      'PAID',
      'CLEARED',
      'VALID',
      'NOMINAL',
      'READY',
      'HEALTHY',
      'ACCEPTED',
      'COMPLIANT',
      'SENT',
      'DISPATCHED',
      'ON_TIME',
      'ON TIME',
    ].includes(norm)
  ) {
    tone = 'text-emerald-400 font-semibold';
  } else if (
    [
      'ON TRIP',
      'ON_TRIP',
      'IN_PROGRESS',
      'ASSIGNED',
      'TRIAL',
      'PROCESSING',
      'INITIATED',
      'SKIPPED_DEMO',
      'SKIPPED DEMO',
      'DEMO LOGGED',
      'SAVED',
      'ARRIVED',
      'EARLY',
    ].includes(norm)
  ) {
    tone = 'text-sky-400 font-semibold';
  } else if (
    [
      'UNDER MAINTENANCE',
      'PENDING',
      'PENDING_SYNC',
      'REQUESTED',
      'WARNING',
      'INVESTIGATING',
      'EXPIRING_SOON',
      'EXPIRING SOON',
      'NEAR_LIMIT',
      'NEAR LIMIT',
      'DEGRADED',
      'NOTICE',
      'PENDING_REVIEW',
      'PENDING REVIEW',
      'CHANGES_REQUESTED',
      'CHANGES REQUESTED',
      'NOT_CONFIGURED',
      'NOT CONFIGURED',
      'SKIPPED',
    ].includes(norm)
  ) {
    tone = 'text-amber-400 font-semibold';
  } else if (
    [
      'OUT OF SERVICE',
      'OUT_OF_SERVICE',
      'REJECTED',
      'FAIL',
      'FAILED',
      'SYNC_FAILED',
      'CANCELLED',
      'CRITICAL',
      'FLAGGED',
      'SUSPENDED',
      'HIGH',
      'EXPIRED',
      'REVOKED',
      'EXCEEDED',
      'LIMIT REACHED',
      'MISSING',
      'LATE',
    ].includes(norm)
  ) {
    tone = 'text-rose-400 font-semibold';
  }

  return <span className={cn('text-xs whitespace-nowrap', tone)}>{safeStatus.replace(/_/g, ' ')}</span>;
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  maxWidthClass = 'max-w-lg',
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md" />
        <DialogPrimitive.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 w-[94vw] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-[#0A1324]/92 backdrop-blur-2xl border border-white/15 text-slate-100 shadow-2xl shadow-black/80 max-h-[90vh] overflow-y-auto',
            maxWidthClass
          )}
        >
          <div className="maasai-trim" />
          <div className="p-6">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <DialogPrimitive.Title className="text-lg font-bold text-white">{title}</DialogPrimitive.Title>
                {description && (
                  <DialogPrimitive.Description className="text-sm text-slate-300 mt-1">
                    {description}
                  </DialogPrimitive.Description>
                )}
              </div>
              <DialogPrimitive.Close className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer">
                <X className="w-4 h-4" />
              </DialogPrimitive.Close>
            </div>
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="glass-panel rounded-xl py-12 px-6 text-center">
      <div className="mx-auto w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center text-emerald-300 mb-3">
        <Icon className="w-5 h-5" />
      </div>
      <h3 className="text-base font-semibold text-white">{title}</h3>
      <p className="text-sm text-slate-300 max-w-md mx-auto mt-1 mb-4">{description}</p>
      {action}
    </div>
  );
}
