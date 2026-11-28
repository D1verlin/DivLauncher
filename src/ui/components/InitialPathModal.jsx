import React, { useState, useEffect } from 'react';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, DvButton } from './dv';

export default function InitialPathModal({ isOpen, onClose }) {
  const { lang } = useTranslation();
  const [currentPath, setCurrentPath] = useState('');
  const [defaultPath, setDefaultPath] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isOpen && window.electronAPI) {
      if (window.electronAPI.getBuildsDir) {
        window.electronAPI.getBuildsDir().then(dir => {
          setCurrentPath(dir || '');
        });
      }
      if (window.electronAPI.getDefaultBuildsDir) {
        window.electronAPI.getDefaultBuildsDir().then(dir => {
          setDefaultPath(dir || '');
        });
      }
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleBrowse = async () => {
    if (window.electronAPI && window.electronAPI.selectFolder) {
      const selected = await window.electronAPI.selectFolder();
      if (selected) {
        setCurrentPath(selected);
      }
    }
  };

  const handleReset = async () => {
    if (window.electronAPI && window.electronAPI.getDefaultBuildsDir) {
      const def = await window.electronAPI.getDefaultBuildsDir();
      setCurrentPath(def);
    }
  };

  const handleConfirm = async () => {
    setIsSaving(true);
    try {
      if (window.electronAPI && window.electronAPI.setBuildsDir) {
        const savedPath = await window.electronAPI.setBuildsDir(currentPath);
        localStorage.setItem('launcher_builds_dir', savedPath || currentPath);
      } else {
        localStorage.setItem('launcher_builds_dir', currentPath);
      }
      onClose();
    } catch (err) {
      console.error('Failed to save builds dir:', err);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      style={{
        flex: 1,
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 32px',
        position: 'relative',
        zIndex: 10,
      }}
    >
      <GlassPanel
        variant="glass"
        padding="32px"
        style={{
          width: '100%',
          maxWidth: '540px',
          display: 'flex',
          flexDirection: 'column',
          gap: '24px',
        }}
      >
        <div>
          <h1
            className="dl-display"
            style={{
              fontSize: '24px',
              color: 'var(--dv-text-primary)',
              margin: '0 0 8px 0',
            }}
          >
            {lang === 'ru' ? 'Папка для сборок' : 'Builds Directory'}
          </h1>
          <p
            style={{
              color: 'var(--dv-text-secondary)',
              fontSize: '13px',
              margin: 0,
              lineHeight: 1.5,
            }}
          >
            {lang === 'ru'
              ? 'Укажите каталог для хранения клиентов Minecraft, модов и ресурспаков. Его можно изменить позже в настройках.'
              : 'Choose the folder for storing Minecraft clients, mods, and resource packs. You can change it later in Settings.'}
          </p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--dv-text-secondary)' }}>
              {lang === 'ru' ? 'Путь установки' : 'Installation Path'}
            </span>
            {defaultPath && currentPath !== defaultPath && (
              <DvButton variant="ghost" size="sm" onClick={handleReset}>
                {lang === 'ru' ? 'Сбросить по умолчанию' : 'Reset to default'}
              </DvButton>
            )}
          </div>

          <div
            className="dl-glass-subtle"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '6px 6px 6px 14px',
            }}
          >
            <span
              className="dl-mono"
              style={{
                flex: 1,
                fontSize: '12.5px',
                color: 'var(--dv-text-primary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={currentPath}
            >
              {currentPath || (lang === 'ru' ? 'Не выбрано' : 'Not selected')}
            </span>
            <DvButton variant="secondary" size="sm" icon="fa-folder-open" onClick={handleBrowse}>
              {lang === 'ru' ? 'Обзор' : 'Browse'}
            </DvButton>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <DvButton
            variant="primary"
            size="lg"
            full
            loading={isSaving}
            disabled={!currentPath}
            onClick={handleConfirm}
          >
            {lang === 'ru' ? 'Сохранить и продолжить' : 'Save and continue'}
          </DvButton>
        </div>
      </GlassPanel>
    </div>
  );
}
