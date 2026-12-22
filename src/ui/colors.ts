export interface ColorSpec {
  name: string;
  pawn: string;
  goalBg: string;
  goalBorder: string;
  symbol: string;
}

/**
 * High-contrast flat matte 5-color palette designed for crisp separation
 * against a solid black board and light-gray wall blocks.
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
