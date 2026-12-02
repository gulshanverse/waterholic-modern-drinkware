import type { Product } from '../data/products';

export type CompareMetricKey =
  | 'price'
  | 'category'
  | 'variety'
  | 'capacity'
  | 'material'
  | 'performance'
  | 'weight'
  | 'rating'
  | 'colours';

export interface MetricTooltipContent {
  title: string;
  summary: string;
  userBenefit: string;
}

export const METRIC_HEADER_TOOLTIPS: Record<
  CompareMetricKey,
  MetricTooltipContent
> = {
  price: {
    title: 'Direct Pricing',
    summary: 'Base retail price for the standard configuration of this product.',
    userBenefit:
      'Includes Waterholic lifetime craftsmanship coverage and stacks with eligible 15% .edu student discounts or bundle deals.',
  },
  category: {
    title: 'Collection Category',
    summary: 'The hydration family this product is engineered for.',
    userBenefit:
      'Helps you match vessels and gear to your primary routine—daily carry, workouts, outdoor trails, or desk hydration.',
  },
  variety: {
    title: 'Form Factor & Lid Style',
    summary: 'Defines the mouth width, cap mechanism, and silhouette.',
    userBenefit:
      'Wide mouths accept full ice cubes easily, straw lids allow one-handed sipping, and commuter shapes fit car cup holders.',
  },
  capacity: {
    title: 'Liquid Capacity',
    summary: 'Total volume of water the vessel holds per fill.',
    userBenefit:
      'Larger capacities reduce refill trips during long classes or hikes; smaller volumes stay compact and lighter in daypacks.',
  },
  material: {
    title: 'Vessel Material & Steel Grade',
    summary: 'The core food-contact alloy, glass, ceramic, or polymer used.',
    userBenefit:
      'Directly determines taste purity, corrosion resistance, drop durability, carry weight, and thermal insulation capability.',
  },
  performance: {
    title: 'Thermal & Functional Performance',
    summary: 'Lab-tested insulation duration, filtration rating, or flow spec.',
    userBenefit:
      'Shows how many hours ice stays frozen, coffee stays hot, or how effectively a filter purifies water in real-world use.',
  },
  weight: {
    title: 'Empty Carry Weight',
    summary: 'Measured weight of the product before adding water.',
    userBenefit:
      'Lower weight eases shoulder fatigue on hikes and commutes; heavier builds typically signal thicker vacuum walls and higher capacity.',
  },
  rating: {
    title: 'Verified Community Rating',
    summary: 'Average star score and total count from Waterholic buyers.',
    userBenefit:
      'Reflects long-term owner feedback on leak resistance, coating durability, and real-world temperature retention.',
  },
  colours: {
    title: 'Available Finishes',
    summary: 'Exterior powder-coat, anodized, or raw material options.',
    userBenefit:
      'Matte powder coats provide condensation-free grip and scratch resistance without fading after daily washing.',
  },
};

function explainMaterial(material: string): MetricTooltipContent {
  const lower = material.toLowerCase();

  if (lower.includes('18/8') || lower.includes('stainless')) {
    return {
      title: '18/8 Kitchen-Grade Stainless Steel',
      summary: '18% chromium + 8% nickel austenitic steel alloy.',
      userBenefit:
        'Highly resistant to rust, dents, and flavor transfer—ideal for double-wall vacuum insulation and daily rough use.',
    };
  }
  if (lower.includes('titanium')) {
    return {
      title: 'Grade 1 Pure Titanium',
      summary: 'Biocompatible, ultralight metal with unmatched strength-to-weight.',
      userBenefit:
        'Roughly half the weight of steel, 100% corrosion-proof, and leaves zero metallic aftertaste for ultralight hiking and travel.',
    };
  }
  if (lower.includes('borosilicate') || lower.includes('glass')) {
    return {
      title: 'Thermal-Shock Borosilicate Glass',
      summary: 'Laboratory-grade low-expansion glass engineered for temperature shifts.',
      userBenefit:
        'Delivers the purest, cleanest water taste with zero odor retention and handles icy or hot pours without cracking.',
    };
  }
  if (lower.includes('ceramic') || lower.includes('stoneware')) {
    return {
      title: 'Ceramic-Lined / Stoneware Interior',
      summary: 'Smooth kiln-fired mineral barrier shielding liquids from bare metal.',
      userBenefit:
        'Eliminates any metallic taste with coffee, tea, citrus, or electrolyte mixes while keeping cleaning effortless.',
    };
  }
  if (lower.includes('copper')) {
    return {
      title: '99.9% Pure Hand-Hammered Copper',
      summary: 'Artisanal seamless copper vessel without synthetic interior linings.',
      userBenefit:
        'Naturally antimicrobial and crafted for traditional overnight mineral-enriched hydration rituals.',
    };
  }
  if (lower.includes('silicone') || lower.includes('tpu')) {
    return {
      title: 'BPA-Free Food-Grade Silicone / TPU',
      summary: 'Flexible, shatterproof elastomer free of BPA, BPS, and phthalates.',
      userBenefit:
        'Folds flat into a pocket once empty, cushions impacts, and shaves weight for trail runs and carry-on travel.',
    };
  }
  if (lower.includes('mineral') || lower.includes('botanical')) {
    return {
      title: 'Natural Mineral & Botanical Blend',
      summary: 'Clean electrolytes and plant extracts with zero artificial dyes.',
      userBenefit:
        'Helps your body absorb water more effectively after workouts, travel, or hot days without refined sugar crashes.',
    };
  }

  return {
    title: material,
    summary: 'Food-safe, BPA-free material selected for everyday hydration.',
    userBenefit:
      'Engineered for safe flavor neutrality and long-term durability.',
  };
}

