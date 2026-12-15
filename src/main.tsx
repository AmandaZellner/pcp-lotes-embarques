import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { firebaseInitError } from './firebase';
import './index.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Elemento #root não encontrado no index.html.');
}

createRoot(rootEl).render(
  <ErrorBoundary captureGlobalErrors startupError={firebaseInitError}>
    <App />
  </ErrorBoundary>,
);
