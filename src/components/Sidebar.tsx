import { useT } from '../lib/i18n';
import type { Key } from '../lib/i18n';
import { useApp } from '../lib/store';
import type { Page } from '../lib/types';
import { Home, Library, List, Music, Search, Settings } from './icons';

const ITEMS: { page: Page; key: Key; Icon: typeof Home }[] = [
  { page: 'home', key: 'nav_home', Icon: Home },
  { page: 'search', key: 'nav_search', Icon: Search },
  { page: 'library', key: 'nav_library', Icon: Library },
  { page: 'playlists', key: 'nav_playlists', Icon: List },
  { page: 'settings', key: 'nav_settings', Icon: Settings },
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
      <ul>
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
