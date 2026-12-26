import rawAmberCampaign from './amber_books.json';
import rawCavesCampaign from './books.json';
import rawCrystalCampaign from './crystal_books.json';
import rawDesertCampaign from './desert_books.json';
import rawForestCampaign from './forest_books.json';
import rawHiveCampaign from './hive_books.json';
import rawIceCampaign from './ice_books.json';
import rawLunarCampaign from './lunar_books.json';
import rawMeadowCampaign from './meadow_books.json';
import rawMinesCampaign from './mines_books.json';
import rawSwampCampaign from './swamp_books.json';
import rawTempleCampaign from './temple_books.json';
import rawTidePoolCampaign from './tidepool_books.json';
import type { Biome, BookData, CampaignData, GameMode, LevelData } from '../engine/types';

export const cavesBooks: BookData[] = (rawCavesCampaign as unknown as CampaignData).books;
export const iceBooks: BookData[] = (rawIceCampaign as unknown as CampaignData).books;
export const forestBooks: BookData[] = (rawForestCampaign as unknown as CampaignData).books;
export const templeBooks: BookData[] = (rawTempleCampaign as unknown as CampaignData).books;
export const desertBooks: BookData[] = (rawDesertCampaign as unknown as CampaignData).books;
export const swampBooks: BookData[] = (rawSwampCampaign as unknown as CampaignData).books;
export const tidePoolBooks: BookData[] = (rawTidePoolCampaign as unknown as CampaignData).books;
export const minesBooks: BookData[] = (rawMinesCampaign as unknown as CampaignData).books;
export const lunarBooks: BookData[] = (rawLunarCampaign as unknown as CampaignData).books;
export const hiveBooks: BookData[] = (rawHiveCampaign as unknown as CampaignData).books;
export const amberBooks: BookData[] = (rawAmberCampaign as unknown as CampaignData).books;
export const crystalBooks: BookData[] = (rawCrystalCampaign as unknown as CampaignData).books;
export const meadowBooks: BookData[] = (rawMeadowCampaign as unknown as CampaignData).books;

export const allBooks: BookData[] = [
  ...cavesBooks,
  ...iceBooks,
  ...forestBooks,
  ...templeBooks,
  ...desertBooks,
  ...swampBooks,
  ...tidePoolBooks,
  ...minesBooks,
  ...lunarBooks,
  ...hiveBooks,
  ...amberBooks,
  ...crystalBooks,
  ...meadowBooks,
];

export interface BiomeMeta {
  id: Biome;
  name: string;
  blurb: string;
  rule: string;
}

export const BIOMES: readonly BiomeMeta[] = [
  {
    id: 'caves',
    name: 'Caves',
    blurb: 'All dots shift 1 step together',
    rule: 'All dots move 1 step together unless blocked.',
  },
  {
    id: 'ice',
    name: 'Ice',
    blurb: 'Dots slide until blocked',
    rule: 'Dots slide until blocked by a wall, edge, or another dot.',
  },
  {
    id: 'forest',
    name: 'Forest',
    blurb: 'Vine-linked dots move as one',
    rule: 'Vine-linked dots move together as one rigid piece.',
  },
  {
    id: 'temple',
    name: 'Temple',
    blurb: 'Crumbling bricks shatter after one hit',
    rule: 'Crumbling bricks stop a dot once, then shatter.',
  },
  {
    id: 'desert',
    name: 'Desert',
    blurb: 'Neutral ○ dots act as roving brakes',
    rule: 'Neutral ○ dots move with colored dots, with no goal of their own.',
  },
  {
    id: 'swamp',
    name: 'Swamp',
    blurb: 'Lily pads sink into water once left',
    rule: 'Lily pads sink into impassable water once left unoccupied.',
  },
  {
    id: 'tidepool',
    name: 'Tide Pool',
    blurb: 'Currents sweep dots along arrows',
    rule: 'After each move, dots on a current drift along its arrows until off currents or blocked.',
  },
  {
    id: 'mines',
    name: 'Mines',
    blurb: 'Shove heavy boulders 1 cell',
    rule: 'Heavy boulders stay put like walls until a dot shoves them 1 cell.',
  },
  {
    id: 'lunar',
    name: 'Lunar',
    blurb: 'Dots leap 2 spaces until clipped',
    rule: 'Dots leap 2 spaces at a time unless clipped by a wall or dot.',
  },
  {
    id: 'hive',
    name: 'Hive',
    blurb: 'Packed board · steer 1–3 empty gaps',
    rule: 'Full rows lock in place — steer the empty gaps to shift colored dots.',
  },
  {
    id: 'amber',
    name: 'Amber',
    blurb: 'Seated dots lock in place as walls',
    rule: 'When a dot lands on its matching square it freezes solid and acts as a wall.',
  },
  {
    id: 'crystal',
    name: 'Crystal',
    blurb: 'Diagonal mirrors deflect dots 90°',
    rule: 'Diagonal / and \\ mirrors turn moving dots 90° (blocked exits stop the move).',
  },
  {
    id: 'meadow',
    name: 'Meadow',
    blurb: 'Springs fling dots 2 spaces over obstacles',
    rule: 'Stepping onto a spring vaults 2 cells over whatever lies between (or stops on the spring if blocked).',
  },
];

