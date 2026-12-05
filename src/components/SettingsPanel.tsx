import { useT } from '../lib/i18n';
import { useApp } from '../lib/store';
import { SettingsContent } from '../pages/Settings';
import { Close, Settings } from './icons';

/** Небольшая круглая кнопка-шестерёнка в правом верхнем углу окна. */
export function SettingsButton() {
  const t = useT();
  const open = useApp((s) => s.settingsOpen);
  const set = useApp((s) => s.setSettingsOpen);
  return (
    <button className={`gear ${open ? 'on' : ''}`} onClick={() => set(!open)} title={t('nav_settings')} aria-label={t('nav_settings')}>
      <Settings />
    </button>
  );
}

/** Панель настроек: открывается по клику на шестерёнку, закрывается по Esc, клику вне панели или крестику. */
export function SettingsPanel() {
  const t = useT();
  const open = useApp((s) => s.settingsOpen);
  const set = useApp((s) => s.setSettingsOpen);
  if (!open) return null;
  return (
    <div className="sp-back" onMouseDown={() => set(false)}>
      <aside className="sp" role="dialog" aria-label={t('nav_settings')} onMouseDown={(e) => e.stopPropagation()}>
        <header className="sp-head">
          <h2>{t('nav_settings')}</h2>
          <button className="icon-btn" onClick={() => set(false)} title="Esc" aria-label="Close">
            <Close />
          </button>
        </header>
        <div className="sp-body">
          <SettingsContent />
        </div>
      </aside>
    </div>
  );
}
