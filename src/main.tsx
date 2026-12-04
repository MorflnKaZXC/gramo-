import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

// StrictMode не используется намеренно: init() регистрирует глобальные слушатели событий ровно один раз.
ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
