import { open } from '@tauri-apps/plugin-dialog';
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { openPath } from '@tauri-apps/plugin-opener';
import { ReactNode, useEffect, useState } from 'react';
import { resetCoverCache } from '../components/Cover';
import { Folder, Trash } from '../components/icons';
import { api } from '../lib/api';
import { fmtBytes } from '../lib/format';
import { useT } from '../lib/i18n';
import { useApp } from '../lib/store';
import type { Paths } from '../lib/types';
import { PROVIDERS } from '../providers';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <h2 className="section-title">{title}</h2>
      <div className="settings-card">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="setting-label">
        <div>{label}</div>
        {hint && <div className="muted small">{hint}</div>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map(([v, l]) => (
        <button key={v} className={v === value ? 'active' : ''} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

async function pickDir(): Promise<string | null> {
  const r = await open({ directory: true, multiple: false });
  return typeof r === 'string' ? r : null;
}

export function SettingsPage() {
  const t = useT();
  const s = useApp((x) => x.settings);
  const patch = useApp((x) => x.patchSettings);
  const scanning = useApp((x) => x.scanning);
  const scan = useApp((x) => x.scan);
  const showToast = useApp((x) => x.showToast);
  const [paths, setPaths] = useState<Paths | null>(null);
  const [cacheBytes, setCacheBytes] = useState(0);
  const [restartNeeded, setRestartNeeded] = useState(false);

  const refreshPaths = () => api.getPaths().then(setPaths).catch(() => {});
  const refreshCache = () => api.cacheSize().then(setCacheBytes).catch(() => {});

  useEffect(() => {
    refreshPaths();
    refreshCache();
    isEnabled().then((v) => v !== s.autostart && patch({ autostart: v })).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // пути, которые зависят от сохранённых настроек, обновляем после небольшой паузы
  useEffect(() => {
    const h = window.setTimeout(refreshPaths, 700);
    return () => window.clearTimeout(h);
  }, [s.cacheDir, s.downloadsDir]);

  const addFolders = async () => {
    const r = await open({ directory: true, multiple: true });
    if (!r) return;
    const list = Array.isArray(r) ? r : [r];
    patch({ musicFolders: [...new Set([...s.musicFolders, ...list])] });
  };

  const setAutostart = async (v: boolean) => {
    try {
      if (v) await enable();
      else await disable();
      patch({ autostart: v });
    } catch (e) {
      showToast(String(e));
    }
  };

  const PathRow = ({ label, value, onPick, onReset }: { label: string; value: string; onPick: () => void; onReset?: () => void }) => (
    <Row label={label}>
      <div className="path-ctl">
        <button className="path" title={value} onClick={() => value && openPath(value).catch(() => {})}>
          {value}
        </button>
        <button className="btn ghost small" onClick={onPick}>
          {t('s_change')}
        </button>
        {onReset && (
          <button className="btn ghost small" onClick={onReset}>
            {t('s_default')}
          </button>
        )}
      </div>
    </Row>
  );

  return (
    <div className="page scroll settings">
      <h1 className="page-title">{t('nav_settings')}</h1>

      <Section title={t('s_library')}>
        <Row label={t('s_folders')} hint={t('s_folders_hint')}>
          <div className="btn-group">
            <button className="btn small" onClick={addFolders}>
              <Folder /> {t('add_folder')}
            </button>
            <button className="btn ghost small" onClick={() => api.scanLibrary()} disabled={scanning}>
              {scanning ? t('s_scanning', { done: scan.done, total: scan.total }) : t('s_rescan')}
            </button>
          </div>
        </Row>
        {s.musicFolders.map((f) => (
          <div className="folder-row" key={f}>
            <Folder />
            <span className="path-text" title={f}>
              {f}
            </span>
            <button className="icon-btn" title={t('s_remove')} onClick={() => patch({ musicFolders: s.musicFolders.filter((x) => x !== f) })}>
              <Trash />
            </button>
          </div>
        ))}
      </Section>

      <Section title={t('s_appearance')}>
        <Row label={t('s_theme')}>
          <Segmented value={s.theme} options={[['dark', t('theme_dark')], ['light', t('theme_light')]]} onChange={(v) => patch({ theme: v })} />
        </Row>
        <Row label={t('s_language')}>
          <Segmented value={s.language} options={[['ru', 'Русский'], ['en', 'English']]} onChange={(v) => patch({ language: v })} />
        </Row>
        <Row label={t('s_reduce_motion')}>
          <Toggle on={s.reduceMotion} onChange={(v) => patch({ reduceMotion: v })} />
        </Row>
      </Section>

      <Section title={t('s_system')}>
        <Row label={t('s_autostart')}>
          <Toggle on={s.autostart} onChange={setAutostart} />
        </Row>
        <Row label={t('s_close_to_tray')}>
          <Toggle on={s.closeToTray} onChange={(v) => patch({ closeToTray: v })} />
        </Row>
        <Row label={t('s_notifications')}>
          <Toggle on={s.notifications} onChange={(v) => patch({ notifications: v })} />
        </Row>
      </Section>

      <Section title={t('s_storage')}>
        {paths?.portable ? (
          <Row label={t('s_data_dir')} hint={t('s_portable_note')}>
            <span className="path-text">{paths.dataDir}</span>
          </Row>
        ) : (
          <>
            <PathRow
              label={t('s_data_dir')}
              value={paths?.dataDir ?? ''}
              onPick={async () => {
                const d = await pickDir();
                if (d) {
                  try {
                    await api.setDataDir(d);
                    setRestartNeeded(true);
                  } catch (e) {
                    showToast(String(e));
                  }
                }
              }}
            />
            {restartNeeded && (
              <div className="banner inline">
                {t('s_restart_needed')}{' '}
                <button className="btn small" onClick={() => api.restartApp()}>
                  {t('s_restart')}
                </button>
              </div>
            )}
          </>
        )}
        <PathRow
          label={t('s_cache_dir')}
          value={paths?.cacheDir ?? ''}
          onPick={async () => {
            const d = await pickDir();
            if (d) patch({ cacheDir: d });
          }}
          onReset={() => patch({ cacheDir: '' })}
        />
        <PathRow
          label={t('s_downloads_dir')}
          value={paths?.downloadsDir ?? ''}
          onPick={async () => {
            const d = await pickDir();
            if (d) patch({ downloadsDir: d });
          }}
          onReset={() => patch({ downloadsDir: '' })}
        />
        <Row label={`${t('s_cache_size')}: ${fmtBytes(cacheBytes)}`}>
          <div className="btn-group">
            <input
              type="number"
              className="input narrow"
              min={50}
              step={50}
              value={s.cacheLimitMb}
              title={t('s_cache_limit')}
              onChange={(e) => {
                const v = Math.max(50, parseInt(e.target.value) || 500);
                patch({ cacheLimitMb: v });
                api.pruneCache(v).then(refreshCache);
              }}
            />
            <span className="muted small">{t('s_cache_limit')}</span>
            <button
              className="btn ghost small"
              onClick={async () => {
                await api.clearCache();
                resetCoverCache();
                refreshCache();
                showToast(t('s_cleared'));
              }}
            >
              {t('s_clear_cache')}
            </button>
          </div>
        </Row>
      </Section>

      <Section title={t('s_providers')}>
        <div className="muted small pad">{t('s_providers_hint')}</div>
        {PROVIDERS.map((p) => (
          <div key={p.id} className="provider-block">
            <Row label={p.name}>
              <Toggle on={!!s.providers[p.id]} onChange={(v) => patch({ providers: { ...s.providers, [p.id]: v } })} />
            </Row>
            {p.keys.map((k) => (
              <div key={k.field} className="key-row">
                <input
                  type="password"
                  className="input"
                  placeholder={`${p.name} — ${k.label}`}
                  value={s.keys[k.field] ?? ''}
                  onChange={(e) => patch({ keys: { ...s.keys, [k.field]: e.target.value } })}
                />
              </div>
            ))}
          </div>
        ))}
      </Section>

      <Section title={t('s_hotkeys')}>
        <ul className="hotkeys">
          <li><kbd>Space</kbd> {t('hk_play')}</li>
          <li><kbd>←</kbd> <kbd>→</kbd> {t('hk_seek')}</li>
          <li><kbd>Ctrl</kbd>+<kbd>←</kbd> <kbd>→</kbd> {t('hk_track')}</li>
          <li><kbd>Ctrl</kbd>+<kbd>↑</kbd> <kbd>↓</kbd> {t('hk_volume')}</li>
          <li><kbd>M</kbd> {t('hk_mute')}</li>
          <li><kbd>S</kbd> {t('hk_shuffle')}</li>
          <li><kbd>R</kbd> {t('hk_repeat')}</li>
          <li><kbd>L</kbd> {t('hk_fav')}</li>
          <li><kbd>Ctrl</kbd>+<kbd>F</kbd> {t('hk_search')}</li>
        </ul>
        <div className="muted small pad">{t('hk_media')}</div>
      </Section>
    </div>
  );
}
