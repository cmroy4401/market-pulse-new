// src/HEADER_SHELL/ACCENT_SWITCHER.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/ACCENT_SWITCHER.tsx
 * COMPACT LIVE ACCENT COLOUR SWITCHER (GREEN / BLUE / GOLD / ROSE)
 * ============================================================================
 */

import { memo, useEffect, useState } from "react";

export type AccentColorId = "green" | "blue" | "gold" | "rose";

const STORAGE_KEY = "sp_accent_color";

const ACCENTS: readonly {
  readonly id: AccentColorId;
  readonly label: string;
  readonly swatch: string;
}[] = Object.freeze([
  { id: "green", label: "Green", swatch: "#10b981" },
  { id: "blue", label: "Blue", swatch: "#0ea5e9" },
  { id: "gold", label: "Gold", swatch: "#f59e0b" },
  { id: "rose", label: "Rose", swatch: "#e11d48" },
]);

function readSavedAccent(): AccentColorId {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "green" || raw === "blue" || raw === "gold" || raw === "rose") {
      return raw;
    }
  } catch {
    // Ignore storage access errors.
  }
  return "green";
}

function applyAccent(id: AccentColorId): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-accent", id);
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Ignore storage access errors.
  }
}

export const ACCENT_SWITCHER = memo(function ACCENT_SWITCHER() {
  const [accent, setAccent] = useState<AccentColorId>(() =>
    typeof window !== "undefined" ? readSavedAccent() : "green",
  );

  useEffect(() => {
    applyAccent(accent);
  }, [accent]);

  const currentIdx = ACCENTS.findIndex((item) => item.id === accent);
  const current = ACCENTS[currentIdx >= 0 ? currentIdx : 0];
  const next = ACCENTS[((currentIdx >= 0 ? currentIdx : 0) + 1) % ACCENTS.length];

  return (
    <button
      type="button"
      onClick={() => setAccent(next.id)}
      title={`Theme color: ${current.label} (tap for ${next.label})`}
      aria-label={`Change theme color, current ${current.label}, next ${next.label}`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 28,
        height: 28,
        borderRadius: 999,
        border: "1px solid var(--line-strong)",
        background: "var(--surface-raised)",
        cursor: "pointer",
        flexShrink: 0,
        padding: 0,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 14,
          height: 14,
          borderRadius: 999,
          background: current.swatch,
          boxShadow: `0 0 0 2px rgba(255,255,255,0.22)`,
        }}
      />
    </button>
  );
});
