import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { DvButton } from './Button';

/* Portal Tooltip — zero stacking-context / Shadow DOM / clipping layer bugs */
export function DvTooltip({ text, placement = 'top', children, style }) {
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const triggerRef = useRef(null);

  const show = () => {
    if (!text || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    if (placement === 'right') {
      setCoords({ top: rect.top + rect.height / 2, left: rect.right + 10 });
    } else if (placement === 'bottom') {
      setCoords({ top: rect.bottom + 8, left: Math.max(12, Math.min(window.innerWidth - 12, rect.left + rect.width / 2)) });
    } else {
      setCoords({ top: rect.top - 8, left: Math.max(12, Math.min(window.innerWidth - 12, rect.left + rect.width / 2)) });
    }
    setVisible(true);
  };

  const hide = () => setVisible(false);

  const transform =
    placement === 'right'
      ? 'translateY(-50%)'
      : placement === 'bottom'
      ? 'translateX(-50%)'
      : 'translate(-50%, -100%)';

  return (
    <span
      ref={triggerRef}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      style={{ display: 'inline-flex', ...style }}
    >
      {children}
      {visible &&
        text &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="dl-glass-elevated"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              transform,
              zIndex: 9999,
              pointerEvents: 'none',
              padding: '5px 10px',
              borderRadius: 'var(--dv-radius-sm)',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--dv-text-primary)',
              whiteSpace: 'nowrap',
              boxShadow: 'var(--dl-specular), 0 8px 20px rgba(0, 0, 0, 0.35)',
            }}
          >
            {text}
          </div>,
          document.body
        )}
    </span>
  );
}

function getSemanticIcon(type) {
  switch (type) {
    case 'success':
      return { icon: 'fa-circle-check', color: 'var(--dv-success)' };
    case 'warning':
      return { icon: 'fa-triangle-exclamation', color: 'var(--dv-warning)' };
    case 'info':
      return { icon: 'fa-circle-info', color: 'var(--dv-info)' };
    case 'error':
    default:
      return { icon: 'fa-circle-xmark', color: 'var(--dv-danger)' };
  }
}

export function detectAlertType(title, message, explicitType) {
  if (explicitType && explicitType !== 'auto') return explicitType;
  const tLower = (title || '').toLowerCase();
  const mLower = (message || '').toLowerCase();
  if (
    tLower.includes('ошибка') || tLower.includes('error') ||
    tLower.includes('сбой') || tLower.includes('не удалось') ||
    tLower.includes('fail')
  ) {
    return 'error';
  }
  if (tLower.includes('внимание') || tLower.includes('warning') || tLower.includes('предупреждение')) {
    return 'warning';
  }
  if (
    tLower.includes('успешно') || tLower.includes('success') ||
    tLower.includes('создан') || tLower.includes('сохранено') ||
    tLower.includes('восстановлена') || tLower.includes('удален') ||
    tLower.includes('готово') || mLower.includes('успешно') ||
    mLower.includes('success')
  ) {
    return 'success';
  }
  if (tLower.includes('инфо') || tLower.includes('info')) {
    return 'info';
  }
  return 'error';
}

/* Non-blocking Toast Stack (replaces AlertModal — zero fullscreen overlays) */
export function ToastStack({ toasts, onDismiss }) {
  return (
    <div
      style={{
        position: 'absolute',
        right: '16px',
        bottom: '16px',
        zIndex: 900,
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        maxWidth: '360px',
        width: 'calc(100% - 32px)',
        pointerEvents: 'none',
      }}
    >
      <AnimatePresence>
        {toasts.map((toast) => {
          const sem = getSemanticIcon(toast.type);
          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
              style={{
                pointerEvents: 'auto',
                background: 'var(--dl-glass-dense)',
                backdropFilter: 'var(--dl-blur)',
                WebkitBackdropFilter: 'var(--dl-blur)',
                border: '1px solid var(--dl-border-strong)',
                borderRadius: 'var(--dv-radius-lg)',
                padding: '12px 14px',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
              }}
            >
              <i
                className={`fa-solid ${sem.icon}`}
                style={{ color: sem.color, fontSize: '15px', marginTop: '2px', flexShrink: 0 }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                {toast.title && (
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--dv-text-primary)', marginBottom: '2px' }}>
                    {toast.title}
                  </div>
                )}
                {toast.message && (
                  <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', lineHeight: 1.4, wordBreak: 'break-word' }}>
                    {toast.message}
                  </div>
                )}
              </div>
              <button
                type="button"
                aria-label="Закрыть уведомление"
                onClick={() => onDismiss(toast.id)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--dv-text-muted)',
                  cursor: 'pointer',
                  padding: '2px 4px',
                  fontSize: '12px',
                  flexShrink: 0,
                }}
              >
                <i className="fa-solid fa-xmark" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

/* Non-blocking Inline Confirmation Bar (replaces ConfirmModal) */
export function InlineConfirmBar({ confirm, cancelLabel, confirmLabel }) {
  return (
    <AnimatePresence>
      {confirm && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
          style={{
            marginBottom: '12px',
            background: 'var(--dl-glass-dense)',
            backdropFilter: 'var(--dl-blur)',
            WebkitBackdropFilter: 'var(--dl-blur)',
            border: '1px solid var(--dl-border-strong)',
            borderRadius: 'var(--dv-radius-lg)',
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
            <i
              className="fa-solid fa-triangle-exclamation"
              style={{ color: 'var(--dv-warning)', fontSize: '16px', flexShrink: 0 }}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                {confirm.title}
              </div>
              {confirm.message && (
                <div style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '2px' }}>
                  {confirm.message}
                </div>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <DvButton variant="ghost" size="sm" onClick={confirm.onCancel}>
              {cancelLabel}
            </DvButton>
            <DvButton variant="danger" size="sm" onClick={confirm.onConfirm}>
              {confirmLabel}
            </DvButton>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
