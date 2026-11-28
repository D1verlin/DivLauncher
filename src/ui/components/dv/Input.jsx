import React from 'react';

export function DvToggle({ checked, onChange, disabled = false, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      style={{
        width: '40px',
        height: '22px',
        borderRadius: 'var(--dv-radius-sm)',
        border: '1px solid var(--dl-border-strong)',
        background: checked ? 'var(--dl-accent)' : 'var(--dl-glass-subtle)',
        position: 'relative',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        flexShrink: 0,
        transition: 'background-color var(--dv-duration-fast) var(--dv-ease)',
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: '2px',
          left: '2px',
          width: '16px',
          height: '16px',
          borderRadius: 'var(--dv-radius-xs)',
          background: checked ? 'var(--dl-accent-fg)' : 'var(--dv-text-primary)',
          transform: checked ? 'translateX(18px)' : 'translateX(0)',
          transition: 'transform var(--dv-duration-fast) var(--dv-ease)',
        }}
      />
    </button>
  );
}

export function DvSegmented({ items, value, onChange, size = 'md', style }) {
  const height = size === 'sm' ? '34px' : '38px';
  return (
    <div
      role="tablist"
      className="dl-glass-subtle"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '3px',
        padding: '3px',
        height,
        boxSizing: 'border-box',
        borderRadius: 'var(--dv-radius-md)',
        flexShrink: 0,
        ...style,
      }}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              height: '100%',
              padding: item.label ? (size === 'sm' ? '0 10px' : '0 13px') : '0 9px',
              borderRadius: 'var(--dv-radius-sm)',
              border: 'none',
              background: active ? 'var(--dl-accent)' : 'transparent',
              color: active ? 'var(--dl-accent-fg)' : 'var(--dv-text-secondary)',
              fontSize: size === 'sm' ? '12px' : '12.5px',
              fontWeight: active ? 600 : 500,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              transition: 'background-color var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease)',
            }}
          >
            {item.icon && (
              <i
                className={item.icon.includes(' ') ? item.icon : `fa-solid ${item.icon}`}
                style={{ fontSize: '12px' }}
              />
            )}
            {item.label && <span>{item.label}</span>}
            {typeof item.count === 'number' && (
              <span className="dv-tabular" style={{ opacity: 0.75, fontSize: '11px' }}>
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function DvSearchInput({ value, onChange, placeholder, style, width = '220px' }) {
  return (
    <div style={{ position: 'relative', width, flexShrink: 0, ...style }}>
      <i
        className="fa-solid fa-magnifying-glass"
        style={{
          position: 'absolute',
          left: '11px',
          top: '50%',
          transform: 'translateY(-50%)',
          fontSize: '12px',
          color: 'var(--dv-text-muted)',
          pointerEvents: 'none',
        }}
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{
          paddingLeft: '32px',
          paddingRight: value ? '28px' : '12px',
          height: '34px',
        }}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange('')}
          style={{
            position: 'absolute',
            right: '6px',
            top: '50%',
            transform: 'translateY(-50%)',
            width: '22px',
            height: '22px',
            borderRadius: 'var(--dv-radius-xs)',
            border: 'none',
            background: 'transparent',
            color: 'var(--dv-text-muted)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '11px',
          }}
        >
          <i className="fa-solid fa-xmark" />
        </button>
      )}
    </div>
  );
}
