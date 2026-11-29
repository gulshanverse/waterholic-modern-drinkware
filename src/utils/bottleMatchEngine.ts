import {
  PRODUCTS,
  type CategoryId,
  type Product,
  type ProductFinish,
  type ProductSize,
} from '../data/products';

export interface BottleScanResult {
  bottleDetected: boolean;
  confidence: number;
  boundingBox: {
    ymin: number;
    xmin: number;
    ymax: number;
    xmax: number;
  };
  vesselName: string;
  estimatedHeightCm: number;
  estimatedDiameterCm: number;
  estimatedCapacityMl: number;
  detectedMaterial:
    | 'stainless'
    | 'glass'
    | 'plastic'
    | 'titanium'
    | 'ceramic'
    | 'silicone'
    | 'unknown';
  detectedFormFactor: 'bottles' | 'tumblers' | 'filters' | 'carafes' | 'packs';
  detectedLidType: string;
  detectedColorFamily:
    | 'blue'
    | 'pink'
    | 'transparent'
    | 'sage'
    | 'basalt'
    | 'glacier';
  detectedFeatures: string[];
  upgradeSummary: string;
  noBottleHint: string;
  model?: string;
}

export interface BottleMatchSuggestion {
  product: Product;
  matchScore: number;
  recommendedSize: ProductSize;
  recommendedFinish: ProductFinish;
  unitPrice: number;
  estimatedWaterholicHeightCm: number;
  estimatedWaterholicDiameterCm: number;
  matchedTraits: string[];
}

export function parseCapacityToMl(label: string): number | null {
  const s = label.toLowerCase();
  const mlMatch = s.match(/(\d+(?:\.\d+)?)\s*ml\b/);
  if (mlMatch) return Math.round(parseFloat(mlMatch[1]));

  const lMatch = s.match(/(\d+(?:\.\d+)?)\s*l\b/);
  if (lMatch) return Math.round(parseFloat(lMatch[1]) * 1000);

  const ozMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:fl\.?\s*)?oz\b/);
  if (ozMatch) return Math.round(parseFloat(ozMatch[1]) * 29.5735);

  return null;
}

export function estimateVesselDimensionsFromMl(
  ml: number,
  category: CategoryId
): { heightCm: number; diameterCm: number } {
  if (category === 'tumblers') {
    if (ml <= 450) return { heightCm: 15.8, diameterCm: 8.2 };
    if (ml <= 750) return { heightCm: 20.4, diameterCm: 8.4 };
    return { heightCm: 24.8, diameterCm: 9.2 };
  }
  if (category === 'carafes') {
    if (ml <= 1100) return { heightCm: 25.5, diameterCm: 9.8 };
    return { heightCm: 28.4, diameterCm: 12.2 };
  }
  if (category === 'packs') {
    return { heightCm: 22.0, diameterCm: 6.8 };
  }
  // Standard Waterholic bottle proportions
  if (ml <= 550) return { heightCm: 21.8, diameterCm: 7.1 };
  if (ml <= 800) return { heightCm: 24.8, diameterCm: 7.6 };
  if (ml <= 1050) return { heightCm: 27.6, diameterCm: 8.3 };
  return { heightCm: 30.9, diameterCm: 9.1 };
}

function findClosestSize(
  sizes: ProductSize[],
  targetMl: number
): { size: ProductSize; diffMl: number; sizeMl: number | null } {
  let bestSize =
    sizes.find((s) => s.priceDelta === 0) ?? sizes[0];
  let bestDiff = Number.POSITIVE_INFINITY;
  let bestMl: number | null = null;

  for (const sz of sizes) {
    const ml = parseCapacityToMl(sz.label);
    if (ml !== null) {
      const diff = Math.abs(ml - targetMl);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestSize = sz;
        bestMl = ml;
      }
    }
  }

  return {
    size: bestSize,
    diffMl: bestDiff,
    sizeMl: bestMl,
  };
}

function findMatchingFinish(
  finishes: ProductFinish[],
  colorFamily: BottleScanResult['detectedColorFamily']
): ProductFinish {
  const exact = finishes.find((f) => f.id === colorFamily);
  if (exact) return exact;
  if (colorFamily === 'transparent') {
    const trans = finishes.find((f) => f.isTransparent);
    if (trans) return trans;
  }
  return finishes[0];
}

const RELATED_CATEGORIES: Record<
  BottleScanResult['detectedFormFactor'],
  CategoryId[]
> = {
  bottles: ['filters', 'tumblers'],
  tumblers: ['bottles', 'carafes'],
  filters: ['bottles', 'carafes'],
  carafes: ['filters', 'bottles'],
  packs: ['bottles', 'filters'],
};

const MATERIAL_KEYWORDS: Record<BottleScanResult['detectedMaterial'], string[]> = {
  stainless: ['steel', '18/8', 'vacuum', 'insulated', 'copper'],
  glass: ['glass', 'borosilicate', 'clear', 'infuser'],
  plastic: ['tritan', 'lightweight', 'sport', 'soft', 'squeeze', 'bpa-free'],
  titanium: ['titanium', 'ultralight', 'alpine', 'canteen'],
  ceramic: ['ceramic', 'stoneware', 'lined'],
  silicone: ['silicone', 'collapsible', 'soft', 'sleeve'],
  unknown: ['18/8', 'vacuum', 'insulated'],
};

/**
 * Scores all 120 Waterholic catalog products against a camera-scanned bottle's
 * detected dimensions, capacity, material, lid style, and features, returning
 * the top 3 closest matches with matched size & finish selections.
 */
