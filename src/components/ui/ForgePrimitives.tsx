import React, { useEffect } from 'react';
import { X, AlertTriangle } from 'lucide-react';

export function ForgeLogo({
  collapsed = false,
  theme = 'dark',
}: {
  collapsed?: boolean;
  theme?: 'dark' | 'light';
}) {
  const isDark = theme === 'dark';
  return (
    <div className="flex items-center gap-2.5 select-none">
      {/* Precision forged geometric emblem — architectural beam / billet, zero generic tools */}
      <svg
        width="26"
        height="26"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <rect
          width="28"
          height="28"
          rx="6"
          fill={isDark ? '#1D2026' : '#17191C'}
          stroke={isDark ? '#2D3139' : 'none'}
          strokeWidth={isDark ? '1' : '0'}
        />
        <path d="M7.5 7.5H20.5L18.2 11H11V13.7H17.2L15.1 17.2H11V20.5H7.5V7.5Z" fill="#FFFFFF" />
        <rect x="17" y="17" width="3.5" height="3.5" rx="0.5" fill="#F28C28" />
      </svg>
      {!collapsed && (
        <div className="flex flex-col leading-none">
          <span
            className={`text-[15px] font-bold tracking-[0.18em] whitespace-nowrap shrink-0 ${
              isDark ? 'text-white' : 'text-[#17191C]'
            }`}
          >
            FORGE
          </span>
        </div>
      )}
    </div>
  );
}

