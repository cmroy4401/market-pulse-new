const SP_BUILD_ID = "sp-20261009-orderflow-v2";
try {
  const prev = localStorage.getItem("sp_build_id");
  if (prev && prev !== SP_BUILD_ID) {
    localStorage.setItem("sp_build_id", SP_BUILD_ID);
    if (!sessionStorage.getItem("sp_reloaded_" + SP_BUILD_ID)) {
      sessionStorage.setItem("sp_reloaded_" + SP_BUILD_ID, "1");
      location.reload();
    }
  } else {
    localStorage.setItem("sp_build_id", SP_BUILD_ID);
  }
} catch (_) {}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// Soft ambient glow follows pointer (UI only — no feature change)
if (typeof window !== 'undefined') {
  let raf = 0;
  window.addEventListener(
    'pointermove',
    (e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const x = (e.clientX / window.innerWidth) * 100;
        const y = (e.clientY / window.innerHeight) * 100;
        document.documentElement.style.setProperty('--cursor-x', `${x}%`);
        document.documentElement.style.setProperty('--cursor-y', `${y}%`);
      });
    },
    { passive: true }
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
