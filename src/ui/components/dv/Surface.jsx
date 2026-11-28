import React from 'react';

export function GlassPanel({
  variant = 'glass', // 'glass' | 'elevated' | 'subtle'
  padding = '16px',
  style,
  className = '',
  children,
  ...rest
}) {
  const cls =
    variant === 'elevated'
      ? 'dl-glass-elevated'
      : variant === 'subtle'
      ? 'dl-glass-subtle'
      : 'dl-glass';

  return (
    <div
      className={`${cls} ${className}`.trim()}
      style={{ padding, ...style }}
      {...rest}
    >
      {children}
    </div>
  );
}

export function SectionHeader({ title, subtitle, actions, style }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px 16px',
        marginBottom: '14px',
        flexShrink: 0,
        ...style,
      }}
    >
      <div style={{ minWidth: 0 }}>
        {typeof title === 'string' ? (
          <dv-blur-text
            class="dl-page-title"
            text={title}
            by="words"
            delay="30"
          />
        ) : (
          <h1
            className="dl-display"
            style={{
              fontSize: 'clamp(19px, 2vw, 23px)',
              color: 'var(--dv-text-primary)',
              margin: 0,
            }}
          >
            {title}
          </h1>
        )}
        {subtitle && (
          <p
            style={{
              margin: '4px 0 0 0',
              fontSize: '12.5px',
              color: 'var(--dv-text-secondary)',
            }}
          >
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px', flexShrink: 0 }}>
          {actions}
        </div>
      )}
    </div>
  );
}

export function PackTitleText({ text, effect = 'blur', preview = false }) {
  const safeText = text || 'DivLauncher';
  const cls = preview ? 'dl-pack-title-preview' : 'dl-pack-title-effect';
  const key = `${effect}:${safeText}`;

  switch (effect) {
    case 'split':
      return <dv-split-text key={key} class={cls} text={safeText} by="chars" stagger="24" />;
    case 'shiny':
      return <dv-shiny-text key={key} class={cls} text={safeText} speed="3" />;
    case 'decrypted':
      return <dv-decrypted-text key={key} class={cls} text={safeText} trigger="both" speed="30" />;
    case 'rolling':
      return <dv-rolling-text key={key} class={cls} text={safeText} stagger="16" />;
    case 'echo':
      return <dv-echo-text key={key} class={cls} text={safeText} layers="4" />;
    case 'pressure':
      return <dv-text-pressure key={key} class={cls} text={safeText} radius="130" />;
    case 'blur':
    default:
      return <dv-blur-text key={key} class={cls} text={safeText} by="words" delay="40" />;
  }
}

export function Divider({ spacing = 12, style }) {
  return (
    <div
      style={{
        height: '1px',
        width: '100%',
        background: 'var(--dl-border)',
        margin: `${spacing}px 0`,
        flexShrink: 0,
        ...style,
      }}
    />
  );
}