export function StatusText({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger' | 'accent';
}) {
  const colors = {
    neutral: 'text-[#5B626E]',
    positive: 'text-[#15803D]',
    warning: 'text-[#B45309]',
    danger: 'text-[#B91C1C]',
    accent: 'text-[#C26A13]',
  };
  const dotColors = {
    neutral: 'bg-[#94A3B8]',
    positive: 'bg-[#16A34A]',
    warning: 'bg-[#D97706]',
    danger: 'bg-[#DC2626]',
    accent: 'bg-[#F28C28]',
  };
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${colors[tone]}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColors[tone]}`} aria-hidden="true" />
      {label}
    </span>
  );
}

export function InitialsAvatar({
  name,
  color,
  size = 'md',
}: {
  name: string;
  color?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : (parts[0]?.slice(0, 2) ?? 'FO').toUpperCase();

  const palette = ['#17191C', '#334155', '#475569', '#52525B', '#27272A', '#3F3F46'];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) % 997;
  const bg = color ?? palette[hash % palette.length];

  const dims =
    size === 'sm' ? 'w-7 h-7 text-[10px]' : size === 'lg' ? 'w-11 h-11 text-sm' : 'w-8 h-8 text-[11px]';

  return (
    <span
      className={`${dims} rounded-lg inline-flex items-center justify-center font-semibold text-white shrink-0 select-none tracking-tight`}
      style={{ backgroundColor: bg }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

export function ProgressRail({
  value,
  tone = 'ink',
  className = '',
}: {
  value: number;
  tone?: 'ink' | 'accent' | 'positive' | 'danger';
  className?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  const fill = {
    ink: 'bg-[#17191C]',
    accent: 'bg-[#F28C28]',
    positive: 'bg-[#16A34A]',
    danger: 'bg-[#DC2626]',
  }[tone];

  return (
    <div className={`w-full h-1.5 bg-[#EEF0F3] rounded-full overflow-hidden ${className}`}>
      <div
        className={`h-full rounded-full transition-transform duration-300 origin-left ${fill}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function MetricStrip({
  items,
  className = '',
}: {
  items: Array<{
    label: string;
    value: string;
    hint?: string;
    tone?: 'default' | 'positive' | 'danger' | 'warning';
  }>;
  className?: string;
}) {
  const toneCls = {
    default: 'text-[#17191C]',
    positive: 'text-[#15803D]',
    danger: 'text-[#B91C1C]',
    warning: 'text-[#B45309]',
  };
  return (
    <div
      className={`bg-white border border-[#E6E8EC] rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#EEF0F3] overflow-hidden ${className}`}
    >
      {items.map((item, idx) => (
        <div
          key={item.label}
          className={`px-5 py-4 ${idx % 2 === 1 ? 'border-l border-[#EEF0F3] lg:border-l-0' : ''}`}
        >
          <div className="text-[11px] font-medium text-[#8A9099]">{item.label}</div>
          <div className={`mt-1.5 text-[20px] font-semibold tracking-tight font-mono tabular-nums ${toneCls[item.tone ?? 'default']}`}>
            {item.value}
          </div>
          {item.hint && <div className="mt-0.5 text-[11px] text-[#6B7280]">{item.hint}</div>}
        </div>
      ))}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  eyebrow,
  actions,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-6">
      <div className="min-w-0">
        {eyebrow && (
          <div className="text-[11px] font-medium text-[#8A9099] mb-1">{eyebrow}</div>
        )}
        <h1 className="text-[26px] font-semibold tracking-[-0.025em] text-[#17191C] leading-[1.15]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1.5 text-[13px] text-[#6B7280] leading-relaxed max-w-2xl">{subtitle}</p>
        )}
      </div>
      {actions && (
        <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>
      )}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-2xl',
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
  footer?: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101113]/55 backdrop-blur-[3px] forge-backdrop-enter no-print"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col bg-white rounded-2xl border border-[#E6E8EC] shadow-2xl overflow-hidden forge-modal-enter`}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#EEF0F3] shrink-0">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[#17191C] tracking-tight truncate">{title}</h2>
            {subtitle && <p className="text-xs text-[#6B7280] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#17191C] hover:bg-[#EEF0F3] shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-5 overflow-y-auto flex-1">{children}</div>
        {footer && (
          <div className="px-6 py-3.5 border-t border-[#EEF0F3] bg-[#F7F8FA] flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Eliminar',
  cancelLabel = 'Cancelar',
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      maxWidth="max-w-md"
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            className={secondaryBtnCls}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-4 py-2 text-xs font-medium text-white bg-[#B91C1C] rounded-lg hover:bg-[#991B1B] whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98]"
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" />
        <p className="text-sm text-[#4B5563] leading-relaxed">{message}</p>
      </div>
    </Modal>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="py-14 px-6 text-center bg-white border border-dashed border-[#D5D9E0] rounded-xl">
      <p className="text-sm font-semibold text-[#17191C]">{title}</p>
      <p className="text-xs text-[#6B7280] mt-1.5 max-w-sm mx-auto leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className={`mt-5 ${primaryBtnCls}`}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function SegmentedFilter<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="inline-flex items-center gap-0.5 p-1 bg-[#EEF0F3] rounded-lg overflow-x-auto max-w-full">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'bg-white text-[#17191C] shadow-[0_1px_2px_rgba(16,17,19,0.06)]'
                : 'text-[#5B626E] hover:text-[#17191C]'
            }`}
          >
            {opt.label}
            {typeof opt.count === 'number' && (
              <span className={`ml-1.5 font-mono text-[11px] tabular-nums ${active ? 'text-[#8A9099]' : 'text-[#8A9099]'}`}>
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackTitle,
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  if (failed || !src) {
    return (
      <div
        className={`flex items-center justify-center bg-[#EEF0F3] text-[#6B7280] text-xs font-medium p-4 text-center ${className}`}
      >
        {fallbackTitle || alt}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export const inputCls =
  'w-full px-3 py-2 text-[13px] bg-white border border-[#D5D9E0] rounded-lg text-[#17191C] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#17191C] focus:ring-2 focus:ring-[#17191C]/8';
export const labelCls = 'block text-xs font-medium text-[#374151] mb-1.5';
export const primaryBtnCls =
  'inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#17191C] rounded-lg hover:bg-[#26292F] active:scale-[0.985] whitespace-nowrap shrink-0 cursor-pointer';
export const accentBtnCls =
  'inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#F28C28] rounded-lg hover:bg-[#DF7A17] active:scale-[0.985] whitespace-nowrap shrink-0 cursor-pointer';
export const secondaryBtnCls =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#17191C] bg-white border border-[#D5D9E0] rounded-lg hover:bg-[#F7F8FA] hover:border-[#BFC5CF] active:scale-[0.985] whitespace-nowrap shrink-0 cursor-pointer';
