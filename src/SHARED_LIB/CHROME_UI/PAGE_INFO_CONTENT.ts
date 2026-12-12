// src/SHARED_LIB/CHROME_UI/PAGE_INFO_CONTENT.ts

/**
 * ============================================================================
 * WORKSPACE HELP GLOSSARY & EXPLANATION REGISTRY
 * Single Responsibility: Immutable, self-contained glossary definitions,
 * workspace help entries, and relative guide link builders.
 * Zero UI, Zero Circular Imports, Zero External URLs, 100% Spot + Option Chain.
 * ============================================================================
 */

export type PageTone = 'call' | 'put' | 'up' | 'down' | 'warn' | 'accent';

export type GuideAnchorPart =
  | 'measures'
  | 'steps'
  | 'caution'
  | 'actions'
  | 'terms';

export type GuideAnchors = Partial<Record<GuideAnchorPart, string>>;

export interface PageTerm {
  readonly id?: string;
  readonly term: string;
  readonly meaning: string;
  readonly tone?: PageTone;
}

export interface PageLegendChip {
  readonly label: string;
  readonly tone: PageTone;
  readonly hint?: string;
}

export interface PageAction {
  readonly label: string;
  readonly text: string;
}

export interface GuideImage {
  readonly src: string;
  readonly srcLight: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
}

export interface GuideGlimpse {
  readonly title: string;
  readonly image?: GuideImage;
  readonly lead: string;
  readonly example?: string;
  readonly doors: readonly { readonly label: string; readonly anchor: string }[];
}

export interface PageExplanation {
  readonly title: string;
  readonly summary: string;
  readonly legend?: readonly PageLegendChip[];
  readonly measures: string;
  readonly steps: readonly string[];
  readonly caution: string;
  readonly actions?: readonly PageAction[];
  readonly terms?: readonly PageTerm[];
  readonly tips?: readonly string[];
  readonly guide?: string;
  readonly guideAnchors?: GuideAnchors;
  readonly glimpse?: GuideGlimpse;
}

interface GlossaryRecord {
  readonly term: string;
  readonly meaning: string;
}

/* ── Canonical Glossary Dictionary ────────────────────────────────────────── */

