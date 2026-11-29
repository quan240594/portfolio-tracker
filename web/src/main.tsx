import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LOCAL_DATA, USE_MOCKS } from './config';
import { AUTH_CONFIG } from './features/auth/config';
import { writeLocalFlag } from './local/mode';
import { registerPushWorker, shouldRegisterPushWorker } from './features/notifications/push';
import './index.css';

async function enableMocking() {
  if (!USE_MOCKS) return;
  if (LOCAL_DATA) {
    try {
      const { startLocalRuntime } = await import('./local/runtime');
      await startLocalRuntime();
    } catch (error) {
      // A page that cannot start its own backend would stay blank for good: go back to the demo.
      console.error('The local data mode could not start; returning to the demo.', error);
      writeLocalFlag(false);
      globalThis.location.reload();
      await new Promise(() => undefined);
    }
    return;
  }
  const { worker } = await import('./mocks/browser');
  await worker.start({
    onUnhandledRequest: 'bypass',
    serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` },
    quiet: true,
  });
}

await enableMocking();

if (shouldRegisterPushWorker(AUTH_CONFIG.mode, USE_MOCKS)) void registerPushWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
