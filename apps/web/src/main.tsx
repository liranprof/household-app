import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@/core/auth/AuthProvider';
import { ToastProvider } from '@/core/ui/Toast';
import { registerServiceWorker } from '@/core/pwa/pwa';
import { startQueueAutoFlush } from '@/core/offline/queue';
// registers the offline op handlers before the queue starts flushing
import '@/modules/items/api';
import '@/modules/shopping/api';
import '@/core/ui/styles.css';
import { App } from './App';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, retry: (n) => navigator.onLine && n < 2, refetchOnWindowFocus: true, networkMode: 'always' },
  },
});

registerServiceWorker();
startQueueAutoFlush();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
