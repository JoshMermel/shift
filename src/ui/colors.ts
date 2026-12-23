export interface ColorSpec {
  name: string;
  pawn: string;
  goalBg: string;
  goalBorder: string;
  symbol: string;
}

/**
 * High-contrast flat matte 5-color default palette designed for crisp separation
 * against dark biome boards and light stone walls.
 */
export const PALETTE: ColorSpec[] = [
  {
    name: 'Blue',
    pawn: '#38bdf8',
    goalBg: '#0c3547',
    goalBorder: '#38bdf8',
    symbol: '●',
  },
  {
    name: 'Red',
    pawn: '#f43f5e',
    goalBg: '#4c1120',
    goalBorder: '#f43f5e',
    symbol: '▲',
  },
  {
    name: 'Green',
    pawn: '#22c55e',
    goalBg: '#0d3b1e',
    goalBorder: '#22c55e',
    symbol: '■',
  },
  {
    name: 'Yellow',
    pawn: '#facc15',
    goalBg: '#453506',
    goalBorder: '#facc15',
    symbol: '◆',
  },
  {
    name: 'Purple',
    pawn: '#c084fc',
    goalBg: '#34174d',
    goalBorder: '#c084fc',
    symbol: '★',
  },
];

/**
 * Okabe-Ito color-blind-safe 5-color palette (maximally separable under deuteranopia,
 * protanopia, and tritanopia), paired with matching dot/goal shapes in Color-blind mode.
 */
export const COLORBLIND_PALETTE: ColorSpec[] = [
  {
    name: 'Sky Blue',
    pawn: '#56b4e9',
    goalBg: '#0c3247',
    goalBorder: '#56b4e9',
    symbol: '●',
  },
  {
    name: 'Orange',
    pawn: '#e69f00',
    goalBg: '#472f05',
    goalBorder: '#e69f00',
    symbol: '▲',
  },
  {
    name: 'Teal',
    pawn: '#009e73',
    goalBg: '#063b2b',
    goalBorder: '#009e73',
    symbol: '■',
  },
  {
    name: 'Yellow',
    pawn: '#f0e442',
    goalBg: '#454008',
    goalBorder: '#f0e442',
    symbol: '◆',
  },
  {
    name: 'Pink',
    pawn: '#cc79a7',
    goalBg: '#421a31',
    goalBorder: '#cc79a7',
    symbol: '★',
  },
];

export function getPalette(colorBlind: boolean): ColorSpec[] {
  return colorBlind ? COLORBLIND_PALETTE : PALETTE;
}