function explainPerformance(spec: string): MetricTooltipContent {
  const lower = spec.toLowerCase();
  const coldMatch = spec.match(/(\d+)\s*h\s*(?:cold|iced|ice|sub-zero)/i);
  const hotMatch = spec.match(/(\d+)\s*h\s*hot/i);
  const hasCopperCore = lower.includes('copper core');

  if (coldMatch || hotMatch) {
    const parts: string[] = [];
    if (coldMatch) {
      parts.push(`keeps cold water or ice chilled for up to ${coldMatch[1]} hours`);
    }
    if (hotMatch) {
      parts.push(`keeps hot tea or coffee warm for up to ${hotMatch[1]} hours`);
    }
    const copperExtra = hasCopperCore
      ? ' Its internal copper thermal layer reflects radiant heat for maximum retention.'
      : ' Vacuum walls also stop exterior sweat rings on desks and in bags.';

    return {
      title: hasCopperCore
        ? 'Triple-Layer Copper Vacuum Insulation'
        : 'Double-Wall Vacuum Insulation',
      summary: `Rated for ${spec}.`,
      userBenefit: `In everyday use, this ${parts.join(' and ')}.${copperExtra}`,
    };
  }

  if (lower.includes('micron') || lower.includes('filters') || lower.includes('ro')) {
    return {
      title: 'Active Water Filtration Spec',
      summary: `Filtration performance: ${spec}.`,
      userBenefit:
        'Removes microscopic sediment, bacteria, or taste-altering chlorine on demand so you can refill confidently from taps or trails.',
    };
  }

  if (lower.includes('uv-c')) {
    return {
      title: 'UV-C Light Purification',
      summary: `Self-cleaning sanitization cycle: ${spec}.`,
      userBenefit:
        'Neutralizes odor-causing bacteria inside the bottle and water in 60 seconds with a single cap tap—no chemical tablets needed.',
    };
  }

  if (lower.includes('fizz') || lower.includes('carbonated')) {
    return {
      title: 'Pressure-Lock Carbonation Seal',
      summary: `Sparkling retention: ${spec}.`,
      userBenefit:
        'Reinforced gaskets hold internal CO₂ pressure so seltzers and sparkling water stay crisp and bubbly instead of going flat.',
    };
  }

  if (lower.includes('cup holder')) {
    return {
      title: 'Tapered Cup-Holder Base',
      summary: 'Precision base diameter sized for standard vehicle and gym consoles.',
      userBenefit:
        'Slides cleanly into car, treadmill, and backpack side pockets without tipping during commutes.',
    };
  }

  if (lower.includes('straw') || lower.includes('fast flow') || lower.includes('any angle')) {
    return {
      title: 'High-Flow Sipping Architecture',
      summary: `Hydration delivery: ${spec}.`,
      userBenefit:
        'Lets you hydrate smoothly mid-stride, at your desk, or while driving without tilting your head back or spilling.',
    };
  }

  if (lower.includes('zero metallic')) {
    return {
      title: 'Pure Neutral Taste Profile',
      summary: 'Inert interior surface prevents ion transfer into water.',
      userBenefit:
        'Water tastes crisp from first sip to last—even after sitting all day in warm weather.',
    };
  }

  if (lower.includes('no sweat') || lower.includes('zero sweat')) {
    return {
      title: 'Condensation-Free Exterior',
      summary: 'Insulated barrier stops moisture droplets from forming outside.',
      userBenefit:
        'Keeps laptops, notebooks, and wooden desks completely dry when carrying ice-cold drinks.',
    };
  }

  if (lower.includes('sugar') || lower.includes('mg') || lower.includes('mineral') || lower.includes('ph')) {
    return {
      title: 'Electrolyte & Mineral Formulation',
      summary: `Nutritional highlight: ${spec}.`,
      userBenefit:
        'Replenishes essential minerals lost through sweat to support steady focus and muscle recovery without heavy sweetness.',
    };
  }

  return {
    title: 'Signature Performance Spec',
    summary: spec,
    userBenefit:
      'Engineered to elevate everyday hydration convenience, durability, and drink quality.',
  };
}

