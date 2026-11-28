import React from 'react';

export function DvButton({
  variant = 'secondary', // 'primary' | 'secondary' | 'ghost' | 'danger'
  size = 'md',           // 'sm' | 'md' | 'lg'
  icon,
  loading = false,
  full = false,
  type = 'button',
  className = '',
  style,
  children,
  disabled,
  ...rest
}) {
  const sizeClass = size === 'sm' ? 'dl-btn-sm' : size === 'lg' ? 'dl-btn-lg' : '';
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`dl-btn dl-btn-${variant} ${sizeClass} ${className}`.trim()}
      style={{ width: full ? '100%' : undefined, ...style }}
      {...rest}
    >
      {loading ? (
        <i className="fa-solid fa-circle-notch fa-spin" style={{ fontSize: '12px' }} />
      ) : icon ? (
        <i className={icon.includes(' ') ? icon : `fa-solid ${icon}`} style={{ fontSize: size === 'sm' ? '12px' : '13px' }} />
      ) : null}
      {children}
    </button>
  );
}

export function DvIconButton({
  icon,
  label,
  variant = 'ghost',
  size = 34,
  active = false,
  danger = false,
  style,
  ...rest
}) {
  const bg = active
    ? 'var(--dl-accent)'
    : danger && variant === 'secondary'
    ? 'rgba(248, 113, 113, 0.12)'
    : variant === 'secondary'
    ? 'rgba(255, 255, 255, 0.07)'
    : 'transparent';

  const borderColor = active
    ? 'var(--dl-accent-border)'
    : danger && variant === 'secondary'
    ? 'rgba(248, 113, 113, 0.28)'
    : variant === 'secondary'
    ? 'var(--dl-border)'
    : 'transparent';

  const color = active
    ? 'var(--dl-accent-fg)'
    : danger
    ? 'var(--dv-danger)'
    : 'var(--dv-text-secondary)';

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="dl-btn"
      style={{
        width: size,
        minWidth: size,
        height: size,
        padding: 0,
        borderRadius: size <= 32 ? 'var(--dv-radius-sm)' : 'var(--dv-radius-md)',
        background: bg,
        border: `1px solid ${borderColor}`,
        boxShadow: variant === 'secondary' && !active ? 'var(--dl-specular)' : 'none',
        color,
        flexShrink: 0,
        ...style,
      }}
      {...rest}
    >
      <i className={icon.includes(' ') ? icon : `fa-solid ${icon}`} style={{ fontSize: size >= 40 ? '15px' : '13px' }} />
    </button>
  );
}
