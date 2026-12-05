// src/pages/stocks/StocksTab.tsx
import React, { useState, useMemo } from 'react';
import { useMarketStore } from '../../store/useMarketStore';
import type { Quote } from '../../types/market.types';
import { INITIAL_SECTORS_DATA, SectorItem } from '../../data/sectorsData';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { StocksDesktop } from './StocksDesktop';
import { StocksMobile } from './StocksMobile';

export type StockSubTab = 'SECTOR' | 'INDICES';

export interface StocksViewProps {
  activeSubTab: StockSubTab;
  onSubTabChange: (tab: StockSubTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  isSearching: boolean;
  filteredSectors: SectorItem[];
  expandedSectors: Record<string, boolean>;
  onToggleSector: (id: string) => void;
  quotes: Record<string, Quote>;
  focus: string;
  onSelectFocus: (sym: string) => void;
}

export const StocksTab: React.FC = () => {
  const isMobile = useMediaQuery('(max-width: 768px)');
  const [activeSubTab, setActiveSubTab] = useState<StockSubTab>('SECTOR');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSectors, setExpandedSectors] = useState<Record<string, boolean>>({});

  const quotes = useMarketStore((state) => state.quotes);
  const focus = useMarketStore((state) => state.focus);
  const setFocus = useMarketStore((state) => state.setFocus);

  const isSearching = searchQuery.trim().length > 0;

  const sortedSectors = useMemo(
    () => [...INITIAL_SECTORS_DATA].sort((a, b) => a.name.localeCompare(b.name)),
    []
  );

  const filteredSectors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedSectors;

    return sortedSectors
      .map((sector) => {
        const matchesSector =
          (sector.name || '').toLowerCase().includes(q) ||
          (sector.fullName || '').toLowerCase().includes(q);
        const matchingStocks = sector.stocks.filter(
          (stock) =>
            (stock.symbol || '').toLowerCase().includes(q) ||
            (stock.name || '').toLowerCase().includes(q)
        );
        if (matchesSector || matchingStocks.length > 0) {
          return { ...sector, stocks: matchingStocks.length > 0 ? matchingStocks : sector.stocks };
        }
        return null;
      })
      .filter(Boolean) as SectorItem[];
  }, [sortedSectors, searchQuery]);

  const toggleSector = (sectorId: string) => {
    setExpandedSectors((prev) => ({ ...prev, [sectorId]: !prev[sectorId] }));
  };

  const viewProps: StocksViewProps = {
    activeSubTab,
    onSubTabChange: setActiveSubTab,
    searchQuery,
    onSearchChange: setSearchQuery,
    isSearching,
    filteredSectors,
    expandedSectors,
    onToggleSector: toggleSector,
    quotes,
    focus,
    onSelectFocus: setFocus,
  };

  return isMobile ? <StocksMobile {...viewProps} /> : <StocksDesktop {...viewProps} />;
};

export default StocksTab;