const MOVEMENT_BIOMES = new Set<Biome>(['caves', 'ice', 'lunar']);

export function modeToDefaultBiome(mode: GameMode): Biome {
  if (mode === 'ice') return 'ice';
  if (mode === 'lunar') return 'lunar';
  return 'caves';
}

export function bookPrimaryBiome(book: BookData): Biome {
  return book.biome ?? modeToDefaultBiome(book.mode);
}

export function bookBiomes(book: BookData): Biome[] {
  const list: Biome[] = [bookPrimaryBiome(book)];
  if (book.alsoIn) {
    for (const extra of book.alsoIn) {
      if (!list.includes(extra)) list.push(extra);
    }
  }
  return list;
}

/** Non-movement gimmick biomes active in this book (empty for Pure Caves/Ice/Lunar). */
export function gimmickBiomesOf(book: BookData): Biome[] {
  return bookBiomes(book).filter((b) => !MOVEMENT_BIOMES.has(b));
}

/** True for Pure Classic / Pure Ice / Pure Lunar books (no non-movement gimmicks). */
export function isPureBaseBook(book: BookData): boolean {
  return gimmickBiomesOf(book).length === 0;
}

/** True strictly when a book combines 2+ non-movement gimmicks (e.g. Meadow + Swamp). */
export function isHybridBook(book: BookData): boolean {
  return gimmickBiomesOf(book).length >= 2;
}

export type PickerCategory =
  | 'classic'
  | 'classic-biomes'
  | 'ice'
  | 'ice-biomes'
  | 'lunar'
  | 'lunar-biomes';

export function categoryForBook(book: BookData): PickerCategory {
  if (isPureBaseBook(book)) {
    return book.mode === 'ice' ? 'ice' : book.mode === 'lunar' ? 'lunar' : 'classic';
  }
  return book.mode === 'ice' ? 'ice-biomes' : book.mode === 'lunar' ? 'lunar-biomes' : 'classic-biomes';
}

export function bookDisplayTitle(book: BookData): string {
  if (isPureBaseBook(book)) {
    const modeLabel = book.mode === 'ice' ? 'Ice' : book.mode === 'lunar' ? 'Lunar' : 'Classic';
    return `${modeLabel} · ${book.name}`;
  }
  return book.name;
}

const GIMMICK_ORDER: readonly Biome[] = [
  'forest',
  'desert',
  'temple',
  'swamp',
  'tidepool',
  'mines',
  'hive',
  'amber',
  'crystal',
  'meadow',
];

const HYBRID_ORDER: readonly string[] = [
  'lily-springs',
  'river-quarry',
  'sealed-ruins',
  'gilded-quarry',
  'royal-jelly',
  'overgrown-ruins',
  'dusty-ruins',
];

export function booksForMode(mode: GameMode): {
  pure: BookData[];
  biomes: BookData[];
  hybrids: BookData[];
} {
  const inMode = allBooks.filter((b) => b.mode === mode);
  const pure = inMode.filter(isPureBaseBook);
  const biomes = inMode
    .filter((b) => gimmickBiomesOf(b).length === 1)
    .sort((a, b) => {
      const ia = GIMMICK_ORDER.indexOf(gimmickBiomesOf(a)[0]);
      const ib = GIMMICK_ORDER.indexOf(gimmickBiomesOf(b)[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  const hybrids = inMode.filter(isHybridBook).sort((a, b) => {
    const ia = HYBRID_ORDER.indexOf(a.slug);
    const ib = HYBRID_ORDER.indexOf(b.slug);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return { pure, biomes, hybrids };
}

export function booksInBiome(biome: Biome): BookData[] {
  return allBooks.filter((b) => bookBiomes(b).includes(biome));
}

export function biomeName(biome: Biome): string {
  return BIOMES.find((b) => b.id === biome)?.name ?? 'Caves';
}

export function getBookById(bookId: number): BookData {
  return allBooks.find((b) => b.id === bookId) ?? cavesBooks[0];
}

export function getLevelInBook(bookId: number, levelId: number): LevelData {
  const book = getBookById(bookId);
  return book.levels.find((l) => l.id === levelId) ?? book.levels[0];
}