function explainCapacity(capacity: string): MetricTooltipContent {
  const lMatch = capacity.match(/(\d+(?:\.\d+)?)\s*l\b/i);
  const mlMatch = capacity.match(/(\d+(?:\.\d+)?)\s*ml\b/i);

  let ml: number | null = null;
  if (lMatch) {
    ml = Math.round(parseFloat(lMatch[1]) * 1000);
  } else if (mlMatch) {
    ml = Math.round(parseFloat(mlMatch[1]));
  }

  if (ml && ml > 0) {
    const glasses = (ml / 250).toFixed(1).replace(/\.0$/, '');
    const refillsForGoal = Math.max(1, Math.round((2500 / ml) * 10) / 10);
    const carryNote =
      ml <= 450
        ? 'Ultra-compact size that slips easily into jacket pockets or small bags.'
        : ml <= 750
          ? 'Balanced everyday size for commutes, workouts, and cup holders.'
          : ml <= 1100
            ? 'All-day workhorse size that minimizes refill breaks during classes or shifts.'
            : 'High-volume expedition size built for long outdoor sessions or shared pouring.';

    return {
      title: `${capacity} Volume`,
      summary: `Equals roughly ${glasses} standard glasses (~${refillsForGoal} fills for a 2.5 L daily goal).`,
      userBenefit: carryNote,
    };
  }

  return {
    title: `Pack / Volume: ${capacity}`,
    summary: 'Portioned serving or accessory sizing for daily hydration routines.',
    userBenefit:
      'Designed to pair cleanly with standard Waterholic bottles and daily hydration goals.',
  };
}

function explainWeight(weight: string): MetricTooltipContent {
  const kgMatch = weight.match(/(\d+(?:\.\d+)?)\s*kg\b/i);
  const gMatch = weight.match(/(\d+(?:\.\d+)?)\s*g\b/i);

  let grams: number | null = null;
  if (kgMatch) {
    grams = Math.round(parseFloat(kgMatch[1]) * 1000);
  } else if (gMatch) {
    grams = Math.round(parseFloat(gMatch[1]));
  }

  if (grams !== null && grams > 0) {
    const oz = (grams / 28.3495).toFixed(1);
    let feel =
      'Balanced everyday carry weight—solid in hand without weighing down a backpack.';
    if (grams <= 240) {
      feel =
        'Ultralight feel (lighter than a typical smartphone)—ideal for running, ultralight hiking, or pocket carry.';
    } else if (grams <= 440) {
      feel =
        'Nimble commuter weight that balances double-wall durability with comfortable daily portability.';
    } else if (grams <= 620) {
      feel =
        'Substantial heavy-duty vacuum build engineered for extended multi-day ice retention and dent resistance.';
    } else {
      feel =
        'High-capacity basecamp/desk build—best for car travel, camp setups, or staying parked at your workspace.';
    }

    return {
      title: `${weight} (~${oz} oz) Empty Weight`,
      summary: 'Dry weight measured before filling with water (1 L of water adds 1,000 g).',
      userBenefit: feel,
    };
  }

  return {
    title: `Weight: ${weight}`,
    summary: 'Measured product weight ready for carry or home setup.',
    userBenefit:
      'Helps you compare portability when packing a gym bag, campus tote, or trail pack.',
  };
}

export function getProductMetricTooltip(
  metric: CompareMetricKey,
  product: Product
): MetricTooltipContent {
  switch (metric) {
    case 'material':
      return explainMaterial(product.material);
    case 'performance':
      return explainPerformance(product.highlightSpec);
    case 'capacity':
      return explainCapacity(product.capacity);
    case 'weight':
      return explainWeight(product.weight);
    case 'variety':
      return {
        title: product.variety,
        summary: `Engineered format for ${product.name}.`,
        userBenefit:
          'Shapes how you drink, pack, and clean the product—choose wide mouths for ice and easy scrubbing, or slim profiles for pockets and cup holders.',
      };
    case 'rating':
      return {
        title: `${product.rating.toFixed(1)} / 5.0 Verified Score`,
        summary: `Aggregated from ${product.reviews.toLocaleString()} verified buyer reviews.`,
        userBenefit:
          product.rating >= 4.8
            ? 'Top-tier community favorite praised for leakproof reliability and temperature hold.'
            : 'Consistently well-rated for everyday hydration durability and finish quality.',
      };
    case 'colours':
      return {
        title: `${product.finishes.length} Finish ${product.finishes.length === 1 ? 'Option' : 'Options'}`,
        summary: product.finishes.map((f) => f.name).join(', '),
        userBenefit:
          'Select your preferred colourway before adding to bag—built for grip, low-glare style, and everyday scratch resistance.',
      };
    case 'price':
      return {
        title: `Base Value · ${product.name}`,
        summary:
          product.sizes.length > 1
            ? `Available in ${product.sizes.length} size tiers starting at base configuration.`
            : 'Single-configuration price with Waterholic quality guarantee.',
        userBenefit:
          'Eligible for 15% .edu student discount in your bag and free shipping threshold perks.',
      };
    case 'category':
    default:
      return METRIC_HEADER_TOOLTIPS.category;
  }
}
