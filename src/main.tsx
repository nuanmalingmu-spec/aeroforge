import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// StrictMode double-invokes effects in dev only; the WebGL viewport cleans up
// properly on unmount, but we avoid StrictMode to keep GPU contexts stable.
createRoot(document.getElementById('root')!).render(<App />);
void StrictMode;
