import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';

export function DvSelect({
  value,
  options = [],
  onChange,
  placeholder = 'Выберите...',
  searchable = false,
  searchPlaceholder = 'Поиск...',
  disabled = false,
  mono = false,
  size = 'md',
  style,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 200, openUp: false });
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const selected = options.find((o) => String(o.value) === String(value));
  const filtered = searchable && query.trim()
    ? options.filter((o) => String(o.label).toLowerCase().includes(query.trim().toLowerCase()))
    : options;

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estHeight = Math.min(240, filtered.length * 36 + (searchable ? 46 : 12));
    const openUp = spaceBelow < estHeight && rect.top > spaceBelow;
    const minMenuWidth = Math.max(160, rect.width);
    const maxLeft = Math.max(12, window.innerWidth - minMenuWidth - 12);
    setCoords({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(rect.left, maxLeft),
      width: rect.width,
      openUp,
    });
  };

  useEffect(() => {
    if (!open || !menuRef.current) return;
    const menuRect = menuRef.current.getBoundingClientRect();
    if (menuRect.right > window.innerWidth - 12) {
      const clampedLeft = Math.max(12, window.innerWidth - menuRect.width - 12);
      setCoords((prev) => (prev.left === clampedLeft ? prev : { ...prev, left: clampedLeft }));
    }
  }, [open, filtered.length]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    setHighlightIdx(filtered.findIndex((o) => String(o.value) === String(value)));

    const onDown = (e) => {
      if (
        triggerRef.current?.contains(e.target) ||
        menuRef.current?.contains(e.target)
      ) {
        return;
      }
      setOpen(false);
      setQuery('');
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery('');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIdx((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && highlightIdx >= 0 && filtered[highlightIdx]) {
        e.preventDefault();
        onChange(filtered[highlightIdx].value);
        setOpen(false);
        setQuery('');
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open, highlightIdx, filtered.length]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={mono ? 'dl-mono' : ''}
        style={{
          width: '100%',
          height: size === 'sm' ? '34px' : '38px',
          padding: '0 12px',
          borderRadius: size === 'sm' ? 'var(--dv-radius-sm)' : 'var(--dv-radius-md)',
          background: open ? 'rgba(255, 255, 255, 0.11)' : 'var(--dl-glass-subtle)',
          border: open ? '1px solid var(--dl-accent)' : '1px solid var(--dl-border)',
          color: selected ? 'var(--dv-text-primary)' : 'var(--dv-text-muted)',
          fontSize: size === 'sm' ? '12px' : '13px',
          fontWeight: 500,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.45 : 1,
          textAlign: 'left',
          boxSizing: 'border-box',
          transition: 'border-color var(--dv-duration-fast) var(--dv-ease), background-color var(--dv-duration-fast) var(--dv-ease)',
          ...style,
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {selected?.icon && <i className={selected.icon} style={{ fontSize: '12px', color: 'var(--dl-accent)' }} />}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <i
          className="fa-solid fa-chevron-down"
          style={{
            fontSize: '10px',
            color: 'var(--dv-text-muted)',
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform var(--dv-duration-fast) var(--dv-ease)',
            flexShrink: 0,
          }}
        />
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={menuRef}
                role="listbox"
                initial={{ opacity: 0, y: coords.openUp ? 4 : -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: coords.openUp ? 4 : -4 }}
                transition={{ duration: 0.12, ease: [0.2, 0.8, 0.2, 1] }}
                style={{
                  position: 'fixed',
                  left: coords.left,
                  top: coords.openUp ? undefined : coords.top,
                  bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
                  minWidth: Math.max(160, coords.width),
                  width: 'max-content',
                  maxWidth: 'min(360px, calc(100vw - 24px))',
                  zIndex: 9999,
                  background: 'rgba(18, 20, 28, 0.58)',
                  backdropFilter: 'blur(20px) saturate(140%)',
                  WebkitBackdropFilter: 'blur(20px) saturate(140%)',
                  border: '1px solid var(--dl-border-strong)',
                  borderRadius: 'var(--dv-radius-lg)',
                  boxShadow: 'var(--dl-specular), 0 18px 40px rgba(0, 0, 0, 0.42)',
                  padding: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                }}
              >
                {searchable && (
                  <div style={{ paddingBottom: '4px', borderBottom: '1px solid var(--dl-border)' }}>
                    <input
                      type="text"
                      autoFocus
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={searchPlaceholder}
                      style={{ height: '30px', fontSize: '12px', padding: '0 10px' }}
                    />
                  </div>
                )}

                <div style={{ maxHeight: '210px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  {filtered.length === 0 ? (
                    <div style={{ padding: '10px', fontSize: '12px', color: 'var(--dv-text-muted)', textAlign: 'center' }}>
                      Ничего не найдено
                    </div>
                  ) : (
                    filtered.map((opt, idx) => {
                      const isSel = String(opt.value) === String(value);
                      const isHl = idx === highlightIdx;
                      return (
                        <button
                          key={String(opt.value)}
                          type="button"
                          role="option"
                          aria-selected={isSel}
                          onMouseEnter={() => setHighlightIdx(idx)}
                          onClick={() => {
                            onChange(opt.value);
                            setOpen(false);
                            setQuery('');
                          }}
                          className={mono ? 'dl-mono' : ''}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '10px',
                            padding: '7px 10px',
                            borderRadius: 'var(--dv-radius-sm)',
                            border: isSel ? '1px solid var(--dl-accent-border)' : '1px solid transparent',
                            background: isSel
                              ? 'var(--dl-accent-soft)'
                              : isHl
                              ? 'var(--dl-glass-hover)'
                              : 'transparent',
                            color: isSel ? 'var(--dv-text-primary)' : 'var(--dv-text-secondary)',
                            fontSize: '12.5px',
                            fontWeight: isSel ? 600 : 500,
                            cursor: 'pointer',
                            textAlign: 'left',
                            transition: 'background-color var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease), border-color var(--dv-duration-fast) var(--dv-ease)',
                          }}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                            {opt.icon && <i className={opt.icon} style={{ fontSize: '12px', color: 'var(--dl-accent)', flexShrink: 0 }} />}
                            <span style={{ whiteSpace: 'nowrap' }}>
                              {opt.label}
                            </span>
                          </span>
                          {isSel && <i className="fa-solid fa-check" style={{ fontSize: '11px', color: 'var(--dl-accent)', flexShrink: 0 }} />}
                        </button>
                      );
                    })
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
