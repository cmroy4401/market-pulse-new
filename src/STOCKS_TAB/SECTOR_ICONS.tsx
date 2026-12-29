// src/STOCKS_TAB/SECTOR_ICONS.tsx
/**
 * ============================================================================
 * FILE: src/STOCKS_TAB/SECTOR_ICONS.tsx — STEP 08 (FILE 03/10)
 * CANONICAL SECTOR ICON & BADGE TONE MAPPER
 * ============================================================================
 *
 * Single Responsibility:
 *   Map canonical `MASTER_SECTOR_BOARD` slugs (e.g. `'it'`, `'auto'`,
 *   `'energy-and-power'`, `'private-bank'`, `'infra-and-capital-goods'`) to
 *   clean `lucide-react` icons and token-based CSS tone classes (zero
 *   hardcoded hex colors).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `lucide-react` icon components.
 *   - Exports: `SECTOR_ICON`, `getSectorToneClass`.
 *   - State:   Stateless pure components/helpers.
 *
 * Connected Modules:
 *   - Downstream: `SECTOR_ACCORDION.tsx`.
 * ============================================================================
 */

import React from "react";
import {
  Building,
  Building2,
  Car,
  Cpu,
  Factory,
  Film,
  Flame,
  Fuel,
  HeartPulse,
  Home,
  Landmark,
  Layers,
  Package,
  PieChart,
  Pill,
  Shield,
  ShoppingBag,
  TrendingUp,
  Truck,
  Tv,
  Zap,
} from "lucide-react";

export interface SectorIconProps {
  readonly slug: string;
  readonly size?: number;
}

export const SECTOR_ICON: React.FC<SectorIconProps> = React.memo(
  ({ slug, size = 14 }) => {
    const key = slug.toLowerCase();
    switch (key) {
      case "auto":
        return <Car size={size} aria-hidden="true" />;
      case "commodities":
        return <Layers size={size} aria-hidden="true" />;
      case "consumer-durables":
        return <Tv size={size} aria-hidden="true" />;
      case "consumer-tech-and-retail":
        return <ShoppingBag size={size} aria-hidden="true" />;
      case "defence":
        return <Shield size={size} aria-hidden="true" />;
      case "energy-and-power":
        return <Zap size={size} aria-hidden="true" />;
      case "finsrv-25-50":
        return <PieChart size={size} aria-hidden="true" />;
      case "financial-services":
        return <Landmark size={size} aria-hidden="true" />;
      case "fmcg":
        return <Package size={size} aria-hidden="true" />;
      case "healthcare":
        return <HeartPulse size={size} aria-hidden="true" />;
      case "infra-and-capital-goods":
        return <Building2 size={size} aria-hidden="true" />;
      case "it":
        return <Cpu size={size} aria-hidden="true" />;
      case "manufacturing":
        return <Factory size={size} aria-hidden="true" />;
      case "media":
        return <Film size={size} aria-hidden="true" />;
      case "metals-and-mining":
        return <Flame size={size} aria-hidden="true" />;
      case "oil-and-gas":
        return <Fuel size={size} aria-hidden="true" />;
      case "pharma":
        return <Pill size={size} aria-hidden="true" />;
      case "private-bank":
      case "psu-bank":
      case "pse":
        return <Building size={size} aria-hidden="true" />;
      case "realty":
        return <Home size={size} aria-hidden="true" />;
      case "services-and-logistics":
        return <Truck size={size} aria-hidden="true" />;
      default:
        return <TrendingUp size={size} aria-hidden="true" />;
    }
  },
);

SECTOR_ICON.displayName = "SECTOR_ICON";

export function getSectorToneClass(changePct: number | null): string {
  if (changePct === null || !Number.isFinite(changePct) || changePct === 0) {
    return "is-flat";
  }
  return changePct > 0 ? "is-up" : "is-down";
}
