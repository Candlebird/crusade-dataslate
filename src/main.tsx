import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider } from './model/store';
import { hasBuiltins, loadStarter } from './model/seed';
import { STORAGE_KEY } from './model/storageKey';
import { CloudProvider } from './cloud/CloudSync';
import App from './App';
import { TooltipProvider } from './components/Tooltip';
import { CrashScreen, RootBoundary } from './components/CrashScreen';
import { Loading } from './components/ui';
import { NoConnection, loadPiece } from './components/lazyPage';
import './styles.css';
import './styles-saves.css';
import './styles-everyday.css';
import './styles-training.css';
import './styles-campaign.css';

const root = createRoot(document.getElementById('root')!);
const show = (what: ReactNode) => root.render(<StrictMode><RootBoundary>{what}</RootBoundary></StrictMode>);
const showApp = () =>
  show(
    <StoreProvider>
      <CloudProvider>
        <TooltipProvider>
          <App />
        </TooltipProvider>
      </CloudProvider>
    </StoreProvider>,
  );

let saved: string | null = null;
try {
  saved = localStorage.getItem(STORAGE_KEY);
} catch {
  // storage blocked: the app says so itself (SaveBanner)
}
// A new player's first screen waits for the books everyone starts with; after that they are in the save.
if (hasBuiltins(saved)) showApp();
else {
  show(<Loading />);
  loadPiece(loadStarter).then(showApp, (err: Error) => {
    // An older save still opens without them; they follow once there is a connection.
    if (saved) showApp();
    else show(<CrashScreen error={err} offline={err instanceof NoConnection} />);
  });
}