export const GLOSSARY_TERMS: Readonly<Record<string, GlossaryRecord>> =
  Object.freeze({
    'open-interest': {
      term: 'Open Interest',
      meaning:
        'Total outstanding derivative contracts that have not been closed or settled.',
    },
    'oi-change': {
      term: 'Open Interest change',
      meaning: 'Net contracts added or closed over the selected window.',
    },
    'oi-change-pct': {
      term: 'Open Interest % change',
      meaning:
        'Change in Open Interest expressed as a percentage of the starting Open Interest.',
    },
    volume: {
      term: 'Volume',
      meaning: 'Total number of contracts traded during the session.',
    },
    'long-buildup': {
      term: 'Long build-up',
      meaning:
        'Price rose and Open Interest rose — fresh long positions opened.',
    },
    'short-buildup': {
      term: 'Short build-up',
      meaning:
        'Price fell and Open Interest rose — fresh short positions opened.',
    },
    'short-covering': {
      term: 'Short covering',
      meaning:
        'Price rose and Open Interest fell — existing short positions closed.',
    },
    'long-unwinding': {
      term: 'Long unwinding',
      meaning:
        'Price fell and Open Interest fell — existing long positions closed.',
    },
    'build-up': {
      term: 'Build-up',
      meaning: 'Combined reading of price direction and Open Interest change.',
    },
    'call-wall': {
      term: 'Call wall',
      meaning: 'Strike holding the largest Call Open Interest.',
    },
    'put-wall': {
      term: 'Put wall',
      meaning: 'Strike holding the largest Put Open Interest.',
    },
    'max-pain': {
      term: 'Max pain',
      meaning:
        'Strike where combined option buyers face the largest expiry loss.',
    },
    pcr: {
      term: 'PCR',
      meaning:
        'Put-Call Ratio: total Put Open Interest divided by total Call Open Interest.',
    },
    'pcr-verdict': {
      term: 'PCR reading',
      meaning:
        'Whether Put Open Interest sits above, below, or near Call Open Interest relative to 1.00.',
    },
    'pcr-crossing': {
      term: '1.00 crossing',
      meaning:
        'A point in the session where PCR crossed the 1.00 balance line.',
    },
    greeks: {
      term: 'Greeks',
      meaning:
        'Option price sensitivities to spot, time, volatility, and interest rates.',
    },
    'expected-move': {
      term: 'Expected move',
      meaning: 'Range priced by the at-the-money straddle premium.',
    },
    'oi-support-resistance': {
      term: 'OI Support & Resistance',
      meaning:
        'Heaviest Put Open Interest below spot and heaviest Call Open Interest above spot.',
    },
    'vol-support-resistance': {
      term: 'Volume Support & Resistance',
      meaning:
        'Strikes with the heaviest traded volume on the Put and Call sides.',
    },
    'gamma-flip': {
      term: 'Gamma flip',
      meaning: 'Price level where estimated net dealer gamma crosses zero.',
    },
    'gamma-wall': {
      term: 'Gamma wall',
      meaning:
        'Strike with the largest estimated Call or Put gamma exposure.',
    },
    gex: {
      term: 'Gamma Exposure (GEX)',
      meaning:
        'Estimated dealer hedging sensitivity to spot price movement across strikes.',
    },
    'ladder-cross': {
      term: 'Ladder cross',
      meaning: 'Strike where net strike-by-strike GEX switches sign.',
    },
    'gamma-concentration': {
      term: 'Gamma concentration',
      meaning:
        'Combined Call and Put gamma magnitude at each strike regardless of sign.',
    },
    'gex-heaviest': {
      term: 'Heaviest strike',
      meaning: 'Strike carrying the largest absolute gamma exposure.',
    },
    'gex-both-sides': {
      term: 'Both sides',
      meaning:
        'Call and Put gamma drawn separately above and below the zero line.',
    },
    'gex-dominant': {
      term: 'Dominant regime',
      meaning:
        'Whether net gamma above spot reads positive (dampening) or negative (amplifying).',
    },
    atm: {
      term: 'ATM',
      meaning: 'At-the-money strike nearest to the underlying spot price.',
    },
    'days-to-expiry': {
      term: 'Days to expiry',
      meaning: 'Calendar days remaining until contract expiration.',
    },
    'volume-surge': {
      term: 'Volume surge',
      meaning:
        'Contract trading pace relative to its usual or previous session volume.',
    },
    'volume-above-oi': {
      term: 'Volume above Open Interest',
      meaning:
        'Contracts whose traded volume exceeds their starting Open Interest.',
    },
    'most-active': {
      term: 'Most active',
      meaning: 'Contracts with the largest traded value in rupees.',
    },
    'traded-today-floor': {
      term: 'Traded today floor',
      meaning:
        'Minimum rupee turnover required so illiquid contracts do not top a scan.',
    },
    'starting-size-guards': {
      term: 'Starting size guards',
      meaning:
        'Minimum starting price or Open Interest required before computing percentage moves.',
    },
    'implied-volatility': {
      term: 'Implied Volatility (IV)',
      meaning: 'Annualised volatility implied by current option prices.',
    },
    'atm-iv': {
      term: 'ATM IV',
      meaning: 'Implied volatility of the at-the-money option pair.',
    },
    'priced-move': {
      term: 'Priced move',
      meaning:
        'Move in points implied by ATM IV over the remaining time or one trading day.',
    },
    'actual-days': {
      term: 'Actual days',
      meaning: 'Recent daily moves actually realised by the underlying.',
    },
    'iv-percentile': {
      term: 'IV Percentile',
      meaning:
        "Share of sessions over the past year whose IV closed below today's reading.",
    },
    'iv-rank': {
      term: 'IV Rank',
      meaning:
        'Where current IV sits between its 1-year low (0) and 1-year high (100).',
    },
    smile: {
      term: 'Volatility smile',
      meaning:
        'How implied volatility varies across strikes for the same expiry.',
    },
    forward: {
      term: 'Forward price',
      meaning:
        'Option-implied underlying price used as the centre of the IV curve.',
    },
    'iv-session-range': {
      term: 'Session IV range',
      meaning:
        'High and low of ATM implied volatility during the current session.',
    },
    delta: {
      term: 'Delta',
      meaning:
        'Approximate change in option premium for a 1-point move in the underlying.',
    },
    'delta-range': {
      term: 'Delta range',
      meaning:
        'Minimum and maximum absolute delta filter for contract selection.',
    },
    payoff: {
      term: 'Payoff',
      meaning:
        'Combined profit or loss of all enabled option legs across underlying prices.',
    },
    'target-date-estimate': {
      term: 'Target-date estimate',
      meaning:
        'Modelled profit or loss before expiry for a chosen date and IV shift.',
    },
    breakeven: {
      term: 'Breakeven',
      meaning:
        'Underlying price at expiry where combined profit and loss equals zero.',
    },
    'risk-pill': {
      term: 'Risk profile',
      meaning:
        'Whether maximum loss is capped (defined) or open-ended (undefined).',
    },
    'entry-price': {
      term: 'Entry price',
      meaning: 'Premium per unit used to price a leg.',
    },
    'lots-and-quantity': {
      term: 'Lots & quantity',
      meaning: 'Number of lots multiplied by the contract lot size.',
    },
    'probability-of-profit': {
      term: 'Probability of profit',
      meaning: 'Model estimate of expiring with positive combined payoff.',
    },
    'risk-budget': {
      term: 'Risk budget',
      meaning: 'Maximum rupees of loss permitted for a structure.',
    },
    'maximum-loss': {
      term: 'Maximum loss',
      meaning:
        'Worst-case expiry loss for one lot per leg after entered costs.',
    },
    'reward-risk': {
      term: 'Reward / Risk',
      meaning: 'Ratio of maximum profit to maximum loss.',
    },
    'debit-credit': {
      term: 'Debit / Credit',
      meaning:
        'Whether the structure pays net premium upfront (debit) or receives it (credit).',
    },
    'sold-strikes-from-spot': {
      term: 'Sold strikes from spot',
      meaning: 'Distance between spot and the nearest short strike.',
    },
    'put-skew': {
      term: 'Put skew',
      meaning:
        'Difference in implied volatility between out-of-the-money Puts and Calls.',
    },
    'bid-ask-spread': {
      term: 'Bid-ask spread',
      meaning:
        'Gap between best bid and best ask as a percentage of midpoint.',
    },
    'heatmap-tile': {
      term: 'Heatmap tile',
      meaning:
        'One strike at one timestamp showing Open Interest, change, and build-up.',
    },
    'heatmap-shade': {
      term: 'Tile shading',
      meaning:
        'Colour intensity showing relative Open Interest size or build-up direction.',
    },
    'strike-rail': {
      term: 'Strike rail',
      meaning: 'Centre column of strikes separating Call and Put wings.',
    },
    'straddle-premium': {
      term: 'Straddle premium',
      meaning: 'Combined price of one Call and one Put at the same strike.',
    },
    'straddle-breakevens': {
      term: 'Straddle breakevens',
      meaning: 'Strike plus and minus the combined straddle premium.',
    },
    strangle: {
      term: 'Strangle',
      meaning: 'One Call and one Put held at two different strikes.',
    },
    'time-decay-only': {
      term: 'Time-decay-only',
      meaning: 'Estimated straddle value holding spot and IV constant.',
    },
    'decay-baselines': {
      term: 'Decay baselines',
      meaning:
        'Reference curves comparing current straddle decay against prior sessions.',
    },
    spurt: {
      term: 'OI Spurt',
      meaning:
        "Rapid percentage change in a single contract's Open Interest over the window.",
    },
    'rotation-map': {
      term: 'Rotation map',
      meaning:
        'Two-axis map plotting price change against Open Interest change across four build-up quadrants.',
    },
    'thin-book': {
      term: 'Thin book',
      meaning:
        'A contract with small starting Open Interest where percentage jumps can look oversized.',
    },
    'flow-side': {
      term: 'Side',
      meaning:
        'Bullish or bearish when the spot move clears the window floor; flat inside it.',
    },
    'flow-strength': {
      term: 'Strength',
      meaning:
        'Standing within its side from spot move size, option Open Interest conviction, and checks held.',
    },
    'flow-checks': {
      term: 'Conviction checks',
      meaning:
        'Five checks comparing option positioning, spot agreement, shorter windows, option writers, and sector lean.',
    },
    'flow-zone': {
      term: 'Zone',
      meaning:
        '15-minute stretch that recorded the heaviest spot volume while price moved with the side.',
    },
    'flow-levels': {
      term: 'Levels',
      meaning:
        'Heaviest Put Open Interest below spot (Support) and heaviest Call Open Interest above spot (Resistance).',
    },
    'walk-forward': {
      term: 'Walk-forward check',
      meaning:
        'Splits recent history into sequential windows to verify strategy expectancy after Indian brokerage and taxes.',
    },
    'protected-sl': {
      term: 'Protected Initial SL',
      meaning:
        'Fixed structural stop anchored at the protected swing or order block plus ATR buffer; trailing stop runs separately.',
    },
  });

