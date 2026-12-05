import { useEffect, useState } from 'react';
import {
  ACTIONS,
  comboFromEvent,
  findConflict,
  formatCombo,
  getBinds,
  type HotkeyAction,
  setCapturing,
  useHotkeyState,
} from '../lib/hotkeys';
import { useT } from '../lib/i18n';
import { useApp } from '../lib/store';
import type { HotkeyBind } from '../lib/types';
import { Close } from './icons';
import { Toggle } from './Toggle';

interface Pending {
  id: string;
  combo: string;
  other: HotkeyAction;
}

export function HotkeysSettings() {
  const t = useT();
  const s = useApp((x) => x.settings);
  const patch = useApp((x) => x.patchSettings);
  const errors = useHotkeyState((x) => x.errors);
  const binds = getBinds(s);
  const [capId, setCapId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const setBind = (id: string, p: Partial<HotkeyBind>) =>
    patch({ hotkeys: { ...s.hotkeys, [id]: { ...s.hotkeys[id], ...p } } });

  // Режим записи: принимается любая комбинация Ctrl/Alt/Shift/Win + клавиша (в т.ч. Alt+CapsLock). Esc — отмена.
  useEffect(() => {
    if (!capId) return;
    setCapturing(true);
    (document.activeElement as HTMLElement | null)?.blur();
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setCapId(null);
        return;
      }
      const combo = comboFromEvent(e);
      if (!combo) return; // нажат только модификатор — ждём основную клавишу
      const other = findConflict(combo, capId, binds);
      if (other) setPending({ id: capId, combo, other });
      else setBind(capId, { combo });
      setCapId(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      setCapturing(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capId]);

  const resolveConflict = () => {
    if (!pending) return;
    patch({
      hotkeys: {
        ...s.hotkeys,
        [pending.other.id]: { ...s.hotkeys[pending.other.id], combo: '' },
        [pending.id]: { ...s.hotkeys[pending.id], combo: pending.combo },
      },
    });
    setPending(null);
  };

  const resetOne = (id: string) => {
    const { [id]: _removed, ...rest } = s.hotkeys;
    patch({ hotkeys: rest });
  };

  return (
    <div className="hk">
      <div className="hk-head muted small">
        <span className="hk-c1" />
        <span className="hk-c2" />
        <span className="hk-c3">{t('hk_global')}</span>
        <span className="hk-c4">{t('hk_on')}</span>
        <span className="hk-c5" />
      </div>
      {ACTIONS.map((a) => {
        const b = binds[a.id];
        const changed = !!s.hotkeys[a.id] && Object.keys(s.hotkeys[a.id]).length > 0;
        const rec = capId === a.id;
        return (
          <div key={a.id}>
            <div className={`hk-row ${b.enabled ? '' : 'off'}`}>
              <span className="hk-c1">{t(a.label)}</span>
              <span className="hk-c2">
                <button className={`kbd-btn ${rec ? 'rec' : ''}`} onClick={() => setCapId(rec ? null : a.id)}>
                  {rec ? t('hk_press') : formatCombo(b.combo)}
                </button>
                <button className="btn ghost small" onClick={() => setCapId(rec ? null : a.id)}>
                  {rec ? t('cancel') : t('hk_assign')}
                </button>
              </span>
              <span className="hk-c3">
                <Toggle on={b.global} onChange={(v) => setBind(a.id, { global: v })} label={t('hk_global')} />
              </span>
              <span className="hk-c4">
                <Toggle on={b.enabled} onChange={(v) => setBind(a.id, { enabled: v })} label={t('hk_on')} />
              </span>
              <span className="hk-c5">
                {b.combo && (
                  <button className="icon-btn" title={t('hk_clear')} onClick={() => setBind(a.id, { combo: '' })}>
                    <Close />
                  </button>
                )}
                {changed && (
                  <button className="btn ghost small" onClick={() => resetOne(a.id)}>
                    {t('hk_reset')}
                  </button>
                )}
              </span>
            </div>
            {errors[a.id] && <div className="hk-note err">{t('hk_error')}</div>}
            {pending && pending.id === a.id && (
              <div className="hk-note">
                {t('hk_conflict', { combo: formatCombo(pending.combo), action: t(pending.other.label) })}{' '}
                <button className="btn small" onClick={resolveConflict}>
                  {t('hk_replace')}
                </button>{' '}
                <button className="btn ghost small" onClick={() => setPending(null)}>
                  {t('cancel')}
                </button>
              </div>
            )}
          </div>
        );
      })}
      <div className="hk-foot">
        <span className="muted small">{t('hk_hint')}</span>
        <button className="btn ghost small" onClick={() => patch({ hotkeys: {} })}>
          {t('hk_reset_all')}
        </button>
      </div>
    </div>
  );
}
