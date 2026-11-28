import React, { useState, useEffect } from 'react';
import { useTranslation } from '../utils/i18n';
import { GlassPanel, SectionHeader, DvButton, Divider } from '../components/dv';

const R2_BASE = 'https://mc.diverlin.ru';
const RELEASE_NOTES_URL = `${R2_BASE}/DivLauncher/release-notes.md`;

function parseMarkdownChangelog(md) {
  if (!md) return [];
  const sections = [];
  let current = null;
  for (const line of md.split('\n')) {
    const versionMatch = line.match(/^#{1,2}\s+v?([\d.]+)/);
    if (versionMatch) {
      if (current) sections.push(current);
      current = { version: versionMatch[1], items: [] };
    } else if (current && line.match(/^[-*]\s+/)) {
      current.items.push(line.replace(/^[-*]\s+/, '').trim());
    }
  }
  if (current) sections.push(current);
  return sections;
}

function classifyChangelogItem(itemText) {
  const text = itemText.toLowerCase();
  let cleanText = itemText.replace(/^[\s✨🛠🐛\-*•›>\+]*\s*/, '').trim();
  cleanText = cleanText
    .replace(/^(?:новое|new|добавлено|added|улучшение|улучшения|improvement|improvements|изменено|changed|исправление|исправления|fixed|fix|fixes)\s*:\s*/i, '')
    .trim();

  if (text.includes('новое') || text.includes('new') || text.includes('добавлено') || text.includes('added') || text.includes('✨')) {
    return { type: 'new', text: cleanText };
  }
  if (text.includes('исправлено') || text.includes('fixed') || text.includes('fix') || text.includes('исправление') || text.includes('🐛')) {
    return { type: 'fix', text: cleanText };
  }
  return { type: 'improvement', text: cleanText };
}

export default function UpdatePage({ onBack }) {
  const { lang } = useTranslation();
  const [currentVersion, setCurrentVersion] = useState('...');
  const [updateStatus, setUpdateStatus] = useState('idle');
  const [downloadPercent, setDownloadPercent] = useState(0);
  const [latestVersion, setLatestVersion] = useState('');
  const [changelog, setChangelog] = useState([]);
  const [changelogLoading, setChangelogLoading] = useState(true);

  const isRu = lang === 'ru';

  useEffect(() => {
    if (window.electronAPI?.getAppVersion) {
      window.electronAPI.getAppVersion().then(v => setCurrentVersion(v));
    }

    const FALLBACK_CHANGELOG = [
      {
        version: '1.2.5',
        items: isRu ? [
          'Новое: Экран обновления приложения с логом изменений и поддержкой авто-установки',
          'Новое: Интегрированный мессенджер и личные/групповые чаты в реальном времени',
          'Улучшения: Наглядный 4-этапный Stepper скачивания ресурсов и запуска Minecraft',
          'Исправления: Панель детального стектрейса при возникновении ошибок',
          'Улучшения: Система пингов статуса и авто-переход в Offline при закрытии',
          'Улучшения: Кастомизация бокового меню и выбор акцентного цвета'
        ] : [
          'New: Launcher update page with changelog and auto-install support',
          'New: Integrated messenger with direct & group chats (real-time SSE)',
          'Improvements: Visual 4-step Stepper for downloading assets and launching Minecraft',
          'Fixes: Error stacktrace panel with copy button',
          'Improvements: Online Heartbeat ping system and automatic Offline trigger on quit',
          'Improvements: Sidebar customization and accent preset picker'
        ]
      }
    ];

    fetch(`${RELEASE_NOTES_URL}?t=${Date.now()}`)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then(md => {
        const parsed = parseMarkdownChangelog(md);
        setChangelog(parsed.length > 0 ? parsed : FALLBACK_CHANGELOG);
      })
      .catch(() => {
        setChangelog(FALLBACK_CHANGELOG);
      })
      .finally(() => setChangelogLoading(false));

    if (window.electronAPI) {
      window.electronAPI.onUpdateAvailable((event, v) => {
        setLatestVersion(v || '');
        setUpdateStatus('available');
      });
      window.electronAPI.onUpdateNotAvailable?.(() => {
        setUpdateStatus('latest');
      });
      window.electronAPI.onUpdateProgress((event, pct) => {
        setDownloadPercent(pct);
        setUpdateStatus('downloading');
      });
      window.electronAPI.onUpdateDownloaded(() => {
        setUpdateStatus('downloaded');
      });
    }
    return () => {
      window.electronAPI?.removeAllListeners?.('update-available');
      window.electronAPI?.removeAllListeners?.('update-not-available');
      window.electronAPI?.removeAllListeners?.('update-progress');
      window.electronAPI?.removeAllListeners?.('update-downloaded');
    };
  }, [isRu]);

  const handleCheckUpdates = () => {
    setUpdateStatus('checking');
    window.electronAPI?.checkForUpdates();
    setTimeout(() => {
      setUpdateStatus(prev => prev === 'checking' ? 'idle' : prev);
    }, 10000);
  };

  const handleDownloadUpdate = () => {
    setUpdateStatus('downloading');
    setDownloadPercent(0);
    window.electronAPI?.downloadUpdate?.();
  };

  const getStatusLabel = (status) => {
    switch (status) {
      case 'checking': return isRu ? 'Проверка...' : 'Checking...';
      case 'available': return isRu ? `Доступна v${latestVersion}` : `v${latestVersion} available`;
      case 'downloading': return isRu ? 'Загрузка обновления...' : 'Downloading update...';
      case 'downloaded': return isRu ? 'Готово к установке' : 'Ready to install';
      case 'error': return isRu ? 'Ошибка проверки' : 'Check error';
      case 'latest':
      case 'idle':
      default: return isRu ? 'Установлена актуальная версия' : 'Up to date';
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'checking':
      case 'downloading': return 'var(--dv-info)';
      case 'available': return 'var(--dl-accent)';
      case 'downloaded': return 'var(--dv-success)';
      case 'error': return 'var(--dv-danger)';
      default: return 'var(--dv-text-secondary)';
    }
  };

  const renderCategory = (label, icon, color, items) => {
    if (!items.length) return null;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', color, fontSize: '12px', fontWeight: 700 }}>
          <i className={`fa-solid ${icon}`} style={{ fontSize: '11.5px' }} />
          <span>{label}</span>
        </div>
        <ul style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '5px', listStyle: 'disc' }}>
          {items.map((text, i) => (
            <li key={i} style={{ color: 'var(--dv-text-secondary)', fontSize: '13px', lineHeight: 1.5 }}>
              {text}
            </li>
          ))}
        </ul>
      </div>
    );
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <SectionHeader
        title={isRu ? 'Обновление лаунчера' : 'Launcher Updates'}
        subtitle={isRu ? 'Управление версиями и история изменений' : 'Version management and release notes'}
        actions={
          onBack && (
            <DvButton variant="secondary" size="sm" icon="fa-arrow-left" onClick={onBack}>
              {isRu ? 'Назад' : 'Back'}
            </DvButton>
          )
        }
      />

      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'minmax(230px, 300px) 1fr', gap: '16px', minHeight: 0 }}>
        {/* Левая колонка: версия и действия */}
        <GlassPanel variant="glass" padding="20px" style={{ display: 'flex', flexDirection: 'column', gap: '16px', alignSelf: 'start' }}>
          <div>
            <div style={{ fontSize: '12px', color: 'var(--dv-text-muted)', marginBottom: '4px' }}>
              {isRu ? 'Установленная версия' : 'Installed version'}
            </div>
            <div className="dl-mono" style={{ fontSize: '28px', fontWeight: 700, color: 'var(--dv-text-primary)' }}>
              v{currentVersion}
            </div>
          </div>

          <Divider spacing={0} />

          <div>
            <div style={{ fontSize: '12px', color: 'var(--dv-text-muted)', marginBottom: '4px' }}>
              {isRu ? 'Статус' : 'Status'}
            </div>
            {updateStatus === 'checking' || updateStatus === 'downloading' ? (
              <dv-shiny-text class="dl-shiny-status" text={getStatusLabel(updateStatus)} speed="2.2" />
            ) : (
              <div style={{ fontSize: '13px', fontWeight: 600, color: getStatusColor(updateStatus) }}>
                {getStatusLabel(updateStatus)}
              </div>
            )}
          </div>

          {updateStatus === 'downloading' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                <span style={{ color: 'var(--dv-text-secondary)' }}>{latestVersion ? `v${latestVersion}` : '...'}</span>
                <span className="dl-mono" style={{ color: 'var(--dv-text-primary)', fontWeight: 600 }}>{downloadPercent}%</span>
              </div>
              <div style={{ width: '100%', height: '5px', background: 'rgba(255,255,255,0.08)', borderRadius: '3px', overflow: 'hidden' }}>
                <div style={{ width: `${downloadPercent}%`, height: '100%', background: 'var(--dl-accent)', transition: 'width 0.2s linear' }} />
              </div>
            </div>
          )}

          <div style={{ marginTop: '4px' }}>
            {(updateStatus === 'idle' || updateStatus === 'latest' || updateStatus === 'error') && (
              <DvButton variant="primary" full icon="fa-arrows-rotate" onClick={handleCheckUpdates}>
                {isRu ? 'Проверить обновления' : 'Check for updates'}
              </DvButton>
            )}
            {updateStatus === 'checking' && (
              <DvButton variant="secondary" full loading disabled>
                {isRu ? 'Поиск обновлений...' : 'Searching...'}
              </DvButton>
            )}
            {updateStatus === 'available' && (
              <DvButton variant="primary" full icon="fa-download" onClick={handleDownloadUpdate}>
                {isRu ? `Скачать v${latestVersion}` : `Download v${latestVersion}`}
              </DvButton>
            )}
            {updateStatus === 'downloaded' && (
              <DvButton variant="primary" full icon="fa-arrows-rotate" onClick={() => window.electronAPI?.restartAndInstall()}>
                {isRu ? 'Перезапустить и обновить' : 'Restart and install'}
              </DvButton>
            )}
          </div>
        </GlassPanel>

        {/* Правая колонка: история изменений */}
        <GlassPanel variant="glass" padding="20px" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--dv-text-primary)', marginBottom: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <i className="fa-solid fa-list-check" style={{ color: 'var(--dv-text-muted)', fontSize: '13px' }} />
            <span>{isRu ? 'История изменений' : 'Changelog'}</span>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', paddingRight: '6px' }}>
            {changelogLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--dv-text-muted)', padding: '16px 0' }}>
                <i className="fa-solid fa-circle-notch fa-spin" />
                <span>{isRu ? 'Загрузка списка изменений...' : 'Loading changelog...'}</span>
              </div>
            ) : changelog.length === 0 ? (
              <p style={{ color: 'var(--dv-text-muted)', fontSize: '13px' }}>
                {isRu ? 'Список изменений недоступен.' : 'Changelog not available.'}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                {changelog.map((section, idx) => {
                  const categorized = { new: [], improvement: [], fix: [] };
                  section.items.forEach(item => {
                    const { type, text } = classifyChangelogItem(item);
                    categorized[type].push(text);
                  });
                  const isCurrent = section.version === currentVersion;

                  return (
                    <div key={section.version}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                        <span className="dl-mono" style={{ fontSize: '14px', fontWeight: 700, color: isCurrent ? 'var(--dl-accent)' : 'var(--dv-text-primary)' }}>
                          v{section.version}
                        </span>
                        {isCurrent && (
                          <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--dv-success)' }}>
                            {isRu ? 'Текущая' : 'Current'}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        {renderCategory(isRu ? 'Новое' : 'New', 'fa-circle-plus', 'var(--dv-success)', categorized.new)}
                        {renderCategory(isRu ? 'Улучшения' : 'Improvements', 'fa-screwdriver-wrench', 'var(--dv-info)', categorized.improvement)}
                        {renderCategory(isRu ? 'Исправления' : 'Fixes', 'fa-bug-slash', 'var(--dv-danger)', categorized.fix)}
                      </div>

                      {idx < changelog.length - 1 && <Divider spacing={18} />}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </GlassPanel>
      </div>
    </div>
  );
}
