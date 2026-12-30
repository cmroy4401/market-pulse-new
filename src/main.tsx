const SP_BUILD_ID = "sp-20261230-modular-v17";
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
  const savedAccent = localStorage.getItem("sp_accent_color");
  if (
    savedAccent === "green" ||
    savedAccent === "blue" ||
    savedAccent === "gold" ||
    savedAccent === "rose"
  ) {
    document.documentElement.setAttribute("data-accent", savedAccent);
  } else {
    document.documentElement.setAttribute("data-accent", "green");
  }
} catch (_) {}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initTheme } from './SHARED_LIB';
import App from './App';
import './index.css';

initTheme();

if (typeof window !== 'undefined') {
  let raf = 0;
  let lastRun = 0;
  window.addEventListener(
    'pointermove',
    (e) => {
      if (
        window.location.pathname.startsWith('/market') ||
        window.location.pathname.startsWith('/chart') ||
        window.location.search.includes('chart=')
      ) {
        return;
      }
      const now = performance.now();
      if (now - lastRun < 48) return;
      lastRun = now;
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