export function termHref(id: string): string {
  return `/guides/glossary.html#${encodeURIComponent(id)}`;
}

export function pageTerm(
  id: string,
  options?: { readonly tone?: PageTone; readonly context?: string }
): PageTerm {
  const entry = GLOSSARY_TERMS[id] ?? {
    term: id
      .split('-')
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
      .join(' '),
    meaning: 'Market metric shown in this view.',
  };
  const meaning = options?.context
    ? `${entry.meaning} ${options.context}`
    : entry.meaning;

  return Object.freeze({
    id,
    term: entry.term,
    meaning,
    ...(options?.tone ? { tone: options.tone } : {}),
  });
}

export function guideImage(
  dir: string,
  id: string,
  width: number,
  height: number,
  alt: string
): GuideImage {
  return Object.freeze({
    src: `/guides/img/${dir}/${id}.webp`,
    srcLight: `/guides/img/${dir}/${id}-light.webp`,
    alt,
    width,
    height,
  });
}

export function guideHref(slug: string, anchor?: string): string {
  return anchor ? `/guides/${slug}.html#${anchor}` : `/guides/${slug}.html`;
}

/* ── Workspace Explanations Registry ──────────────────────────────────────── */

const SPURTS_BASE: PageExplanation = {
  title: 'Open Interest Spurts',
  summary: "Which contracts' Open Interest moved fastest, opened or closed.",
  legend: [
    { label: 'Long build-up', tone: 'up' },
    { label: 'Short build-up', tone: 'down' },
    { label: 'Short covering', tone: 'up' },
    { label: 'Long unwinding', tone: 'down' },
  ],
  measures:
    'One card per build-up, listing its biggest contracts in the window. The rotation map draws the same window as a picture.',
  steps: [
    'Start on Top moves: one card per build-up, biggest first.',
    'Point at or tap a contract for its Open Interest and premium.',
    'Switch to the rotation map and follow a contract’s path.',
  ],
  caution:
    'A spurt is a recorded change, not who made it or why. Check nearby strikes and a longer window.',
  actions: [
    {
      label: 'Top moves or Rotation map',
      text: 'The switch in the page bar (Customise on a phone). Both read the same window.',
    },
    { label: 'Window', text: '5m, 15m, 30m, 1h or the whole Day.' },
    {
      label: 'Big move',
      text: "How far a contract's Open Interest must move to count: 10%, 20% or 30%. It starts at 20%.",
    },
    {
      label: 'Paths',
      text: 'On the map, a path runs from the centre (window start) to where the contract is now.',
    },
  ],
  terms: [
    pageTerm('spurt', { tone: 'accent' }),
    pageTerm('rotation-map'),
    pageTerm('long-buildup', { tone: 'up' }),
    pageTerm('short-buildup', { tone: 'down' }),
    pageTerm('short-covering', { tone: 'up' }),
    pageTerm('long-unwinding', { tone: 'down' }),
    pageTerm('thin-book', { tone: 'warn' }),
  ],
  tips: [
    'Read the size of the change, not only the percentage: a small book can print a large percentage.',
  ],
  guide: 'oi-spurts',
  guideAnchors: {
    measures: 'sp-what',
    steps: 'sp-d-board',
    caution: 'sp-f-lowbase',
  },
  glimpse: {
    title: 'Reading Open Interest Spurts Without the False Positives',
    lead: 'A spurt is a fast change in the Open Interest of one option, measured against its own book. A far strike going from 6200 to 21300 contracts prints the largest percentage on the map and is a sliver of what moved.',
    doors: [
      { label: 'What it is', anchor: 'sp-what' },
      { label: 'The low-base trap', anchor: 'sp-f-lowbase' },
      { label: 'The four corners', anchor: 'sp-b-plane' },
    ],
  },
};

