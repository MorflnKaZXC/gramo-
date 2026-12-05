import { useT } from '../lib/i18n';
import type { Key } from '../lib/i18n';
import { useApp } from '../lib/store';
import type { Page } from '../lib/types';
import { Clock, Home, Library, List, Music, Search } from './icons';

// Настройки перенесены в круглую кнопку-шестерёнку в правом верхнем углу окна (см. SettingsPanel)
const ITEMS: { page: Page; key: Key; Icon: typeof Home }[] = [
  { page: 'home', key: 'nav_home', Icon: Home },
  { page: 'search', key: 'nav_search', Icon: Search },
  { page: 'library', key: 'nav_library', Icon: Library },
  { page: 'playlists', key: 'nav_playlists', Icon: List },
  { page: 'history', key: 'nav_history', Icon: Clock },
];

export function Sidebar() {
  const t = useT();
  const page = useApp((s) => s.page);
  const setPage = useApp((s) => s.setPage);
  const nowOpen = useApp((s) => s.nowOpen);
  return (
    <nav className="sidebar card" aria-label="Navigation">
      <div className="brand">
        <span className="brand-mark">
          <Music />
        </span>
        <span className="brand-name">Gramo</span>
      </div>
      <ul className="sidebar-scroll">
        {ITEMS.map(({ page: p, key, Icon }) => (
          <li key={p}>
            <button className={`nav-item ${page === p && !nowOpen ? 'active' : ''}`} onClick={() => setPage(p)} title={t(key)}>
              <Icon />
              <span className="nav-label">{t(key)}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
