// src/vite-env.d.ts
/**
 * ============================================================================
 * FILE: src/vite-env.d.ts — VITE CLIENT ENVIRONMENT TYPE DECLARATIONS
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide strict TypeScript declarations for Vite client asset imports and
 *   public `VITE_*` environment variables consumed by `src/DATA_HUB/API_CONFIG.ts`
 *   and downstream frontend modules. Never declares server-only secrets.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  vite/client ambient types
 *   - Exports: Global ambient augmentation of ImportMetaEnv & ImportMeta
 *   - State:   Compile-time type definitions only (zero runtime footprint)
 *
 * Connected Modules:
 *   - Imports: vite/client (triple-slash reference)
 *   - Used by: src/DATA_HUB/API_CONFIG.ts and all src/** TypeScript files
 * ============================================================================
 */

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_BACKEND_URL?: string;
  readonly VITE_APP_ENV?: 'development' | 'preview' | 'production';
  readonly VITE_DEBUG_DATA_HUB?: '0' | '1' | 'true' | 'false';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
