import type { RewardTier } from './types';

export interface TierThresholds {
  perfect: number;
  nearMax: number;
  okMax: number;
}

/**
 * Compute tier move thresholds for a level with exact optimal depth `opt`.
 * - 3 Trophies (Perfect):      moves === opt
 * - 3 Stars (Near Perfect):    opt < moves <= opt + nearSlack
 * - 2 Stars (OK):              nearMax < moves <= opt + okSlack
 * - 1 Star (Completed):        any completion > okMax
 */
export function getThresholds(opt: number): TierThresholds {
  const nearSlack = opt <= 10 ? 2 : 3;
  const okSlack = opt <= 10 ? 5 : opt <= 14 ? 6 : 7;
  return {
    perfect: opt,
    nearMax: opt + nearSlack,
    okMax: opt + okSlack,
  };
}

export function evaluateTier(moves: number, opt: number): RewardTier {
  const { perfect, nearMax, okMax } = getThresholds(opt);
  if (moves <= perfect) return 'trophies';
  if (moves <= nearMax) return 'stars3';
  if (moves <= okMax) return 'stars2';
  return 'stars1';
}

const TIER_RANK: Record<RewardTier, number> = {
  none: 0,
  stars1: 1,
  stars2: 2,
  stars3: 3,
  trophies: 4,
};

export function isBetterTier(candidate: RewardTier, existing: RewardTier): boolean {
  return TIER_RANK[candidate] > TIER_RANK[existing];
}

export function tierLabel(tier: RewardTier): string {
  switch (tier) {
    case 'trophies':
      return 'Perfect!';
    case 'stars3':
      return 'Near Perfect!';
    case 'stars2':
      return 'Nice Solve!';
    case 'stars1':
      return 'Cleared!';
    default:
      return '';
  }
}

export function tierBadgeText(tier: RewardTier): string {
  switch (tier) {
    case 'trophies':
      return '🏆🏆🏆';
    case 'stars3':
      return '★★★';
    case 'stars2':
      return '★★';
    case 'stars1':
      return '★';
    default:
      return '';
  }
}

/**
 * Returns a concise hint for how many moves earn the next reward tier up
 * (without spoiling optimal par until the player reaches 3 stars).
 */
export function nextTierPrompt(tier: RewardTier, opt: number): string | null {
  const { perfect, nearMax, okMax } = getThresholds(opt);
  switch (tier) {
    case 'stars1':
      return `Solve in ≤${okMax} moves for ★★`;
    case 'stars2':
      return `Solve in ≤${nearMax} moves for ★★★`;
    case 'stars3':
      return `Solve in ${perfect} moves for 🏆🏆🏆`;
    default:
      return null;
  }
}
