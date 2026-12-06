import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from '../utils/i18n';
import { getSafeBgUrl } from '../utils/pathUtils';
import { SectionHeader, DvButton, DvSearchInput, DvSegmented } from '../components/dv';

function ContextMenuItem({ icon, label, onClick, danger = false }) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      type="button"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onClick}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '8px 10px',
        borderRadius: 'var(--dv-radius-sm)',
        border: 'none',
        cursor: 'pointer',
        background: hovered ? 'var(--dl-glass-hover)' : 'transparent',
        color: danger
          ? 'var(--dv-danger)'
          : hovered
          ? 'var(--dv-text-primary)'
          : 'var(--dv-text-secondary)',
        fontSize: '12.5px',
        fontWeight: 500,
        textAlign: 'left',
        transition: 'background-color var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease)',
      }}
    >
      <i className={icon} style={{ width: '15px', textAlign: 'center', fontSize: '12px' }} />
      <span>{label}</span>
    </button>
  );
}

function ModpackCard({ pack, isActive, onSelect, onContextMenu, lang, t }) {
  const [hovered, setHovered] = useState(false);
  const videoRef = useRef(null);

  useEffect(() => {
    return () => {
      const videoEl = videoRef.current;
      if (videoEl) {
        try {
          videoEl.pause();
          videoEl.removeAttribute('src');
          videoEl.load();
        } catch (_) {}
      }
    };
  }, []);

  return (
    <div
      role="button"
      tabIndex={0}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => onSelect(pack)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(pack);
        }
      }}
      onContextMenu={(e) => onContextMenu(e, pack)}
      style={{
        height: '204px',
        borderRadius: 'var(--dv-radius-lg)',
        overflow: 'hidden',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '12px',
        cursor: 'pointer',
        background: 'var(--dv-surface)',
        border: `1px solid ${isActive ? 'var(--dl-accent)' : hovered ? 'var(--dl-border-strong)' : 'var(--dl-border)'}`,
        boxShadow: isActive ? '0 0 0 1px var(--dl-accent-border)' : 'var(--dl-specular)',
        transition: 'border-color var(--dv-duration-fast) var(--dv-ease), box-shadow var(--dv-duration-fast) var(--dv-ease)',
      }}
    >
      {/* Фон карточки (видео или изображение) */}
      {pack.bgVideo ? (
        <video
          key={pack.bgVideo}
          ref={videoRef}
          autoPlay loop muted playsInline
          src={getSafeBgUrl(pack.bgVideo)}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            zIndex: 0,
            transform: hovered ? 'scale(1.03)' : 'scale(1)',
            opacity: hovered ? 0.96 : 0.84,
            transition: 'transform 260ms var(--dv-ease), opacity var(--dv-duration-base) var(--dv-ease)',
            pointerEvents: 'none',
          }}
        />
      ) : (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: pack.bgImage
              ? `url('${getSafeBgUrl(pack.bgImage)}') center/cover`
              : 'var(--dv-surface)',
            zIndex: 0,
            transform: hovered ? 'scale(1.03)' : 'scale(1)',
            opacity: hovered ? 0.96 : 0.84,
            transition: 'transform 260ms var(--dv-ease), opacity var(--dv-duration-base) var(--dv-ease)',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Верхняя строка: иконка / статус + кнопка меню */}
      <div style={{ position: 'relative', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {pack.icon && typeof pack.icon === 'string' && pack.icon.startsWith('fa-') ? (
            <span className="dl-glass-elevated" style={{ width: '30px', height: '30px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--dv-radius-sm)' }}>
              <i className={pack.icon} style={{ fontSize: '14px', color: 'var(--dv-text-primary)' }} />
            </span>
          ) : pack.icon ? (
            <img
              src={getSafeBgUrl(pack.icon)}
              alt=""
              style={{ width: '28px', height: '28px', objectFit: 'contain', borderRadius: 'var(--dv-radius-xs)' }}
              onError={(e) => { e.target.style.display = 'none'; }}
            />
          ) : null}

          {isActive && (
            <span
              className="dl-glass-elevated"
              style={{
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--dl-accent)',
                padding: '3px 8px',
                borderRadius: 'var(--dv-radius-sm)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <i className="fa-solid fa-check" style={{ fontSize: '10px' }} />
              {lang === 'ru' ? 'Выбрана' : 'Active'}
            </span>
          )}
        </div>

        <button
          type="button"
          aria-label={lang === 'ru' ? 'Меню сборки' : 'Pack menu'}
          onClick={(e) => {
            e.stopPropagation();
            onContextMenu(e, pack);
          }}
          className="dl-glass-elevated"
          style={{
            width: '30px',
            height: '30px',
            borderRadius: 'var(--dv-radius-sm)',
            color: hovered ? 'var(--dv-text-primary)' : 'var(--dv-text-secondary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
          }}
        >
          <i className="fa-solid fa-ellipsis" style={{ fontSize: '13px' }} />
        </button>
      </div>

      {/* Нижняя стеклянная подложка с реальным блюром */}
      <div
        className="dl-glass"
        style={{
          position: 'relative',
          zIndex: 2,
          padding: '10px 12px',
          borderRadius: 'var(--dv-radius-md)',
        }}
      >
        <h3
          style={{
            margin: '0 0 4px 0',
            fontSize: '14.5px',
            fontWeight: 700,
            color: 'var(--dv-text-primary)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
          title={pack.name}
        >
          {pack.name}
        </h3>

        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '11.5px', color: 'var(--dv-text-secondary)' }}>
          <span className="dl-mono">{pack.mcVersion}</span>
          <span style={{ opacity: 0.4 }}>/</span>
          <span style={{ textTransform: 'capitalize' }}>{pack.loaderType}</span>
          {pack.isCustom && (
            <>
              <span style={{ opacity: 0.4 }}>/</span>
              <span style={{ color: 'var(--dv-text-muted)' }}>{t('builds_custom')}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function BuildsPage({
  modpacks = [],
  currentPack,
  onSelect,
  onDelete,
  onEdit,
  onExport,
  onPromote,
  onOpenPackSettings,
  onCreateClick,
  onImportClick,
  profile,
}) {
  const { t, lang } = useTranslation();
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');

  const [contextMenu, setContextMenu] = useState(null);
  const contextMenuRef = useRef(null);

  const handleContextMenu = (e, pack) => {
    e.preventDefault();
    e.stopPropagation();

    const MENU_WIDTH = 216;
    const MENU_HEIGHT = 280;
    let x = e.clientX;
    if (x + MENU_WIDTH > window.innerWidth - 12) x = Math.max(12, e.clientX - MENU_WIDTH);
    let y = e.clientY;
    if (y + MENU_HEIGHT > window.innerHeight - 12) y = Math.max(12, e.clientY - MENU_HEIGHT);

    setContextMenu({ x, y, pack });
  };

  const closeContextMenu = () => setContextMenu(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target)) {
        closeContextMenu();
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') closeContextMenu();
    };
    if (contextMenu) {
      window.addEventListener('pointerdown', handleClickOutside);
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      window.removeEventListener('pointerdown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  const filteredPacks = modpacks.filter((pack) => {
    if (filterType === 'official' && pack.isCustom) return false;
    if (filterType === 'custom' && !pack.isCustom) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      pack.name.toLowerCase().includes(q) ||
      (pack.mcVersion && pack.mcVersion.toLowerCase().includes(q)) ||
      (pack.loaderType && pack.loaderType.toLowerCase().includes(q))
    );
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
      <SectionHeader
        title={t('builds_title')}
        actions={
          <>
            <DvSegmented
              size="sm"
              value={filterType}
              onChange={setFilterType}
              items={[
                { id: 'all', label: lang === 'ru' ? 'Все' : 'All' },
                { id: 'official', label: lang === 'ru' ? 'Официальные' : 'Official' },
                { id: 'custom', label: lang === 'ru' ? 'Мои' : 'Custom' },
              ]}
            />
            <DvSearchInput
              value={search}
              onChange={setSearch}
              placeholder={t('builds_search')}
              width="180px"
            />
            <DvButton variant="secondary" size="sm" icon="fa-file-import" onClick={onImportClick}>
              {lang === 'ru' ? 'Импорт' : 'Import'}
            </DvButton>
            <DvButton variant="primary" size="sm" icon="fa-plus" onClick={onCreateClick}>
              {lang === 'ru' ? 'Создать' : 'Create'}
            </DvButton>
          </>
        }
      />

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '4px' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
            gap: '14px',
            paddingBottom: '16px',
          }}
        >
          {filteredPacks.map((pack) => (
            <ModpackCard
              key={pack.id}
              pack={pack}
              isActive={currentPack && currentPack.id === pack.id}
              onSelect={onSelect}
              onContextMenu={handleContextMenu}
              lang={lang}
              t={t}
            />
          ))}

          <button
            type="button"
            onClick={onCreateClick}
            className="dl-glass"
            style={{
              height: '204px',
              borderRadius: 'var(--dv-radius-lg)',
              borderStyle: 'dashed',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              cursor: 'pointer',
              color: 'var(--dv-text-secondary)',
              transition: 'border-color var(--dv-duration-fast) var(--dv-ease), color var(--dv-duration-fast) var(--dv-ease)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = 'var(--dl-accent)';
              e.currentTarget.style.color = 'var(--dv-text-primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = 'var(--dl-border)';
              e.currentTarget.style.color = 'var(--dv-text-secondary)';
            }}
          >
            <i className="fa-solid fa-plus" style={{ fontSize: '18px' }} />
            <span style={{ fontSize: '13.5px', fontWeight: 600 }}>
              {lang === 'ru' ? 'Новая сборка' : 'New Pack'}
            </span>
          </button>
        </div>
      </div>

      {/* Контекстное меню сборки */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {contextMenu && (
            <motion.div
              ref={contextMenuRef}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.12 }}
              style={{
                position: 'fixed',
                left: contextMenu.x,
                top: contextMenu.y,
                zIndex: 9999,
                minWidth: '216px',
                background: 'rgba(14, 14, 20, 0.72)',
                backdropFilter: 'var(--dl-blur)',
                WebkitBackdropFilter: 'var(--dl-blur)',
                border: '1px solid var(--dl-border-strong)',
                borderRadius: 'var(--dv-radius-lg)',
                boxShadow: 'var(--dl-specular), 0 18px 40px rgba(0,0,0,0.45)',
                padding: '6px',
              }}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div style={{ padding: '6px 10px 8px 10px', borderBottom: '1px solid var(--dl-border)', marginBottom: '4px' }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--dv-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '185px' }}>
                  {contextMenu.pack.name}
                </div>
                <div className="dl-mono" style={{ fontSize: '11px', color: 'var(--dv-text-muted)', marginTop: '2px' }}>
                  {contextMenu.pack.mcVersion} / {contextMenu.pack.loaderType}
                </div>
              </div>

              <ContextMenuItem
                icon="fa-solid fa-play"
                label={currentPack?.id === contextMenu.pack.id
                  ? (lang === 'ru' ? 'Открыть сборку' : 'Open pack')
                  : (lang === 'ru' ? 'Выбрать сборку' : 'Select pack')}
                onClick={() => {
                  onSelect(contextMenu.pack);
                  closeContextMenu();
                }}
              />

              {onOpenPackSettings && (
                <ContextMenuItem
                  icon="fa-solid fa-sliders"
                  label={t('builds_pack_settings')}
                  onClick={() => {
                    onOpenPackSettings(contextMenu.pack, 'launch');
                    closeContextMenu();
                  }}
                />
              )}

              {onOpenPackSettings && !contextMenu.pack.isCustom && (
                <ContextMenuItem
                  icon="fa-solid fa-shield-halved"
                  label={t('builds_integrity_check')}
                  onClick={() => {
                    onOpenPackSettings(contextMenu.pack, 'integrity');
                    closeContextMenu();
                  }}
                />
              )}

              {contextMenu.pack.isCustom && (
                <>
                  <div style={{ height: '1px', background: 'var(--dl-border)', margin: '4px 6px' }} />
                  <ContextMenuItem
                    icon="fa-solid fa-pen"
                    label={lang === 'ru' ? 'Редактировать' : 'Edit'}
                    onClick={() => {
                      onEdit(contextMenu.pack);
                      closeContextMenu();
                    }}
                  />
                  <ContextMenuItem
                    icon="fa-solid fa-file-export"
                    label={lang === 'ru' ? 'Экспортировать' : 'Export'}
                    onClick={() => {
                      if (onExport) onExport(contextMenu.pack.id);
                      closeContextMenu();
                    }}
                  />
                  {profile?.is_admin === 1 && onPromote && (
                    <ContextMenuItem
                      icon="fa-solid fa-cloud-arrow-up"
                      label={lang === 'ru' ? 'Опубликовать в каталог' : 'Publish as Official'}
                      onClick={() => {
                        onPromote(contextMenu.pack);
                        closeContextMenu();
                      }}
                    />
                  )}
                  <div style={{ height: '1px', background: 'var(--dl-border)', margin: '4px 6px' }} />
                  <ContextMenuItem
                    icon="fa-solid fa-trash-can"
                    label={lang === 'ru' ? 'Удалить сборку' : 'Delete'}
                    danger
                    onClick={() => {
                      onDelete(contextMenu.pack.id);
                      closeContextMenu();
                    }}
                  />
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
