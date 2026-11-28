import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, SectionHeader, DvButton, Divider } from './dv';

export default function PromotePackModal({ isOpen, pack, onClose, onSuccess }) {
  const { lang } = useTranslation();
  const [step, setStep] = useState('idle'); // 'idle' | 'exporting' | 'uploading_zip' | 'updating_json' | 'success' | 'error'
  const [progressText, setProgressText] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setStep('idle');
      setProgressText('');
      setErrorMessage('');
      setProgressPercent(0);
    }
  }, [isOpen]);

  if (!isOpen || !pack) return null;

  const isBusy = step === 'exporting' || step === 'uploading_zip' || step === 'updating_json';

  const handlePromote = async () => {
    try {
      setStep('exporting');
      setProgressText(lang === 'ru' ? 'Архивация и экспорт файлов сборки...' : 'Exporting build files...');
      setProgressPercent(15);

      const exportRes = await window.electronAPI.exportCustomPack(pack.id);
      if (!exportRes || !exportRes.success || !exportRes.filePath) {
        throw new Error(exportRes?.error || (lang === 'ru' ? 'Не удалось экспортировать сборку' : 'Failed to export pack'));
      }

      const localZipPath = exportRes.filePath;

      setStep('uploading_zip');
      setProgressText(lang === 'ru' ? 'Загрузка архива сборки на хостинг...' : 'Uploading pack archive to hosting...');
      setProgressPercent(40);

      const remoteZipKey = `DivLauncher/packs/${pack.id}.zip`;
      const uploadRes = await window.electronAPI.r2UploadFile(remoteZipKey, localZipPath);
      if (!uploadRes || !uploadRes.success) {
        throw new Error(uploadRes?.error || (lang === 'ru' ? 'Ошибка загрузки архива на хостинг' : 'Failed to upload archive to hosting'));
      }

      const packZipUrl = uploadRes.url || `https://mc.diverlin.ru/${remoteZipKey}`;

      setStep('updating_json');
      setProgressText(lang === 'ru' ? 'Обновление реестра официальных сборок...' : 'Updating modpacks.json catalog...');
      setProgressPercent(75);

      const jsonRes = await window.electronAPI.r2GetModsJson('DivLauncher/modpacks.json');
      let currentPacks = [];
      if (jsonRes && jsonRes.success && Array.isArray(jsonRes.data)) {
        currentPacks = jsonRes.data;
      }

      const officialEntry = {
        id: pack.id,
        name: pack.name,
        titleColor: pack.titleColor || '#ffffff',
        mcVersion: pack.mcVersion,
        loaderType: pack.loaderType,
        loaderVersion: pack.loaderVersion || 'latest',
        clientDir: `clients/${pack.id}`,
        bgImage: pack.bgImage || '',
        bgVideo: pack.bgVideo || '',
        icon: pack.icon || 'fa-cube',
        packZipUrl: packZipUrl,
        useZip: true,
      };

      if (pack.installerUrl) officialEntry.installerUrl = pack.installerUrl;
      if (pack.installerName) officialEntry.installerName = pack.installerName;
      if (pack.forgeUrl) officialEntry.forgeUrl = pack.forgeUrl;
      if (pack.forgeInstallerName) officialEntry.forgeInstallerName = pack.forgeInstallerName;

      const existingIdx = currentPacks.findIndex(p => p.id === pack.id);
      if (existingIdx > -1) {
        currentPacks[existingIdx] = { ...currentPacks[existingIdx], ...officialEntry };
      } else {
        currentPacks.push(officialEntry);
      }

      const saveRes = await window.electronAPI.r2SaveModsJson('DivLauncher/modpacks.json', currentPacks);
      if (!saveRes || !saveRes.success) {
        throw new Error(saveRes?.error || (lang === 'ru' ? 'Не удалось сохранить modpacks.json' : 'Failed to save modpacks.json'));
      }

      setProgressPercent(100);
      setStep('success');
      if (onSuccess) onSuccess(officialEntry);
    } catch (err) {
      console.error('Promotion error:', err);
      setErrorMessage(err.message);
      setStep('error');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', minHeight: 0 }}>
      <SectionHeader
        title={lang === 'ru' ? 'Публикация сборки' : 'Publish Modpack'}
        subtitle={lang === 'ru' ? 'Перевод локальной сборки в каталог официальных сборок R2' : 'Publish local pack to the official R2 catalog'}
        actions={
          !isBusy && (
            <DvButton variant="secondary" size="sm" icon="fa-arrow-left" onClick={onClose}>
              {lang === 'ru' ? 'К сборкам' : 'Back to Builds'}
            </DvButton>
          )
        }
      />

      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <GlassPanel variant="glass" padding="28px" style={{ width: '100%', maxWidth: '520px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
                {pack.name}
              </div>
              <div className="dl-mono" style={{ fontSize: '12px', color: 'var(--dv-text-secondary)', marginTop: '4px' }}>
                {pack.mcVersion} / {pack.loaderType}
              </div>
            </div>
            <i className="fa-solid fa-cloud-arrow-up" style={{ fontSize: '20px', color: 'var(--dl-accent)' }} />
          </div>

          <Divider spacing={18} />

          {step === 'idle' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <p style={{ color: 'var(--dv-text-secondary)', fontSize: '13px', lineHeight: 1.55, margin: 0 }}>
                {lang === 'ru'
                  ? 'Сборка будет запакована в ZIP-архив, загружена в облачное хранилище R2 и добавлена в общий реестр официальных сборок.'
                  : 'The pack will be compressed into a ZIP archive, uploaded to R2 storage, and registered in the official modpack catalog.'}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <DvButton variant="ghost" onClick={onClose}>
                  {lang === 'ru' ? 'Отмена' : 'Cancel'}
                </DvButton>
                <DvButton variant="primary" icon="fa-cloud-arrow-up" onClick={handlePromote}>
                  {lang === 'ru' ? 'Опубликовать' : 'Publish'}
                </DvButton>
              </div>
            </div>
          )}

          {isBusy && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '8px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--dv-text-primary)' }}>
                  <i className="fa-solid fa-circle-notch fa-spin" style={{ marginRight: '8px', color: 'var(--dl-accent)' }} />
                  {progressText}
                </span>
                <span className="dl-mono" style={{ fontSize: '12px', color: 'var(--dv-text-secondary)' }}>
                  {progressPercent}%
                </span>
              </div>
              <div style={{ width: '100%', height: '6px', background: 'rgba(255,255,255,0.08)', borderRadius: '3px', overflow: 'hidden' }}>
                <motion.div
                  animate={{ width: `${progressPercent}%` }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  style={{ height: '100%', background: 'var(--dl-accent)', borderRadius: '3px' }}
                />
              </div>
            </div>
          )}

          {step === 'success' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--dv-success)', fontWeight: 700, fontSize: '14px' }}>
                <i className="fa-solid fa-circle-check" />
                <span>{lang === 'ru' ? 'Сборка опубликована' : 'Pack published'}</span>
              </div>
              <p style={{ color: 'var(--dv-text-secondary)', fontSize: '13px', margin: 0, lineHeight: 1.5 }}>
                {lang === 'ru'
                  ? 'Сборка добавлена в официальный каталог и доступна всем пользователям лаунчера.'
                  : 'The pack is now in the official catalog and visible to all launcher users.'}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <DvButton variant="primary" onClick={onClose}>
                  {lang === 'ru' ? 'Готово' : 'Done'}
                </DvButton>
              </div>
            </div>
          )}

          {step === 'error' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                <i className="fa-solid fa-triangle-exclamation" style={{ color: 'var(--dv-danger)', fontSize: '15px', marginTop: '2px' }} />
                <p style={{ color: 'var(--dv-danger)', fontSize: '13px', margin: 0, lineHeight: 1.45 }}>
                  {errorMessage}
                </p>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <DvButton variant="ghost" onClick={onClose}>
                  {lang === 'ru' ? 'Закрыть' : 'Close'}
                </DvButton>
                <DvButton variant="secondary" onClick={handlePromote}>
                  {lang === 'ru' ? 'Повторить' : 'Retry'}
                </DvButton>
              </div>
            </div>
          )}
        </GlassPanel>
      </div>
    </div>
  );
}
