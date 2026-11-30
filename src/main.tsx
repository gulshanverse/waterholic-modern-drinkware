import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/main.css';
import App from './App';
import { AuthProvider } from './contexts/AuthContext';

// Tier 1 Google Maps Demo Key quota detection (handles authFailure and JS SDK OverQuotaMapError)
if (typeof window !== 'undefined') {
  const notifyMapsQuotaExceeded = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };

  (window as Window & { gm_authFailure?: () => void }).gm_authFailure =
    notifyMapsQuotaExceeded;

  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    originalConsoleError(...args);
    const hasQuotaSignal = args.some((arg) => {
      const text =
        typeof arg === 'string'
          ? arg
          : arg instanceof Error
            ? arg.message
            : '';
      return /OverQuotaMapError|QuotaExceededError|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED/i.test(
        text
      );
    });
    if (hasQuotaSignal) {
      notifyMapsQuotaExceeded();
    }
  };
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>
);