export function matchScannedBottleToCatalog(
  scan: BottleScanResult,
  limit = 3
): BottleMatchSuggestion[] {
  const targetMl = scan.estimatedCapacityMl || 750;
  const featureCorpus = [
    scan.vesselName,
    scan.detectedLidType,
    ...scan.detectedFeatures,
  ]
    .join(' ')
    .toLowerCase();

  const featureTokens = Array.from(
    new Set(
      featureCorpus
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3 && !['the', 'and', 'for', 'with', 'bottle', 'water'].includes(t))
    )
  );

  // Only consider vessel/hydration-relevant categories for bottle matching
  const eligibleCategories = new Set<CategoryId>([
    'bottles',
    'tumblers',
    'filters',
    'carafes',
    'packs',
  ]);

  const scored = PRODUCTS.filter((p) => eligibleCategories.has(p.category)).map(
    (product) => {
      let score = 0;
      const traits: string[] = [];

      // 1. Form factor / category match (up to 36 pts)
      if (product.category === scan.detectedFormFactor) {
        score += 36;
      } else if (
        RELATED_CATEGORIES[scan.detectedFormFactor]?.includes(product.category)
      ) {
        score += 18;
      } else {
        score += 6;
      }

      // 2. Capacity & dimensional proximity (up to 30 pts)
      const { size: bestSize, diffMl, sizeMl } = findClosestSize(
        product.sizes,
        targetMl
      );
      const fallbackProdMl = parseCapacityToMl(product.capacity);
      const effectiveMl = sizeMl ?? fallbackProdMl ?? 750;
      const effectiveDiff =
        sizeMl !== null ? diffMl : Math.abs(effectiveMl - targetMl);

      const capacityScore = Math.max(
        0,
        Math.round(30 * Math.exp(-effectiveDiff / 340))
      );
      score += capacityScore;

      if (effectiveDiff <= 150) {
        traits.push(`Near-exact ${bestSize.label} capacity`);
      } else if (effectiveDiff <= 300) {
        traits.push(`Similar ${bestSize.label} volume`);
      }

      // 3. Material alignment (up to 16 pts)
      const haystack = `${product.name} ${product.variety} ${product.material} ${product.highlightSpec} ${product.description}`.toLowerCase();
      const matKeys = MATERIAL_KEYWORDS[scan.detectedMaterial] ?? [];
      const matHits = matKeys.filter((k) => haystack.includes(k)).length;
      if (matHits >= 2) {
        score += 16;
        traits.push(product.material);
      } else if (matHits === 1) {
        score += 11;
        traits.push(product.material);
      } else if (
        scan.detectedMaterial === 'plastic' &&
        haystack.includes('18/8')
      ) {
        // Recommend pro-grade steel as an insulation upgrade over plastic
        score += 10;
        traits.push('Upgrades to 18/8 Steel');
      }

      // 4. Lid type & feature overlap (up to 14 pts)
      let tokenHits = 0;
      for (const token of featureTokens) {
        if (haystack.includes(token)) {
          tokenHits += 1;
        }
      }
      score += Math.min(14, tokenHits * 4);

      if (
        /straw/.test(featureCorpus) &&
        /straw/.test(haystack)
      ) {
        traits.push('Straw sip ergonomics');
      } else if (
        /chug|sport|gym|wide/.test(featureCorpus) &&
        /chug|wide|fast-flow|sport/.test(haystack)
      ) {
        traits.push('Wide / fast-flow mouth');
      } else if (
        /cup.?holder|slim|car/.test(featureCorpus) &&
        /cup|slim|commut/.test(haystack)
      ) {
        traits.push('Cup-holder profile');
      } else if (
        /filter|uv|puri/.test(featureCorpus) &&
        /filter|uv|puri/.test(haystack)
      ) {
        traits.push('Built-in purification');
      } else if (product.highlightSpec) {
        traits.push(product.highlightSpec);
      }

      // 5. Color finish & popularity tiebreaker (up to 6 pts)
      const recommendedFinish = findMatchingFinish(
        product.finishes,
        scan.detectedColorFamily
      );
      if (recommendedFinish.id === scan.detectedColorFamily) {
        score += 4;
      }
      if (product.featured) {
        score += 2;
      }

      const dims = estimateVesselDimensionsFromMl(effectiveMl, product.category);
      const heightDiff = Math.abs(dims.heightCm - scan.estimatedHeightCm);
      if (heightDiff <= 3.0 && traits.length < 3) {
        traits.push(`~${dims.heightCm} cm height match`);
      }

      const normalizedPct = Math.min(98, Math.max(74, Math.round(score)));

      return {
        product,
        matchScore: normalizedPct,
        recommendedSize: bestSize,
        recommendedFinish,
        unitPrice: Math.max(1, product.price + (bestSize?.priceDelta ?? 0)),
        estimatedWaterholicHeightCm: dims.heightCm,
        estimatedWaterholicDiameterCm: dims.diameterCm,
        matchedTraits: Array.from(new Set(traits)).slice(0, 3),
        rawScore: score + product.rating * 0.4,
      };
    }
  );

  scored.sort((a, b) => b.rawScore - a.rawScore);

  // Return top distinct products (diversify varieties slightly if possible)
  const picks: BottleMatchSuggestion[] = [];
  const usedIds = new Set<string>();
  for (const item of scored) {
    if (usedIds.has(item.product.id)) continue;
    usedIds.add(item.product.id);
    picks.push({
      product: item.product,
      matchScore: item.matchScore,
      recommendedSize: item.recommendedSize,
      recommendedFinish: item.recommendedFinish,
      unitPrice: item.unitPrice,
      estimatedWaterholicHeightCm: item.estimatedWaterholicHeightCm,
      estimatedWaterholicDiameterCm: item.estimatedWaterholicDiameterCm,
      matchedTraits: item.matchedTraits,
    });
    if (picks.length >= limit) break;
  }

  return picks;
}
