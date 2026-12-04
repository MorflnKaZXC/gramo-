import { useEffect } from 'react';
import { NowPlaying } from './components/NowPlaying';
import { ContextMenu, PromptModal, Toast } from './components/overlays';
import { PlayerBar } from './components/PlayerBar';
import { Sidebar } from './components/Sidebar';
import { initPlayer } from './lib/player';
import { useApp } from './lib/store';
import { HomePage } from './pages/Home';
import { LibraryPage } from './pages/Library';
import { PlaylistsPage } from './pages/Playlists';
import { SearchPage } from './pages/Search';
import { SettingsPage } from './pages/Settings';

export default function App() {
  const ready = useApp((s) => s.ready);
  const page = useApp((s) => s.page);

  useEffect(() => {
    (async () => {
      await useApp.getState().init();
      await initPlayer();
    })();
    // отключаем стандартное контекстное меню браузера
    const block = (e: MouseEvent) => e.preventDefault();
    window.addEventListener('contextmenu', block);
    return () => window.removeEventListener('contextmenu', block);
  }, []);

  if (!ready) return <div className="boot" />;

  return (
    <div className="app">
      <Sidebar />
      <main className="main card">
        <div className="page-wrap" key={page}>
          {page === 'home' && <HomePage />}
          {page === 'search' && <SearchPage />}
          {page === 'library' && <LibraryPage />}
          {page === 'playlists' && <PlaylistsPage />}
          {page === 'settings' && <SettingsPage />}
        </div>
        <NowPlaying />
      </main>
      <PlayerBar />
      <ContextMenu />
      <PromptModal />
      <Toast />
    </div>
  );
}
