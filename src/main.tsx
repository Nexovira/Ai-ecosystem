import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { startNexoviraMotion } from './lib/motion';
import { installSupabaseApiAuth } from './lib/supabaseApiAuth';
import './index.css';

function MotionBootstrap() {
  useEffect(() => { installSupabaseApiAuth(); }, []);
  useEffect(() => startNexoviraMotion(), []);
  return <App />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionBootstrap />
  </StrictMode>,
);