export const PAGE_EXPLANATIONS: Readonly<Record<string, PageExplanation>> =
  Object.freeze({
    'Option Chain': {
      title: 'Option Chain',
      summary:
        'Call and Put prices, open positions and activity, strike by strike.',
      legend: [
        { label: 'Call', tone: 'call', hint: 'left side' },
        { label: 'Put', tone: 'put', hint: 'right side' },
        { label: 'ATM', tone: 'accent', hint: 'strike nearest the spot' },
      ],
      measures:
        'One row per strike: Call figures on the left, Put figures on the right, the strike in the centre.',
      steps: [
        'Find the ATM row, the strike nearest the spot price.',
        'Compare the Call and Put Open Interest, its change and Volume at that strike.',
        'Open the insight bar for the walls and the reading.',
      ],
      caution:
        'The table shows positions and prices, not who holds them or why. Read it with spot price and volume.',
      actions: [
        {
          label: 'Simple or Advanced',
          text: 'Simple shows plain figures. Advanced adds bars and hover details.',
        },
        {
          label: 'Customise',
          text: 'Pick columns, Call or Put sides, and All, ITM or OTM contracts.',
        },
        {
          label: 'Expiry',
          text: 'The date above the table chooses the expiry.',
        },
        {
          label: 'Sort',
          text: 'Press a heading: high to low, low to high, then strike order.',
        },
      ],
      terms: [
        pageTerm('open-interest', { tone: 'accent' }),
        pageTerm('oi-change', { tone: 'accent' }),
        pageTerm('volume'),
        pageTerm('long-buildup', { tone: 'up' }),
        pageTerm('short-buildup', { tone: 'down' }),
        pageTerm('short-covering', { tone: 'up' }),
        pageTerm('long-unwinding', { tone: 'down' }),
        pageTerm('call-wall', { tone: 'warn' }),
        pageTerm('put-wall', { tone: 'warn' }),
        pageTerm('max-pain', { tone: 'warn' }),
        pageTerm('pcr'),
        pageTerm('greeks'),
        pageTerm('expected-move'),
        pageTerm('oi-support-resistance', { tone: 'warn' }),
        pageTerm('vol-support-resistance'),
        pageTerm('gamma-flip'),
        pageTerm('atm'),
        pageTerm('days-to-expiry'),
      ],
      tips: [
        'Read Open Interest and its change together, never either alone.',
        'Little trading or a wide bid/ask gap makes the calculated figures less reliable.',
      ],
      guide: 'option-chain',
      guideAnchors: {
        measures: 'oc-start',
        steps: 'oc-a-ladder',
        caution: 'oc-c-oi',
        actions: 'oc-a-customise',
        terms: 'oc-index',
      },
      glimpse: {
        title: 'How to Read an Option Chain, Cell by Cell',
        image: guideImage(
          'option-chain',
          'embed-b8015320',
          1276,
          274,
          'Five rows of the NIFTY option chain: Call figures on the left, strike in the middle, Put figures on the right'
        ),
        lead: 'Every cell the chain prints, in the Simple and Advanced views, with a worked reading on a live chain.',
        example:
          'NIFTY 23346.40 sits between the 23300 and 23350 rows. On the 23350 row the Call last traded at 88.05 and the Put at 84.65.',
        doors: [
          { label: 'The start', anchor: 'oc-start' },
          { label: 'Every cell', anchor: 'oc-index' },
          { label: 'The reading routine', anchor: 'oc-e-routine' },
        ],
      },
    },

    'Order Flow': {
      title: 'Order Flow',
      summary:
        'Every F&O underlying sorted onto a side by live Spot price movement, Option Chain writer positioning, and heaviest OI support/resistance levels.',
      measures:
        'Left to right: each sector with a bar of its underlyings’ sides; every underlying plotted on the Spot change axis from 1-minute Spot candles; the four option build-up columns; and each side’s strongest names as full cards showing Spot candles, volume zone, and heaviest Put/Call Open Interest walls.',
      steps: [
        'Pick the scope in the page bar (Nifty 50 or All F&O) to focus the Spot flow plane.',
        'Read the plane: curves above the zero rule moved up in Spot, below it moved down, and the shaded band marks the flat noise floor.',
        'Read the halves: Bullish and Bearish tiles are ranked by Spot move with option writer conviction dots.',
        'Click any tile or card to inspect its 1-minute Spot candles, 15-minute volume zone, and Option Chain Support/Resistance walls.',
      ],
      caution:
        'A side is a current state, not a forecast. Open Interest has a buyer and a writer on every contract, so build-up describes option positioning shifts rather than guaranteed direction.',
      actions: [
        {
          label: 'Universe',
          text: 'Switch between Nifty 50 constituents and the full F&O universe in the page bar.',
        },
        {
          label: 'Theme',
          text: 'Toggle dark and light surfaces instantaneously from the page bar.',
        },
        {
          label: 'Inspect',
          text: 'Hover a sector pill to isolate its Spot curves; click any stock tile or card to pin its full detail panel and open its chart.',
        },
      ],
      terms: [
        pageTerm('flow-side'),
        pageTerm('build-up', {
          context:
            'On Order Flow it combines live Spot price direction with Option Chain Put/Call Open Interest shifts.',
        }),
        pageTerm('flow-strength'),
        pageTerm('flow-checks'),
        pageTerm('flow-zone'),
        pageTerm('flow-levels'),
      ],
      tips: [
        'Spot prices and Option Chain walls render immediately while 1-minute Spot candles stream in for the active universe.',
        'Confirm any strong Spot move against nearby Call and Put Open Interest walls before acting.',
      ],
      guide: 'market-flow',
      guideAnchors: {
        measures: 'mf-what',
        steps: 'mf-fast',
        caution: 'mf-limits',
        actions: 'mf-practice',
      },
    },

    'Intraday Booster': {
      title: 'Intraday Booster',
      summary:
        'Live top Spot gainers, losers, and verified option-buying setups priced strictly from real Option Chain premiums.',
      legend: [
        { label: 'Call', tone: 'call', hint: 'bullish inflow setups' },
        { label: 'Put', tone: 'put', hint: 'bearish outflow setups' },
        { label: '1-ITM / ATM', tone: 'accent', hint: 'real chain strikes' },
      ],
      measures:
        'Ranks active F&O stocks and core indices by Spot momentum, then validates each candidate through active intraday strategies and real Option Chain liquidity checks.',
      steps: [
        'Scan 1-Glance Ready Setups for the highest-conviction active triggers.',
        'Check Top Gainers and Top Losers to see where Spot participation is concentrated.',
        'Inspect Entry, Fixed SL, T1–T3, Lot Size, and Capital on Stock and Index option cards, or open the AI Inspector modal.',
      ],
      caution:
        'Setups appear only when real Option Chain premiums and spread checks pass; empty cards mean no validated liquid setup is active right now.',
      terms: [
        pageTerm('atm', { tone: 'accent' }),
        pageTerm('bid-ask-spread', { tone: 'warn' }),
        pageTerm('walk-forward'),
        pageTerm('protected-sl', { tone: 'warn' }),
      ],
    },

    'AI Agents': {
      title: 'AI Agents',
      summary:
        'Multi-agent quantitative desk evaluating Spot structure, order flow, news risk, walk-forward backtests, and option risk caps.',
      measures:
        'Coordinates 12 specialized agents covering intraday/swing strategy scanning, sector relative strength, news/event filtering, committee voting, and capital risk limits.',
      steps: [
        'Monitor the live 12-agent grid for active market scans and top-ranked triggers.',
        'Review the 23 Swing Lab tab for daily-timeframe breakout and pullback candidates.',
        'Configure capital and per-trade stop-loss caps inside the Doctor & Risk Budget panel.',
      ],
      caution:
        'Agent scores and walk-forward metrics summarize historical and live rules-based checks; they do not guarantee future results.',
      terms: [
        pageTerm('walk-forward', { tone: 'accent' }),
        pageTerm('risk-budget', { tone: 'warn' }),
        pageTerm('lots-and-quantity'),
      ],
    },

    Stocks: {
      title: 'Stocks',
      summary:
        'Unified view of all official NSE sectors and benchmark indices sorted live by Spot advance/decline breadth.',
      measures:
        'Groups every F&O stock under its canonical sector and benchmark index with real-time Spot percentage change and breadth bars.',
      steps: [
        'Switch between Sector and Indices tabs to inspect market breadth.',
        'Expand any sector row to compare top Spot gainers on the left and losers on the right.',
        'Click any stock card to launch its dedicated live chart.',
      ],
      caution:
        'Breadth counts reflect live Spot quotes only; flat or unquoted symbols remain neutral until live ticks arrive.',
    },

    Chart: {
      title: 'Chart',
      summary:
        'High-speed canvas Spot chart with multi-strategy confluence, SMC structure, clean auto trendlines, and fixed-risk R:R framing.',
      measures:
        'Renders real-time Spot candles, 12 built-in and custom formula indicators, causal swing structure, and a single active R:R box anchored at protected structural stops.',
      steps: [
        'Choose timeframe and toggle overlays (TL, FIB, PIV, NOVA, POI, TRAIL, HUD) from the toolbar.',
        'Click any auto trendline, channel, or box to pin or hide it persistently.',
        'Open INFO to inspect the rules-based research note, sector peers, and SWOT summary.',
      ],
      caution:
        'All signals require closed-candle confirmation and structural minimum R:R; trailing stops never overwrite the initial fixed risk box.',
      terms: [
        pageTerm('protected-sl', { tone: 'warn' }),
        pageTerm('reward-risk', { tone: 'accent' }),
      ],
    },

    'Options Scanner': {
      title: 'Options Scanner',
      summary:
        'List option contracts, underlyings or custom conditions, sorted by the selected figure.',
      measures:
        'Each row matches a contract or underlying condition compared across two real readings (Day or intraday lookback).',
      steps: [
        'Pick Contracts, Underlyings or Custom view.',
        'Choose a scan, window (Day, 5m, 15m, 30m or 1h), expiry and scope.',
        'Read absolute size change alongside percentage change.',
      ],
      caution:
        'A row topping a list matched a filter condition; it is not a forecast. Every Open Interest contract has both a buyer and a writer.',
      actions: [
        {
          label: 'View',
          text: 'Switch between Contracts, Underlyings and Custom views.',
        },
        {
          label: 'Window',
          text: 'Day compares with previous close; intraday windows compare with the stored reading that many minutes earlier.',
        },
        {
          label: 'Customise',
          text: 'Apply liquidity, bid-ask spread, distance from spot, delta and days-to-expiry filters.',
        },
      ],
      terms: [
        pageTerm('build-up'),
        pageTerm('oi-change-pct'),
        pageTerm('volume-surge'),
        pageTerm('volume-above-oi'),
        pageTerm('most-active'),
        pageTerm('traded-today-floor'),
        pageTerm('starting-size-guards'),
        pageTerm('implied-volatility'),
        pageTerm('delta'),
        pageTerm('days-to-expiry'),
      ],
      guide: 'options-scanner',
      guideAnchors: {
        measures: 'os-what',
        steps: 'os-a-scans',
        caution: 'os-d-traps',
        actions: 'os-a-header',
      },
    },

    'Strategy Builder': {
      title: 'Strategy Builder',
      summary:
        'Combine option legs and compare their payoff, risk and sensitivities.',
      measures:
        'The payoff chart plots underlying price horizontally and combined rupee profit or loss vertically.',
      steps: [
        'Choose a template or add legs, then verify expiry, strike, side, quantity and premium.',
        'Read maximum profit, maximum loss and breakevens alongside the payoff curve.',
        'Adjust target price, date and volatility to inspect scenario sensitivity.',
      ],
      caution:
        'Target-date values and probability of profit are model estimates. Building a strategy does not place an order.',
      terms: [
        pageTerm('payoff'),
        pageTerm('target-date-estimate'),
        pageTerm('breakeven'),
        pageTerm('risk-pill'),
        pageTerm('entry-price'),
        pageTerm('lots-and-quantity'),
        pageTerm('greeks'),
        pageTerm('probability-of-profit'),
        pageTerm('atm'),
        pageTerm('risk-budget'),
      ],
      guide: 'strategy-builder',
      guideAnchors: {
        measures: 'sb-what',
        steps: 'sb-start',
        caution: 'sb-limits',
        actions: 'sb-leg',
        terms: 'sb-payoff',
      },
    },

    'Strategy Finder': {
      title: 'Strategy Finder',
      summary:
        'Compare option structures using available quotes, costs and risk.',
      measures:
        'Option baskets built from listed strikes showing estimated risk after charges, quote quality and comparison metrics.',
      steps: [
        'Choose market scope and scan.',
        'Inspect legs, quote time, spread and depth before opening in Strategy Builder.',
      ],
      caution:
        'Results compare structures and do not forecast returns or guarantee fills.',
      terms: [
        pageTerm('maximum-loss'),
        pageTerm('reward-risk'),
        pageTerm('debit-credit'),
        pageTerm('sold-strikes-from-spot'),
        pageTerm('put-skew'),
        pageTerm('delta-range'),
        pageTerm('bid-ask-spread'),
      ],
      guide: 'strategy-builder',
      guideAnchors: { measures: 'sb-finder', caution: 'sb-limits' },
    },

    'Open Interest Heatmap': {
      title: 'Open Interest Heatmap',
      summary:
        'See where option positions sit across strikes and how they moved through the session.',
      measures:
        'Strike runs vertically and time runs horizontally; each tile prints Open Interest, change and build-up.',
      steps: [
        'Read across a row to see how one strike evolved through the session.',
        'Read down a column to compare strikes at one timestamp.',
      ],
      caution:
        'A deep tile shows Open Interest concentration, not guaranteed price direction.',
      terms: [
        pageTerm('heatmap-tile'),
        pageTerm('heatmap-shade'),
        pageTerm('build-up'),
        pageTerm('strike-rail'),
        pageTerm('straddle-premium'),
        pageTerm('expected-move'),
        pageTerm('max-pain', { tone: 'warn' }),
        pageTerm('oi-support-resistance', { tone: 'warn' }),
      ],
      guide: 'oi-heatmap',
      guideAnchors: {
        measures: 'hm-first5',
        steps: 'hm-b-tile',
        caution: 'hm-d-traps',
        actions: 'hm-c-views',
        terms: 'hm-glossary',
      },
    },

    'Open Interest Spurts': SPURTS_BASE,
    'Spurts · Rotation Map': { ...SPURTS_BASE, title: 'Spurts · Rotation Map' },
    'Spurts · Top moves': { ...SPURTS_BASE, title: 'Spurts · Top moves' },

    PCR: {
      title: 'PCR',
      summary:
        'Compare Put open positions with Call open positions to see how their balance changes.',
      measures:
        'Plots Put Open Interest divided by Call Open Interest through the session against the 1.00 balance line.',
      steps: [
        'Use the 1.00 line as the balance reference.',
        'Switch window lengths to inspect intraday shifts and crossings.',
      ],
      caution:
        'A ratio measures open interest balance across chosen strikes, not guaranteed price direction.',
      terms: [
        pageTerm('pcr'),
        pageTerm('pcr-verdict'),
        pageTerm('pcr-crossing'),
        pageTerm('call-wall'),
        pageTerm('put-wall'),
        pageTerm('max-pain'),
      ],
      guide: 'pcr',
      guideAnchors: {
        measures: 'pc-a-formula',
        steps: 'pc-b-chart',
        caution: 'pc-limits',
        actions: 'pc-d-customise',
        terms: 'pc-glossary',
      },
    },

    Straddle: {
      title: 'Straddle',
      summary:
        'Track the combined price of a Call and a Put, and choose the strikes for each leg.',
      measures:
        'Plots the combined premium of one Call and one Put (ATM by default) through the session.',
      steps: [
        'Check the chosen Call and Put strikes above the chart.',
        'Compare combined premium movement with the implied expected move.',
      ],
      caution:
        'Combined premium moves with spot, implied volatility, and time decay together.',
      terms: [
        pageTerm('straddle-premium'),
        pageTerm('expected-move'),
        pageTerm('straddle-breakevens'),
        pageTerm('strangle'),
        pageTerm('time-decay-only'),
        pageTerm('decay-baselines'),
      ],
      guide: 'atm-premium',
      guideAnchors: {
        measures: 'stg-what',
        steps: 'stg-overview',
        caution: 'stg-limits',
        actions: 'stg-customise',
        terms: 'stg-glossary',
      },
    },

    'GEX Levels': {
      title: 'GEX Levels',
      summary:
        'See estimated levels where option hedging may influence price movement.',
      measures:
        'Net GEX per strike (Call minus Put exposure) with Call/Put gamma walls and the zero-crossing gamma flip.',
      steps: [
        'Locate Call and Put gamma walls where exposure concentrates.',
        'Compare live Spot against the gamma flip level.',
      ],
      caution:
        'GEX is a model estimate built from Open Interest and standard dealer-positioning assumptions.',
      terms: [
        pageTerm('gex'),
        pageTerm('gamma-flip'),
        pageTerm('gamma-wall'),
        pageTerm('ladder-cross'),
        pageTerm('gamma-concentration'),
        pageTerm('gex-heaviest'),
        pageTerm('gex-both-sides'),
        pageTerm('gex-dominant'),
      ],
      guide: 'gamma-exposure',
      guideAnchors: {
        measures: 'gx-what',
        steps: 'gx-fast',
        caution: 'gx-a-sign',
        actions: 'gx-d-customise',
        terms: 'gx-glossary',
      },
    },

    'Implied Volatility': {
      title: 'Implied Volatility',
      summary:
        'Implied volatility (IV) is the size of move option prices are paying for, translated into points and historical context.',
      measures:
        'ATM IV, priced move by expiry and per day, IV Percentile, IV Rank, strike smile, and term structure.',
      steps: [
        'Compare per-day priced move against recent realized daily moves.',
        'Check IV Percentile to see where current IV sits in its 1-year range.',
      ],
      caution:
        'IV indicates priced move magnitude, never market direction.',
      terms: [
        pageTerm('atm-iv'),
        pageTerm('priced-move'),
        pageTerm('actual-days'),
        pageTerm('iv-percentile'),
        pageTerm('iv-rank'),
        pageTerm('smile'),
        pageTerm('forward'),
        pageTerm('iv-session-range'),
      ],
      guide: 'implied-volatility',
      guideAnchors: {
        measures: 'iv-a-points',
        steps: 'iv-fast',
        caution: 'iv-limits',
        terms: 'iv-glossary',
      },
    },
  });

/**
 * O(1) safe lookup for a workspace's explanation entry.
 */
export function getPageExplanation(key: string): PageExplanation | null {
  if (!key) return null;
  return PAGE_EXPLANATIONS[key] ?? null;
}