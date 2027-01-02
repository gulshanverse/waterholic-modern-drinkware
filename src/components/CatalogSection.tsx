import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  MotionConfig,
  useAnimationControls,
  type Transition,
  type Variants,
} from 'framer-motion';
import {
  CATEGORIES,
  CATEGORY_MAP,
  MATERIALS_LIST,
  PRODUCTS,
  type CategoryId,
  type Product,
  type ProductFinish,
} from '../data/products';
import { BottleColorImage } from './BottleColorImage';
import { BottleSizeGuideModal } from './BottleSizeGuideModal';
import { CatalogGridSkeleton } from './ShimmerSkeletons';
import { HydrationProgressRing } from './HydrationProgressRing';
import {
  ArrowUpDown,
  BadgeCheck,
  Bookmark,
  Box,
  Check,
  ChevronDown,
  Feather,
  Flame,
  FlaskConical,
  GlassWater,
  Layers,
  LayoutGrid,
  Leaf,
  Plus,
  Ruler,
  ScanLine,
  Search,
  Sparkles,
  Star,
  Thermometer,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  triggerAddToBagHaptic,
  triggerFlyToBagAnimation,
  triggerHeartBurstAnimation,
  triggerMicroHapticTick,
  triggerSwipeUpAddHaptic,
} from '../utils/hapticFeedback';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';

const SWIPE_UP_THRESHOLD = 44;
const SWIPE_UP_MAX_PULL = 68;

const MATERIAL_DOT_COLORS: Record<string, string> = {
  '18/8 Stainless Steel': '#94a3b8',
  'Borosilicate Glass': '#38bdf8',
  'BPA-Free Silicone / TPU': '#f472b6',
  'Ceramic / Stoneware': '#d6d3d1',
  'Grade 1 Titanium': '#64748b',
  'Hand-Hammered Copper': '#d97757',
  'Natural Mineral / Botanical': '#34d399',
};

const MATERIAL_PRESET_CHIPS = [
  { id: 'all', label: 'All', color: '#0284c7' },
  { id: '18/8 Stainless Steel', label: 'Steel', color: '#94a3b8' },
  { id: 'Grade 1 Titanium', label: 'Titanium', color: '#64748b' },
  { id: 'Borosilicate Glass', label: 'Glass', color: '#38bdf8' },
  { id: 'Ceramic / Stoneware', label: 'Ceramic', color: '#d6d3d1' },
  { id: 'Hand-Hammered Copper', label: 'Copper', color: '#d97757' },
] as const;

type QuickFilterCategoryId = 'all' | 'thermal' | 'glass' | 'bottle';

const QUICK_CATEGORY_PILLS: readonly {
  id: QuickFilterCategoryId;
  label: string;
  accent: string;
  description: string;
}[] = [
  {
    id: 'all',
    label: 'All',
    accent: '#0284c7',
    description: 'Show all hydration categories',
  },
  {
    id: 'thermal',
    label: 'Thermal',
    accent: '#f97316',
    description: 'Thermal tumblers & insulated mugs',
  },
  {
    id: 'glass',
    label: 'Glass',
    accent: '#0ea5e9',
    description: 'Borosilicate glass bottles & carafes',
  },
  {
    id: 'bottle',
    label: 'Bottle',
    accent: '#14b8a6',
    description: 'Insulated bottles & alpine flasks',
  },
] as const;

type ProductTagFilterId =
  | 'eco-friendly'
  | 'thermal-pro'
  | 'ultra-light'
  | 'pure-taste';

const PRODUCT_TAG_FILTERS: readonly {
  id: ProductTagFilterId;
  label: string;
  accent: string;
  description: string;
}[] = [
  {
    id: 'eco-friendly',
    label: 'Eco-Friendly',
    accent: '#10b981',
    description: 'Reusable glass, stoneware, botanical & BPA-free craft',
  },
  {
    id: 'thermal-pro',
    label: 'Thermal Pro',
    accent: '#f97316',
    description: 'Vacuum-insulated 12h–48h thermal performance',
  },
  {
    id: 'ultra-light',
    label: 'Ultra-Light',
    accent: '#8b5cf6',
    description: 'Titanium, soft flasks & featherweight carry gear',
  },
  {
    id: 'pure-taste',
    label: 'Pure Taste',
    accent: '#0ea5e9',
    description: 'Inert non-metallic glass, ceramic & mineral vessels',
  },
] as const;

function productMatchesTag(p: Product, tag: ProductTagFilterId): boolean {
  const haystack =
    `${p.name} ${p.material} ${p.highlightSpec} ${p.description} ${p.tag ?? ''}`.toLowerCase();
  switch (tag) {
    case 'eco-friendly':
      return (
        p.material === 'Borosilicate Glass' ||
        p.material === 'Ceramic / Stoneware' ||
        p.material === 'Natural Mineral / Botanical' ||
        p.material === 'BPA-Free Silicone / TPU' ||
        p.material === 'Hand-Hammered Copper' ||
        /eco|reusable|bpa-free|sustainable|botanical/.test(haystack)
      );
    case 'thermal-pro':
      return (
        /24h|36h|48h|12h|vacuum|insulated|thermal/.test(haystack)
      );
    case 'ultra-light': {
      const weightMatch = p.weight.match(/(\d+(?:\.\d+)?)\s*g/i);
      const grams = weightMatch ? Number(weightMatch[1]) : NaN;
      return (
        p.material === 'Grade 1 Titanium' ||
        /titanium|ultra-?light|featherweight|lightweight|soft flask/.test(haystack) ||
        (!Number.isNaN(grams) && grams > 0 && grams <= 260)
      );
    }
    case 'pure-taste':
      return (
        p.material === 'Borosilicate Glass' ||
        p.material === 'Ceramic / Stoneware' ||
        p.material === 'Natural Mineral / Botanical'
      );
  }
}

type MaterialSoundProfile = 'chime' | 'click' | 'silent';

const MATERIAL_SOUND_PROFILES: readonly MaterialSoundProfile[] = [
  'chime',
  'click',
  'silent',
] as const;

const MATERIAL_SOUND_META: Record<
  MaterialSoundProfile,
  { label: string; nextHint: string; freqLabel: string; peakHz: number }
> = {
  chime: {
    label: 'Soft Chime',
    nextHint: 'click to switch to Alpine Click',
    freqLabel: '988 Hz',
    peakHz: 1319,
  },
  click: {
    label: 'Alpine Click',
    nextHint: 'click to switch to Silent',
    freqLabel: '1.76 kHz',
    peakHz: 2800,
  },
  silent: {
    label: 'Silent',
    nextHint: 'click to switch to Soft Chime',
    freqLabel: '0 Hz',
    peakHz: 0,
  },
};

const getIdleWavePath = (profile: MaterialSoundProfile): string => {
  if (profile === 'silent') {
    return 'M1 9 L43 9';
  }
  if (profile === 'click') {
    return 'M1 9 L11 9 L14 6.5 L17 12.5 L20 2.5 L23.5 14.5 L26.5 6 L29.5 10.5 L32 9 L43 9';
  }
  return 'M1 9 C5 3.5, 9 3.5, 13 9 C17 14.5, 21 14.5, 25 9 C29 3.5, 33 3.5, 37 9 C39.5 12, 41.5 11, 43 9';
};

const CARD_HOVER_SPRING: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 26,
  mass: 0.78,
};

const MEDIA_SPRING: Transition = {
  type: 'spring',
  stiffness: 310,
  damping: 25,
  mass: 0.85,
};

const CONTROL_SPRING: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 27,
  mass: 0.65,
};

const SWATCH_RING_SPRING: Transition = {
  type: 'spring',
  stiffness: 480,
  damping: 30,
  mass: 0.7,
};

const CARD_VARIANTS: Variants = {
  hidden: {
    opacity: 0,
    scale: 0.95,
    y: 24,
  },
  visible: (index: number) => ({
    opacity: 1,
    scale: 1,
    y: 0,
    transition: {
      type: 'spring',
      stiffness: 260,
      damping: 24,
      mass: 0.9,
      delay: (index % 3) * 0.05,
    },
  }),
  hover: {
    y: -6,
    scale: 1.012,
    transition: CARD_HOVER_SPRING,
  },
};

const MATERIAL_FILTER_CARD_VARIANTS: Variants = {
  hidden: {
    opacity: 0,
    scale: 0.93,
    y: 12,
  },
  visible: (index: number) => ({
    opacity: 1,
    scale: 1,
    y: 0,
    transition: {
      duration: 0.34,
      ease: [0.22, 1, 0.36, 1],
      delay: Math.min(index, 11) * 0.04,
    },
  }),
  hover: {
    y: -6,
    scale: 1.012,
    transition: CARD_HOVER_SPRING,
  },
};

const MEDIA_VARIANTS: Variants = {
  hidden: { scale: 1, y: 0 },
  visible: {
    scale: 1,
    y: 0,
    transition: MEDIA_SPRING,
  },
  hover: {
    scale: 1.055,
    y: -3,
    transition: MEDIA_SPRING,
  },
};

const SHEEN_VARIANTS: Variants = {
  hidden: { x: '-135%', opacity: 0 },
  visible: {
    x: '-135%',
    opacity: 0,
    transition: { duration: 0.25, ease: 'easeOut' },
  },
  hover: {
    x: '135%',
    opacity: 0.6,
    transition: { duration: 0.7, ease: [0.22, 1, 0.36, 1] },
  },
};

export interface AddToBagPayload {
  product: Product;
  finish: ProductFinish;
  sizeLabel: string;
  unitPrice: number;
  qty: number;
  engravingText?: string;
  subscription?: {
    cadenceDays: 30 | 60 | 90;
    discountPct: number;
  };
}

interface CatalogSectionProps {
  selectedCategory: CategoryId | 'all';
  onSelectCategory: (cat: CategoryId | 'all') => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  savedIds: Set<string>;
  onToggleSave: (productId: string) => void;
  showSavedOnly: boolean;
  onToggleSavedOnly: (val: boolean) => void;
  compareIds: string[];
  onToggleCompare: (productId: string) => void;
  recentlyViewed: Product[];
  onQuickView: (product: Product, finishId?: string) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
  isLoading?: boolean;
  hydrationConsumedMl?: number;
  hydrationGoalMl?: number;
  onLogWater?: (label: string, ml: number) => void;
  onOpenHydrationDrawer?: () => void;
  onOpenArScanner?: () => void;
  onArPreviewProduct?: (product: Product, finishId?: string) => void;
}

type PriceRange = 'all' | 'under8' | '8to14' | '14to24' | 'over24';
type SortKey =
  | 'featured'
  | 'newest'
  | 'price-asc'
  | 'price-desc'
  | 'popularity'
  | 'rating'
  | 'name';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'featured', label: 'Featured' },
  { value: 'newest', label: 'Newest Arrivals' },
  { value: 'price-asc', label: 'Price: Low to High' },
  { value: 'price-desc', label: 'Price: High to Low' },
  { value: 'popularity', label: 'Popularity' },
  { value: 'rating', label: 'Highest Rated' },
  { value: 'name', label: 'Name: A–Z' },
];

const SORT_LABELS: Record<SortKey, string> = {
  featured: 'Featured',
  newest: 'Newest Arrivals',
  'price-asc': 'Price: Low to High',
  'price-desc': 'Price: High to Low',
  popularity: 'Popularity',
  rating: 'Highest Rated',
  name: 'Name: A–Z',
};

const PRODUCT_CATALOG_INDEX = new Map<string, number>(
  PRODUCTS.map((product, index) => [product.id, index])
);

function getMostPopularSize(product: Product) {
  return (
    product.sizes.find((s) => s.priceDelta === 0) ??
    product.sizes[Math.floor(product.sizes.length / 2)] ??
    product.sizes[0]
  );
}

function getDisplayUnitPrice(
  product: Product,
  liveSalePriceUsd?: number | null
): number {
  const popularSize = getMostPopularSize(product);
  const basePrice =
    liveSalePriceUsd && liveSalePriceUsd > 0 ? liveSalePriceUsd : product.price;
  return basePrice + (popularSize?.priceDelta ?? 0);
}

function getPopularityScore(product: Product): number {
  return product.reviews * (product.rating / 5);
}

function getNewestArrivalScore(product: Product): number {
  const catalogIndex = PRODUCT_CATALOG_INDEX.get(product.id) ?? 0;
  const isNewTag = product.tag?.trim().toLowerCase() === 'new' ? 10000 : 0;
  return isNewTag + catalogIndex;
}

function ProductCard({
  product,
  index,
  isSaved,
  isCompared,
  onToggleSave,
  onToggleCompare,
  onQuickView,
  onAddToBag,
  onArPreview,
  animateOnMount = false,
}: {
  product: Product;
  index: number;
  isSaved: boolean;
  isCompared: boolean;
  onToggleSave: (id: string) => void;
  onToggleCompare: (id: string) => void;
  onQuickView: (product: Product, finishId: string) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
  onArPreview?: (product: Product, finishId: string) => void;
  animateOnMount?: boolean;
}) {
  const { inventoryMap } = useAuth();
  const { formatPrice } = useCurrency();
  const liveInv = inventoryMap[product.id];
  const isOutOfStock = liveInv?.stockStatus === 'out_of_stock';
  const isLowStock = liveInv?.stockStatus === 'low_stock';
  const [selectedFinishIdx, setSelectedFinishIdx] = useState(0);
  const [imgError, setImgError] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [plusJustAdded, setPlusJustAdded] = useState(false);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swipeArmed, setSwipeArmed] = useState(false);
  const [swipeJustAdded, setSwipeJustAdded] = useState(false);

  const addedTimerRef = useRef<number | null>(null);
  const plusAddedTimerRef = useRef<number | null>(null);
  const swipeAddedTimerRef = useRef<number | null>(null);
  const mediaRef = useRef<HTMLDivElement | null>(null);
  const bottleLiftRef = useRef<HTMLDivElement | null>(null);
  const addBtnRef = useRef<HTMLButtonElement | null>(null);
  const suppressClickRef = useRef(false);
  const gestureRef = useRef<{
    active: boolean;
    mode: 'pointer' | 'touch' | null;
    pointerId: number | null;
    startX: number;
    startY: number;
    startTime: number;
    armed: boolean;
  }>({
    active: false,
    mode: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    armed: false,
  });
  const bottlePulseControls = useAnimationControls();

  useEffect(() => {
    return () => {
      if (addedTimerRef.current !== null) {
        window.clearTimeout(addedTimerRef.current);
      }
      if (plusAddedTimerRef.current !== null) {
        window.clearTimeout(plusAddedTimerRef.current);
      }
      if (swipeAddedTimerRef.current !== null) {
        window.clearTimeout(swipeAddedTimerRef.current);
      }
    };
  }, []);

  const defaultFinish = product.finishes[0];
  const activeFinish = product.finishes[selectedFinishIdx] ?? defaultFinish;
  const popularSize = getMostPopularSize(product);
  const defaultSizeLabel = popularSize?.label ?? product.capacity;
  const standardUnitPrice = getDisplayUnitPrice(product);
  const unitPrice =
    liveInv?.salePriceUsd && liveInv.salePriceUsd > 0
      ? liveInv.salePriceUsd + (popularSize?.priceDelta ?? 0)
      : standardUnitPrice;
  const catMeta = CATEGORY_MAP[product.category];

  const handleSelectFinish = (idx: number) => {
    if (idx === selectedFinishIdx) return;
    setSelectedFinishIdx(idx);
    void bottlePulseControls.start({
      scale: [0.955, 1],
      transition: {
        type: 'spring',
        stiffness: 420,
        damping: 20,
        mass: 0.7,
      },
    });
  };

  const markButtonAdded = () => {
    setJustAdded(true);
    if (addedTimerRef.current !== null) {
      window.clearTimeout(addedTimerRef.current);
    }
    addedTimerRef.current = window.setTimeout(() => {
      setJustAdded(false);
      addedTimerRef.current = null;
    }, 1150);
  };

  const handleQuickAdd = (e: React.MouseEvent<HTMLButtonElement>) => {
    triggerAddToBagHaptic(e.currentTarget);
    onAddToBag({
      product,
      finish: activeFinish,
      sizeLabel: defaultSizeLabel,
      unitPrice,
      qty: 1,
    });
    markButtonAdded();
  };

  const handlePlusQuickAdd = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const btnEl = e.currentTarget;
    triggerAddToBagHaptic(btnEl);
    triggerFlyToBagAnimation(btnEl);
    void bottlePulseControls.start({
      y: [0, -10, 0],
      scale: [1, 1.045, 1],
      transition: {
        type: 'spring',
        stiffness: 420,
        damping: 20,
        mass: 0.68,
      },
    });
    onAddToBag({
      product,
      finish: activeFinish,
      sizeLabel: defaultSizeLabel,
      unitPrice,
      qty: 1,
    });
    markButtonAdded();
    setPlusJustAdded(true);
    if (plusAddedTimerRef.current !== null) {
      window.clearTimeout(plusAddedTimerRef.current);
    }
    plusAddedTimerRef.current = window.setTimeout(() => {
      setPlusJustAdded(false);
      plusAddedTimerRef.current = null;
    }, 1250);
  };

  const commitSwipeUpAdd = () => {
    triggerSwipeUpAddHaptic(
      mediaRef.current,
      bottleLiftRef.current,
      addBtnRef.current
    );
    onAddToBag({
      product,
      finish: defaultFinish,
      sizeLabel: defaultSizeLabel,
      unitPrice,
      qty: 1,
    });
    markButtonAdded();
    setSwipeJustAdded(true);
    if (swipeAddedTimerRef.current !== null) {
      window.clearTimeout(swipeAddedTimerRef.current);
    }
    swipeAddedTimerRef.current = window.setTimeout(() => {
      setSwipeJustAdded(false);
      swipeAddedTimerRef.current = null;
    }, 1300);
  };

  const resetSwipeState = () => {
    gestureRef.current.active = false;
    gestureRef.current.mode = null;
    gestureRef.current.pointerId = null;
    gestureRef.current.armed = false;
    setSwipeOffset(0);
    setSwipeArmed(false);
  };

  const updateSwipeProgress = (dx: number, upwardDy: number) => {
    if (upwardDy > 8 && upwardDy > Math.abs(dx) * 1.2) {
      suppressClickRef.current = true;
      const damped = Math.min(SWIPE_UP_MAX_PULL, upwardDy * 0.78);
      setSwipeOffset(damped);
      const isNowArmed = upwardDy >= SWIPE_UP_THRESHOLD;
      if (isNowArmed && !gestureRef.current.armed) {
        gestureRef.current.armed = true;
        setSwipeArmed(true);
        triggerMicroHapticTick();
      } else if (!isNowArmed && gestureRef.current.armed) {
        gestureRef.current.armed = false;
        setSwipeArmed(false);
      }
      return true;
    }
    if (gestureRef.current.armed) {
      gestureRef.current.armed = false;
      setSwipeArmed(false);
    }
    setSwipeOffset(0);
    return false;
  };

  const handleImagePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    suppressClickRef.current = false;
    gestureRef.current = {
      active: true,
      mode: 'pointer',
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      armed: false,
    };
  };

  const handleImagePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.mode !== 'pointer' || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.startX;
    const upwardDy = g.startY - e.clientY;
    const swiping = updateSwipeProgress(dx, upwardDy);
    if (swiping && !e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors on synthetic events
      }
    }
  };

  const handleImagePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.mode !== 'pointer' || g.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }
    const dx = e.clientX - g.startX;
    const upwardDy = g.startY - e.clientY;
    const elapsed = Math.max(1, performance.now() - g.startTime);
    const velocity = upwardDy / elapsed;
    const shouldAdd =
      e.type === 'pointerup' &&
      upwardDy > Math.abs(dx) * 1.25 &&
      (upwardDy >= SWIPE_UP_THRESHOLD || (upwardDy >= 26 && velocity >= 0.42));

    resetSwipeState();
    if (shouldAdd) {
      suppressClickRef.current = true;
      commitSwipeUpAdd();
    }
  };

  const handleImageTouchStart = (e: React.TouchEvent<HTMLButtonElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    suppressClickRef.current = false;
    gestureRef.current = {
      active: true,
      mode: 'touch',
      pointerId: null,
      startX: t.clientX,
      startY: t.clientY,
      startTime: performance.now(),
      armed: false,
    };
  };

  const handleImageTouchMove = (e: React.TouchEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.mode !== 'touch' || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - g.startX;
    const upwardDy = g.startY - t.clientY;
    updateSwipeProgress(dx, upwardDy);
  };

  const handleImageTouchEnd = (e: React.TouchEvent<HTMLButtonElement>) => {
    const g = gestureRef.current;
    if (!g.active || g.mode !== 'touch') return;
    const t = e.changedTouches[0];
    const dx = t ? t.clientX - g.startX : 0;
    const upwardDy = t ? g.startY - t.clientY : 0;
    const elapsed = Math.max(1, performance.now() - g.startTime);
    const velocity = upwardDy / elapsed;
    const isCrispSwipeUp =
      e.type === 'touchend' &&
      upwardDy > Math.abs(dx) * 1.3 &&
      ((upwardDy >= SWIPE_UP_THRESHOLD && elapsed <= 680) ||
        (upwardDy >= 28 && velocity >= 0.38));

    resetSwipeState();
    if (isCrispSwipeUp) {
      suppressClickRef.current = true;
      commitSwipeUpAdd();
    }
  };

  const handleImageClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onQuickView(product, activeFinish.id);
  };

  const swipeProgress = Math.min(1, swipeOffset / (SWIPE_UP_THRESHOLD * 0.78));
  const isSwipingUp = swipeOffset > 6;

  return (
    <motion.article
      className="product-card"
      custom={index}
      variants={animateOnMount ? MATERIAL_FILTER_CARD_VARIANTS : CARD_VARIANTS}
      initial="hidden"
      {...(animateOnMount
        ? { animate: 'visible' }
        : {
            whileInView: 'visible',
            viewport: { once: true, amount: 0.08 },
          })}
      whileHover="hover"
    >
      <div
        ref={mediaRef}
        className={`product-card-media${isSwipingUp ? ' is-swiping' : ''}${
          swipeArmed ? ' is-swipe-armed' : ''
        }${swipeJustAdded ? ' is-swipe-added' : ''}`}
      >
        <motion.button
          type="button"
          className="product-card-img-btn"
          onClick={handleImageClick}
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={handleImagePointerDown}
          onPointerMove={handleImagePointerMove}
          onPointerUp={handleImagePointerEnd}
          onPointerCancel={handleImagePointerEnd}
          onTouchStart={handleImageTouchStart}
          onTouchMove={handleImageTouchMove}
          onTouchEnd={handleImageTouchEnd}
          onTouchCancel={handleImageTouchEnd}
          aria-label={`View details for ${product.name}, or swipe up on image to quick-add ${defaultFinish.name} ${defaultSizeLabel} to bag`}
          whileTap={isSwipingUp ? undefined : { scale: 0.978 }}
          transition={CONTROL_SPRING}
        >
          <motion.div
            className="product-card-media-inner"
            variants={MEDIA_VARIANTS}
          >
            <div
              ref={bottleLiftRef}
              className="product-card-swipe-lift"
              style={
                isSwipingUp
                  ? {
                      transform: `translate3d(0, ${-Math.round(swipeOffset * 0.34)}px, 0) scale(${(
                        1 +
                        swipeProgress * 0.025
                      ).toFixed(3)})`,
                    }
                  : undefined
              }
            >
              <motion.div
                className="product-card-bottle-wrap"
                animate={bottlePulseControls}
              >
                {!imgError ? (
                  <BottleColorImage
                    src={product.image}
                    alt={`${product.name}, ${product.variety} in ${activeFinish.name}`}
                    finish={activeFinish}
                    loading="lazy"
                    draggable={false}
                    maxDimension={520}
                    className="product-card-img"
                    style={{
                      objectPosition:
                        product.imageFocus === 'left'
                          ? '25% center'
                          : product.imageFocus === 'right'
                            ? '75% center'
                            : 'center center',
                    }}
                    onError={() => setImgError(true)}
                  />
                ) : (
                  <div className="product-img-fallback" aria-hidden="true">
                    <svg
                      width="36"
                      height="36"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                    >
                      <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
                    </svg>
                    <span>{catMeta.shortName}</span>
                  </div>
                )}
              </motion.div>
            </div>
          </motion.div>
          <motion.div
            className="product-card-sheen"
            aria-hidden="true"
            variants={SHEEN_VARIANTS}
          />

          {/* Subtle Swipe-Up Quick-Add Cue & Instant Confirmation Scrim */}
          <div
            className={`product-swipe-cue${isSwipingUp ? ' is-dragging' : ''}${
              swipeArmed ? ' is-armed' : ''
            }${swipeJustAdded ? ' is-confirmed' : ''}`}
            aria-hidden="true"
          >
            <div className="product-swipe-cue-row">
              {swipeJustAdded ? (
                <>
                  <svg
                    className="product-swipe-icon"
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <span>
                    Added · {defaultFinish.name} · {defaultSizeLabel}
                  </span>
                </>
              ) : (
                <>
                  <svg
                    className="product-swipe-icon"
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="18 15 12 9 6 15" />
                  </svg>
                  <span>
                    {swipeArmed
                      ? `Release to add · ${defaultFinish.name} · ${defaultSizeLabel}`
                      : 'Swipe up to quick-add'}
                  </span>
                </>
              )}
            </div>
            <span
              className="product-swipe-progress"
              style={{
                transform: `scaleX(${swipeJustAdded ? 1 : isSwipingUp ? swipeProgress : 0})`,
              }}
            />
          </div>
        </motion.button>

        <div className="product-card-top-left">
          <motion.button
            type="button"
            className={`compare-toggle-btn${isCompared ? ' is-active' : ''}`}
            aria-pressed={isCompared}
            aria-label={
              isCompared
                ? `Remove ${product.name} from comparison`
                : `Compare ${product.name}`
            }
            onClick={() => onToggleCompare(product.id)}
            whileHover={{ scale: 1.04, y: -1 }}
            whileTap={{ scale: 0.92 }}
            transition={CONTROL_SPRING}
          >
            {isCompared ? 'Comparing ✓' : 'Compare'}
          </motion.button>

          {onArPreview && (
            <motion.button
              type="button"
              className="ar-preview-card-btn"
              data-testid={`ar-preview-btn-${product.id}`}
              aria-label={`AR Preview ${product.name} on your desk`}
              title={`Place virtual ${product.name} on your desk in AR`}
              onClick={(e) => {
                e.stopPropagation();
                triggerMicroHapticTick();
                onArPreview(product, activeFinish.id);
              }}
              whileHover={{ scale: 1.04, y: -1 }}
              whileTap={{ scale: 0.92 }}
              transition={CONTROL_SPRING}
            >
              <Box size={13} aria-hidden="true" />
              <span>AR Preview</span>
            </motion.button>
          )}
        </div>

        <motion.button
          type="button"
          className={`wishlist-btn${isSaved ? ' is-saved' : ''}`}
          aria-label={isSaved ? `Remove ${product.name} from saved` : `Save ${product.name}`}
          aria-pressed={isSaved}
          onClick={(e) => {
            triggerHeartBurstAnimation(e.currentTarget, !isSaved);
            onToggleSave(product.id);
          }}
          whileHover={{ scale: 1.1, y: -1 }}
          whileTap={{ scale: 0.84 }}
          transition={CONTROL_SPRING}
        >
          <motion.svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill={isSaved ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            animate={isSaved ? { scale: [1, 1.32, 0.94, 1] } : { scale: 1 }}
            transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
          >
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </motion.svg>
        </motion.button>

        <div className="quick-add-plus-anchor">
          <AnimatePresence>
            {plusJustAdded && (
              <motion.span
                key="plus-burst"
                className="quick-add-burst"
                role="status"
                aria-live="polite"
                initial={{ opacity: 0, y: 8, scale: 0.88 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.92 }}
                transition={{
                  type: 'spring',
                  stiffness: 440,
                  damping: 26,
                  mass: 0.65,
                }}
              >
                Added · {defaultSizeLabel}
              </motion.span>
            )}
          </AnimatePresence>

          <motion.button
            type="button"
            className={`quick-add-plus-btn${plusJustAdded ? ' is-added' : ''}`}
            data-testid={`quick-add-plus-${product.id}`}
            aria-label={`Quick add ${product.name} (${defaultSizeLabel}, most popular size) to bag`}
            title={`Quick add ${defaultSizeLabel} (most popular) to bag`}
            onClick={handlePlusQuickAdd}
            whileHover={{ scale: 1.08, y: -1 }}
            whileTap={{ scale: 0.88 }}
            transition={CONTROL_SPRING}
          >
            <AnimatePresence mode="wait" initial={false}>
              {plusJustAdded ? (
                <motion.span
                  key="check-icon"
                  className="quick-add-plus-icon"
                  initial={{ scale: 0.45, rotate: -45, opacity: 0 }}
                  animate={{ scale: 1, rotate: 0, opacity: 1 }}
                  exit={{ scale: 0.5, rotate: 45, opacity: 0 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Check size={17} strokeWidth={2.5} aria-hidden="true" />
                </motion.span>
              ) : (
                <motion.span
                  key="plus-icon"
                  className="quick-add-plus-icon"
                  initial={{ scale: 0.55, rotate: -90, opacity: 0 }}
                  animate={{ scale: 1, rotate: 0, opacity: 1 }}
                  exit={{ scale: 0.55, rotate: 90, opacity: 0 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Plus size={18} strokeWidth={2.25} aria-hidden="true" />
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        </div>
      </div>

      <div className="product-card-body">
        <div className="product-meta-line">
          <span>{catMeta.shortName}</span>
          <span aria-hidden="true">·</span>
          <span>{product.variety}</span>
          {product.tag && (
            <>
              <span aria-hidden="true">·</span>
              <span className="product-meta-accent">{product.tag}</span>
            </>
          )}
          {isOutOfStock && (
            <span className="stock-pill is-out_of_stock">Out of Stock</span>
          )}
          {isLowStock && (
            <span className="stock-pill is-low_stock">
              Only {liveInv.stockCount} left
            </span>
          )}
        </div>

        <h3 className="product-card-title">
          <button
            type="button"
            className="product-title-link"
            onClick={() => onQuickView(product, activeFinish.id)}
          >
            {product.name}
          </button>
        </h3>

        <p className="product-card-desc">{product.description}</p>

        <div className="product-spec-line">
          <span>{product.capacity}</span>
          <span aria-hidden="true">·</span>
          <span>{product.highlightSpec}</span>
        </div>

        <div className="product-card-row">
          <div className="card-swatch-group">
            <div
              className="card-swatches"
              role="radiogroup"
              aria-label={`6 colour options for ${product.name}`}
            >
              {product.finishes.map((fin, idx) => {
                const isSelected = idx === selectedFinishIdx;
                return (
                  <motion.button
                    key={fin.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={fin.name}
                    title={fin.name}
                    className={`card-swatch-dot${isSelected ? ' is-active' : ''}`}
                    onClick={() => handleSelectFinish(idx)}
                    whileHover={{ scale: 1.15 }}
                    whileTap={{ scale: 0.86 }}
                    transition={CONTROL_SPRING}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId={`card-swatch-ring-${product.id}`}
                        className="card-swatch-ring"
                        transition={SWATCH_RING_SPRING}
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={`card-swatch-fill${fin.isTransparent ? ' swatch-transparent' : ''}`}
                      style={
                        fin.isTransparent
                          ? undefined
                          : { backgroundColor: fin.hex }
                      }
                    />
                  </motion.button>
                );
              })}
            </div>
            <div className="card-active-color-wrap">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={activeFinish.id}
                  className="card-active-color"
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -5 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                >
                  {activeFinish.name}
                </motion.span>
              </AnimatePresence>
            </div>
          </div>
        </div>

        <div className="product-card-footer product-card-footer--with-trust">
          <div className="product-price-trust-row">
            <div className="product-price-group tabular-nums">
              <span className="product-price">{formatPrice(unitPrice)}</span>
              {unitPrice < standardUnitPrice && (
                <span className="product-price-strike">
                  {formatPrice(standardUnitPrice)}
                </span>
              )}
            </div>

            <div
              className="product-trust-cluster"
              data-testid={`product-trust-${product.id}`}
            >
              <div
                className="product-stars-inline"
                aria-label={`Rated ${product.rating.toFixed(1)} out of 5 from ${product.reviews} verified buyer reviews`}
              >
                <span className="product-stars-icons" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((starIdx) => {
                    const filled = product.rating >= starIdx - 0.25;
                    return (
                      <Star
                        key={starIdx}
                        size={12}
                        strokeWidth={2}
                        className={`product-star-svg${filled ? ' is-filled' : ''}`}
                      />
                    );
                  })}
                </span>
                <span className="product-stars-score tabular-nums">
                  {product.rating.toFixed(1)}
                </span>
                <span className="rating-count tabular-nums">
                  ({product.reviews})
                </span>
              </div>

              <span
                className="verified-buyer-badge"
                title="Ratings verified from confirmed Waterholic purchases"
              >
                <BadgeCheck size={12} strokeWidth={2.3} aria-hidden="true" />
                <span>Verified Buyer</span>
              </span>
            </div>
          </div>

          <div className="product-card-actions">
            <motion.button
              type="button"
              className="btn-card-secondary"
              onClick={() => onQuickView(product, activeFinish.id)}
              whileHover={{ y: -1.5, scale: 1.02 }}
              whileTap={{ scale: 0.94 }}
              transition={CONTROL_SPRING}
            >
              Details
            </motion.button>
            <button
              ref={addBtnRef}
              type="button"
              className={`btn-card-primary${justAdded ? ' is-added' : ''}`}
              onClick={
                isOutOfStock
                  ? () => onQuickView(product, activeFinish.id)
                  : handleQuickAdd
              }
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={isOutOfStock ? 'notify' : justAdded ? 'added' : 'add'}
                  className="btn-card-label"
                  initial={{ opacity: 0, y: 7 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -7 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                >
                  {isOutOfStock
                    ? 'Notify Me'
                    : justAdded
                      ? 'Added ✓'
                      : 'Add to Bag'}
                </motion.span>
              </AnimatePresence>
            </button>
          </div>
        </div>
      </div>
    </motion.article>
  );
}

export function CatalogSection({
  selectedCategory,
  onSelectCategory,
  searchQuery,
  onSearchChange,
  searchInputRef,
  savedIds,
  onToggleSave,
  showSavedOnly,
  onToggleSavedOnly,
  compareIds,
  onToggleCompare,
  recentlyViewed,
  onQuickView,
  onAddToBag,
  isLoading = false,
  hydrationConsumedMl = 750,
  hydrationGoalMl = 2500,
  onLogWater,
  onOpenHydrationDrawer,
  onOpenArScanner,
  onArPreviewProduct,
}: CatalogSectionProps) {
  const { inventoryMap } = useAuth();
  const { formatPrice } = useCurrency();
  const [selectedVariety, setSelectedVariety] = useState<string>('all');
  const [selectedMaterial, setSelectedMaterial] = useState<string>('all');
  const [priceRange, setPriceRange] = useState<PriceRange>('all');
  const [sortBy, setSortBy] = useState<SortKey>('featured');
  const [pageSize, setPageSize] = useState<number>(12);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [initialHydrating, setInitialHydrating] = useState<boolean>(true);
  const [transitionLoading, setTransitionLoading] = useState<boolean>(false);
  const [quickLogSignal, setQuickLogSignal] = useState<number>(0);
  const [recentQuickLogMl, setRecentQuickLogMl] = useState<number | null>(null);
  const [hydrationDockMinimized, setHydrationDockMinimized] =
    useState<boolean>(false);
  const [materialQuickOpen, setMaterialQuickOpen] = useState<boolean>(false);
  const [materialSearchQuery, setMaterialSearchQuery] = useState<string>('');
  const materialSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [materialChangeCount, setMaterialChangeCount] = useState<number>(0);
  const [badgePulseKey, setBadgePulseKey] = useState<number>(0);
  const [presetGlowKey, setPresetGlowKey] = useState<number>(0);
  const [selectedTagFilter, setSelectedTagFilter] =
    useState<ProductTagFilterId | null>(null);
  const [sizeGuideOpen, setSizeGuideOpen] = useState<boolean>(false);
  const [savedFilterPresets, setSavedFilterPresets] = useState<
    Array<{
      id: string;
      name: string;
      category: CategoryId | 'all';
      material: string;
      tag: ProductTagFilterId | null;
      priceRange: PriceRange;
    }>
  >(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem('wh_saved_filter_presets_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
    } catch {
      return [];
    }
  });
  const [stockTooltipOpen, setStockTooltipOpen] = useState<boolean>(false);
  const [tooltipSoundProfile, setTooltipSoundProfile] =
    useState<MaterialSoundProfile>(() => {
      if (typeof window === 'undefined') return 'chime';
      try {
        const raw = window.localStorage.getItem('wh_material_badge_sound_v1');
        if (raw === 'click') return 'click';
        if (raw === 'off' || raw === 'silent') return 'silent';
        return 'chime';
      } catch {
        return 'chime';
      }
    });
  const [tooltipChiming, setTooltipChiming] = useState<boolean>(false);
  const [liveFreqLabel, setLiveFreqLabel] = useState<string | null>(null);
  const stockTooltipTimerRef = useRef<number | null>(null);
  const chimeAnimTimerRef = useRef<number | null>(null);
  const materialAudioCtxRef = useRef<AudioContext | null>(null);
  const materialAnalyserRef = useRef<AnalyserNode | null>(null);
  const wavePathRef = useRef<SVGPathElement | null>(null);
  const waveRafRef = useRef<number | null>(null);
  const lastChimeAtRef = useRef<number>(0);
  const prevTooltipStockSigRef = useRef<string | null>(null);
  const prevMaterialRef = useRef<string>(selectedMaterial);
  const prevPresetSigRef = useRef<string>(`${selectedCategory}|${selectedMaterial}|none`);
  const materialQuickRef = useRef<HTMLDivElement | null>(null);
  const quickLogTimerRef = useRef<number | null>(null);
  const didMountFiltersRef = useRef<boolean>(false);
  const prevLoadingStateRef = useRef<boolean>(isLoading || initialHydrating || transitionLoading);
  const prevBadgeCountSigRef = useRef<string | null>(null);
  const gridTopRef = useRef<HTMLDivElement | null>(null);

  const playMaterialTooltipChime = useCallback(
    (force = false, profileOverride?: MaterialSoundProfile) => {
      const activeProfile = profileOverride ?? tooltipSoundProfile;
      if (activeProfile === 'silent') return;
      if (typeof window === 'undefined') return;

      const nowMs = performance.now();
      if (!force && nowMs - lastChimeAtRef.current < 180) return;
      lastChimeAtRef.current = nowMs;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return;

        let ctx = materialAudioCtxRef.current;
        if (!ctx || ctx.state === 'closed') {
          ctx = new AudioCtx();
          materialAudioCtxRef.current = ctx;
        }
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        if (ctx.state !== 'running' && !force) return;

        const t0 = ctx.currentTime;
        let analyser = materialAnalyserRef.current;
        if (!analyser || analyser.context !== ctx) {
          analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          analyser.smoothingTimeConstant = 0.62;
          analyser.connect(ctx.destination);
          materialAnalyserRef.current = analyser;
        }

        if (activeProfile === 'click') {
          // Crisp alpine stone/ice click (short percussive triangle snap + dry tick)
          const body = ctx.createOscillator();
          const tick = ctx.createOscillator();
          const bodyGain = ctx.createGain();
          const tickGain = ctx.createGain();

          body.type = 'triangle';
          body.frequency.setValueAtTime(1760, t0);
          body.frequency.exponentialRampToValueAtTime(420, t0 + 0.024);

          tick.type = 'sine';
          tick.frequency.setValueAtTime(2800, t0);
          tick.frequency.exponentialRampToValueAtTime(980, t0 + 0.012);

          bodyGain.gain.setValueAtTime(0.0001, t0);
          bodyGain.gain.exponentialRampToValueAtTime(0.048, t0 + 0.002);
          bodyGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.032);

          tickGain.gain.setValueAtTime(0.0001, t0);
          tickGain.gain.exponentialRampToValueAtTime(0.022, t0 + 0.0015);
          tickGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.016);

          body.connect(bodyGain);
          tick.connect(tickGain);
          bodyGain.connect(analyser);
          tickGain.connect(analyser);

          body.start(t0);
          tick.start(t0);
          body.stop(t0 + 0.038);
          tick.stop(t0 + 0.02);
        } else {
          // Subtle crystalline water-glass chime (B5 -> E6 lift)
          const osc = ctx.createOscillator();
          const overtone = ctx.createOscillator();
          const gain = ctx.createGain();
          const overtoneGain = ctx.createGain();

          osc.type = 'sine';
          osc.frequency.setValueAtTime(987.77, t0);
          osc.frequency.exponentialRampToValueAtTime(1318.51, t0 + 0.085);

          overtone.type = 'triangle';
          overtone.frequency.setValueAtTime(1975.53, t0);
          overtone.frequency.exponentialRampToValueAtTime(2637.02, t0 + 0.07);

          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.exponentialRampToValueAtTime(0.032, t0 + 0.008);
          gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);

          overtoneGain.gain.setValueAtTime(0.0001, t0);
          overtoneGain.gain.exponentialRampToValueAtTime(0.009, t0 + 0.006);
          overtoneGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);

          osc.connect(gain);
          overtone.connect(overtoneGain);
          overtoneGain.connect(gain);
          gain.connect(analyser);

          osc.start(t0);
          overtone.start(t0);
          osc.stop(t0 + 0.16);
          overtone.stop(t0 + 0.11);
        }

        const durationMs = activeProfile === 'click' ? 280 : 380;
        setLiveFreqLabel(
          activeProfile === 'click' ? '2.80 kHz' : '1.32 kHz'
        );

        // Drive live SVG waveform directly from AnalyserNode samples
        if (waveRafRef.current !== null) {
          window.cancelAnimationFrame(waveRafRef.current);
          waveRafRef.current = null;
        }
        const timeData = new Uint8Array(analyser.fftSize);
        const startTime = performance.now();
        const renderWaveFrame = (now: number) => {
          const elapsed = now - startTime;
          const progress = Math.min(1, elapsed / durationMs);
          if (wavePathRef.current && analyser) {
            analyser.getByteTimeDomainData(timeData);
            const width = 42;
            const midY = 9;
            const env = Math.sin((1 - progress) * Math.PI * 0.5);
            const pts: string[] = [];
            for (let i = 0; i < timeData.length; i += 1) {
              const x = 1 + (i / (timeData.length - 1)) * width;
              const rawSample = (timeData[i] - 128) / 128;
              // Amplify subtle gain samples while blending with profile harmonic shape
              const fallbackOsc =
                activeProfile === 'click'
                  ? Math.sin(i * 1.45 + elapsed * 0.065) *
                    Math.exp(-Math.abs(i - timeData.length * 0.48) / 4.5)
                  : Math.sin(i * 0.52 + elapsed * 0.032) *
                    Math.sin((i / (timeData.length - 1)) * Math.PI);
              const blended = rawSample * 16 * env + fallbackOsc * 0.85 * env;
              const y = Math.max(1.5, Math.min(16.5, midY + blended * 6.5));
              pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`);
            }
            wavePathRef.current.setAttribute('d', pts.join(' '));
          }

          if (progress < 1) {
            waveRafRef.current = window.requestAnimationFrame(renderWaveFrame);
          } else {
            waveRafRef.current = null;
            if (wavePathRef.current) {
              wavePathRef.current.setAttribute(
                'd',
                getIdleWavePath(activeProfile)
              );
            }
          }
        };
        waveRafRef.current = window.requestAnimationFrame(renderWaveFrame);

        setTooltipChiming(true);
        if (chimeAnimTimerRef.current !== null) {
          window.clearTimeout(chimeAnimTimerRef.current);
        }
        chimeAnimTimerRef.current = window.setTimeout(() => {
          setTooltipChiming(false);
          setLiveFreqLabel(null);
          chimeAnimTimerRef.current = null;
        }, durationMs);
      } catch {
        // Ignore audio errors on restricted environments
      }
    },
    [tooltipSoundProfile]
  );

  // Trigger a smooth staggered fade + scale wave whenever the material filter changes
  useEffect(() => {
    if (prevMaterialRef.current === selectedMaterial) return;
    prevMaterialRef.current = selectedMaterial;
    setMaterialChangeCount((n) => n + 1);
  }, [selectedMaterial]);

  // Trigger a subtle perimeter breathing glow around #material-filter-dropdown when a preset changes
  useEffect(() => {
    const nextSig = `${selectedCategory}|${selectedMaterial}|${selectedTagFilter ?? 'none'}`;
    if (prevPresetSigRef.current === nextSig) return;
    prevPresetSigRef.current = nextSig;
    setPresetGlowKey((n) => n + 1);
  }, [selectedCategory, selectedMaterial, selectedTagFilter]);

  // Close material quick-filter dropdown on outside click or Escape key
  useEffect(() => {
    if (!materialQuickOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        materialQuickRef.current &&
        !materialQuickRef.current.contains(e.target as Node)
      ) {
        setMaterialQuickOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMaterialQuickOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    const focusTimer = window.setTimeout(() => {
      materialSearchInputRef.current?.focus();
    }, 30);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [materialQuickOpen]);

  useEffect(() => {
    return () => {
      if (quickLogTimerRef.current !== null) {
        window.clearTimeout(quickLogTimerRef.current);
      }
      if (stockTooltipTimerRef.current !== null) {
        window.clearTimeout(stockTooltipTimerRef.current);
      }
      if (chimeAnimTimerRef.current !== null) {
        window.clearTimeout(chimeAnimTimerRef.current);
      }
      if (waveRafRef.current !== null) {
        window.cancelAnimationFrame(waveRafRef.current);
      }
      if (materialAudioCtxRef.current && materialAudioCtxRef.current.state !== 'closed') {
        void materialAudioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  // Keep resting SVG wave shape synced whenever sound profile switches
  useEffect(() => {
    if (waveRafRef.current !== null) {
      window.cancelAnimationFrame(waveRafRef.current);
      waveRafRef.current = null;
    }
    if (wavePathRef.current) {
      wavePathRef.current.setAttribute('d', getIdleWavePath(tooltipSoundProfile));
    }
    if (tooltipSoundProfile === 'silent') {
      setLiveFreqLabel(null);
      setTooltipChiming(false);
    }
  }, [tooltipSoundProfile]);

  const handleQuickLogIntake = (label: string, ml: number) => {
    if (!onLogWater) return;
    triggerMicroHapticTick();
    onLogWater(label, ml);
    setQuickLogSignal((n) => n + 1);
    setRecentQuickLogMl(ml);
    if (quickLogTimerRef.current !== null) {
      window.clearTimeout(quickLogTimerRef.current);
    }
    quickLogTimerRef.current = window.setTimeout(() => {
      setRecentQuickLogMl(null);
      quickLogTimerRef.current = null;
    }, 1450);
  };

  // Initial catalog fetch shimmer on first load for smooth perceived performance
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setInitialHydrating(false);
    }, 520);
    return () => window.clearTimeout(timer);
  }, []);

  // Crisp micro-shimmer on category, filter, sort, or page transitions (never blocks live search typing)
  useEffect(() => {
    if (!didMountFiltersRef.current) {
      didMountFiltersRef.current = true;
      return;
    }
    setTransitionLoading(true);
    const timer = window.setTimeout(() => {
      setTransitionLoading(false);
    }, 230);
    return () => window.clearTimeout(timer);
  }, [
    selectedCategory,
    selectedVariety,
    priceRange,
    sortBy,
    currentPage,
    pageSize,
    showSavedOnly,
  ]);

  // Category counts across all 105 products
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: PRODUCTS.length };
    for (const p of PRODUCTS) {
      counts[p.category] = (counts[p.category] ?? 0) + 1;
    }
    return counts;
  }, []);

  // Available varieties dynamically adapt to active category
  const availableVarieties = useMemo(() => {
    const pool =
      selectedCategory === 'all'
        ? PRODUCTS
        : PRODUCTS.filter((p) => p.category === selectedCategory);
    return Array.from(new Set(pool.map((p) => p.variety))).sort();
  }, [selectedCategory]);

  // Reset variety if it does not exist in newly selected category
  useEffect(() => {
    if (
      selectedVariety !== 'all' &&
      !availableVarieties.includes(selectedVariety)
    ) {
      setSelectedVariety('all');
    }
  }, [availableVarieties, selectedVariety]);

  // Live product counts for the quick category pill row inside #material-filter-dropdown
  const quickCategoryCounts = useMemo<Record<QuickFilterCategoryId, number>>(
    () => ({
      all: PRODUCTS.length,
      thermal: PRODUCTS.filter((p) => p.category === 'tumblers').length,
      glass: PRODUCTS.filter((p) => p.material === 'Borosilicate Glass').length,
      bottle: PRODUCTS.filter((p) => p.category === 'bottles').length,
    }),
    []
  );

  const activeQuickCategory = useMemo<QuickFilterCategoryId>(() => {
    if (selectedCategory === 'tumblers' && selectedMaterial === 'all') {
      return 'thermal';
    }
    if (selectedMaterial === 'Borosilicate Glass' && selectedCategory === 'all') {
      return 'glass';
    }
    if (selectedCategory === 'bottles' && selectedMaterial === 'all') {
      return 'bottle';
    }
    return 'all';
  }, [selectedCategory, selectedMaterial]);

  // Live product counts per material inside the active category / search / price pool
  const materialCounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const counts: Record<string, number> = { all: 0 };
    for (const m of MATERIALS_LIST) {
      counts[m] = 0;
    }
    for (const p of PRODUCTS) {
      if (showSavedOnly && !savedIds.has(p.id)) continue;
      if (selectedCategory !== 'all' && p.category !== selectedCategory) continue;
      if (selectedVariety !== 'all' && p.variety !== selectedVariety) continue;
      if (priceRange === 'under8' && p.price >= 8) continue;
      if (priceRange === '8to14' && (p.price < 8 || p.price > 14)) continue;
      if (priceRange === '14to24' && (p.price < 14 || p.price > 24)) continue;
      if (priceRange === 'over24' && p.price <= 24) continue;
      if (q) {
        const catName = CATEGORY_MAP[p.category].name.toLowerCase();
        const finishNames = p.finishes.map((f) => f.name).join(' ');
        const haystack =
          `${p.name} ${p.variety} ${p.material} ${p.capacity} ${p.highlightSpec} ${p.description} ${catName} ${p.sku} ${finishNames}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      counts.all += 1;
      counts[p.material] = (counts[p.material] ?? 0) + 1;
    }
    return counts;
  }, [searchQuery, showSavedOnly, savedIds, selectedCategory, selectedVariety, priceRange]);

  const totalMaterialCounts = useMemo(() => {
    const counts: Record<string, number> = { all: PRODUCTS.length };
    for (const p of PRODUCTS) {
      counts[p.material] = (counts[p.material] ?? 0) + 1;
    }
    return counts;
  }, []);

  // Exact live stock-level breakdown per material category (using Firestore inventory overrides when set)
  const materialStockBreakdown = useMemo(() => {
    interface StockBucket {
      total: number;
      inStock: number;
      lowStock: number;
      outOfStock: number;
      trackedUnits: number;
      hasTrackedUnits: boolean;
    }
    const makeBucket = (): StockBucket => ({
      total: 0,
      inStock: 0,
      lowStock: 0,
      outOfStock: 0,
      trackedUnits: 0,
      hasTrackedUnits: false,
    });
    const map: Record<string, StockBucket> = { all: makeBucket() };
    for (const m of MATERIALS_LIST) {
      map[m] = makeBucket();
    }

    const q = searchQuery.trim().toLowerCase();
    for (const p of PRODUCTS) {
      if (showSavedOnly && !savedIds.has(p.id)) continue;
      if (selectedCategory !== 'all' && p.category !== selectedCategory) continue;
      if (selectedVariety !== 'all' && p.variety !== selectedVariety) continue;
      if (priceRange === 'under8' && p.price >= 8) continue;
      if (priceRange === '8to14' && (p.price < 8 || p.price > 14)) continue;
      if (priceRange === '14to24' && (p.price < 14 || p.price > 24)) continue;
      if (priceRange === 'over24' && p.price <= 24) continue;
      if (q) {
        const catName = CATEGORY_MAP[p.category].name.toLowerCase();
        const finishNames = p.finishes.map((f) => f.name).join(' ');
        const haystack =
          `${p.name} ${p.variety} ${p.material} ${p.capacity} ${p.highlightSpec} ${p.description} ${catName} ${p.sku} ${finishNames}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }

      const inv = inventoryMap[p.id];
      const status = inv?.stockStatus ?? 'in_stock';
      const targets = [map.all, map[p.material] ?? (map[p.material] = makeBucket())];
      for (const bucket of targets) {
        bucket.total += 1;
        if (status === 'out_of_stock') {
          bucket.outOfStock += 1;
        } else if (status === 'low_stock') {
          bucket.lowStock += 1;
        } else {
          bucket.inStock += 1;
        }
        if (typeof inv?.stockCount === 'number') {
          bucket.trackedUnits += inv.stockCount;
          bucket.hasTrackedUnits = true;
        }
      }
    }
    return map;
  }, [
    searchQuery,
    showSavedOnly,
    savedIds,
    selectedCategory,
    selectedVariety,
    priceRange,
    inventoryMap,
  ]);

  // Pulse material badge counts whenever filter updates, counts change, or products finish loading
  const anyCatalogLoading = isLoading || initialHydrating || transitionLoading;
  const badgeCountSignature = `${selectedMaterial}|${materialCounts.all}|${PRODUCTS.length}|${MATERIALS_LIST.map((m) => materialCounts[m] ?? 0).join(',')}`;
  useEffect(() => {
    const finishedLoading = prevLoadingStateRef.current && !anyCatalogLoading;
    prevLoadingStateRef.current = anyCatalogLoading;

    if (prevBadgeCountSigRef.current === null) {
      prevBadgeCountSigRef.current = badgeCountSignature;
      if (finishedLoading) {
        setBadgePulseKey((k) => k + 1);
      }
      return;
    }

    const sigChanged = prevBadgeCountSigRef.current !== badgeCountSignature;
    prevBadgeCountSigRef.current = badgeCountSignature;

    if (sigChanged || finishedLoading) {
      setBadgePulseKey((k) => k + 1);
    }
  }, [badgeCountSignature, anyCatalogLoading]);

  // Play a subtle Web Audio chime whenever the stock-level tooltip recalculates or updates
  const tooltipStockSignature = `${selectedMaterial}|${MATERIALS_LIST.map((m) => {
    const b = materialStockBreakdown[m];
    return b
      ? `${b.total}:${b.inStock}:${b.lowStock}:${b.outOfStock}:${b.trackedUnits}`
      : '0';
  }).join('|')}`;
  useEffect(() => {
    if (prevTooltipStockSigRef.current === null) {
      prevTooltipStockSigRef.current = tooltipStockSignature;
      return;
    }
    if (prevTooltipStockSigRef.current !== tooltipStockSignature) {
      prevTooltipStockSigRef.current = tooltipStockSignature;
      playMaterialTooltipChime();
    }
  }, [tooltipStockSignature, playMaterialTooltipChime]);

  // Filtered and sorted catalog
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = PRODUCTS.filter((p) => {
      if (showSavedOnly && !savedIds.has(p.id)) return false;
      if (selectedCategory !== 'all' && p.category !== selectedCategory) {
        return false;
      }
      if (selectedVariety !== 'all' && p.variety !== selectedVariety) {
        return false;
      }
      if (selectedMaterial !== 'all' && p.material !== selectedMaterial) {
        return false;
      }
      if (selectedTagFilter && !productMatchesTag(p, selectedTagFilter)) {
        return false;
      }
      if (priceRange === 'under8' && p.price >= 8) return false;
      if (priceRange === '8to14' && (p.price < 8 || p.price > 14)) return false;
      if (priceRange === '14to24' && (p.price < 14 || p.price > 24)) return false;
      if (priceRange === 'over24' && p.price <= 24) return false;

      if (q) {
        const catName = CATEGORY_MAP[p.category].name.toLowerCase();
        const finishNames = p.finishes.map((f) => f.name).join(' ');
        const haystack =
          `${p.name} ${p.variety} ${p.material} ${p.capacity} ${p.highlightSpec} ${p.description} ${catName} ${p.sku} ${finishNames}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    const effectivePrice = (product: Product) =>
      getDisplayUnitPrice(product, inventoryMap[product.id]?.salePriceUsd);

    switch (sortBy) {
      case 'newest':
        sorted.sort(
          (a, b) =>
            getNewestArrivalScore(b) - getNewestArrivalScore(a) ||
            b.rating - a.rating
        );
        break;
      case 'popularity':
        sorted.sort(
          (a, b) =>
            getPopularityScore(b) - getPopularityScore(a) ||
            b.reviews - a.reviews ||
            b.rating - a.rating ||
            effectivePrice(a) - effectivePrice(b)
        );
        break;
      case 'price-asc':
        sorted.sort(
          (a, b) =>
            effectivePrice(a) - effectivePrice(b) ||
            getPopularityScore(b) - getPopularityScore(a)
        );
        break;
      case 'price-desc':
        sorted.sort(
          (a, b) =>
            effectivePrice(b) - effectivePrice(a) ||
            getPopularityScore(b) - getPopularityScore(a)
        );
        break;
      case 'rating':
        sorted.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews);
        break;
      case 'name':
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'featured':
      default:
        sorted.sort((a, b) => {
          const fa = a.featured ? 1 : 0;
          const fb = b.featured ? 1 : 0;
          if (fb !== fa) return fb - fa;
          return getPopularityScore(b) - getPopularityScore(a);
        });
        break;
    }
    return sorted;
  }, [
    searchQuery,
    selectedCategory,
    selectedVariety,
    selectedMaterial,
    selectedTagFilter,
    priceRange,
    sortBy,
    showSavedOnly,
    savedIds,
    inventoryMap,
  ]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchQuery,
    selectedCategory,
    selectedVariety,
    selectedMaterial,
    selectedTagFilter,
    priceRange,
    sortBy,
    pageSize,
    showSavedOnly,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const visibleProducts = filteredProducts.slice(startIdx, startIdx + pageSize);

  const hasActiveFilters =
    selectedCategory !== 'all' ||
    selectedVariety !== 'all' ||
    selectedMaterial !== 'all' ||
    selectedTagFilter !== null ||
    priceRange !== 'all' ||
    sortBy !== 'featured' ||
    searchQuery.trim().length > 0 ||
    showSavedOnly;

  const resetAllFilters = () => {
    onSelectCategory('all');
    setSelectedVariety('all');
    setSelectedMaterial('all');
    setSelectedTagFilter(null);
    setPriceRange('all');
    onSearchChange('');
    onToggleSavedOnly(false);
    setSortBy('featured');
  };

  const goToPage = (page: number) => {
    setCurrentPage(page);
    gridTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const activeCategoryMeta =
    selectedCategory === 'all' ? null : CATEGORY_MAP[selectedCategory];

  return (
    <section id="catalog" className="catalog-section" aria-label="Waterholic Product Catalog">
      <div className="container">
        <div className="catalog-header">
          <div className="catalog-heading-group">
            <h2 className="section-title">
              {activeCategoryMeta
                ? activeCategoryMeta.name
                : 'The Waterholic Collection'}
            </h2>
            <p className="catalog-sub">
              {activeCategoryMeta
                ? activeCategoryMeta.tagline
                : `Explore ${PRODUCTS.length} water-focused essentials across ${CATEGORIES.length} specialized categories, from vacuum alpine flasks to UV-C purifiers, mineral springs, and precision iceware.`}
            </p>
          </div>
          <div className="catalog-header-right">
            {onOpenArScanner && (
              <button
                type="button"
                className="btn btn-ghost catalog-ar-scan-btn"
                data-testid="catalog-ar-scan-btn"
                onClick={onOpenArScanner}
                title="Scan your existing bottle with your camera to find a matching Waterholic product"
              >
                <ScanLine size={15} aria-hidden="true" />
                <span>Scan My Bottle (AR)</span>
              </button>
            )}
            <div className="catalog-summary-stat tabular-nums">
              <span>{PRODUCTS.length} Products</span>
              <span aria-hidden="true">·</span>
              <span>{CATEGORIES.length} Categories</span>
              <span aria-hidden="true">·</span>
              <span>Free Shipping {formatPrice(18)}+</span>
            </div>
          </div>
        </div>

        {/* Category Quick-Select Strip */}
        <div
          id="categories"
          className="category-strip"
          role="tablist"
          aria-label="Filter by product category"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'all' && !showSavedOnly}
            className={`category-tab${selectedCategory === 'all' && !showSavedOnly ? ' is-active' : ''}`}
            onClick={() => {
              onToggleSavedOnly(false);
              onSelectCategory('all');
            }}
          >
            <span>All Products</span>
            <span className="category-tab-count tabular-nums">
              {categoryCounts.all}
            </span>
          </button>

          {CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.id && !showSavedOnly;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`category-tab${active ? ' is-active' : ''}`}
                onClick={() => {
                  onToggleSavedOnly(false);
                  onSelectCategory(cat.id);
                }}
              >
                <span>{cat.shortName}</span>
                <span className="category-tab-count tabular-nums">
                  {categoryCounts[cat.id] ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        {/* Discovery & Filter Toolbar */}
        <div className="catalog-toolbar" ref={gridTopRef}>
          <div className="catalog-search-wrap">
            <svg
              className="catalog-search-icon"
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              ref={searchInputRef}
              type="search"
              className="catalog-search-input"
              placeholder="Search pink premium bottle, UV-C filters, sparkling water, tumblers, ice molds..."
              aria-label="Search Waterholic catalog"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear-btn"
                aria-label="Clear search"
                onClick={() => onSearchChange('')}
              >
                ×
              </button>
            )}
          </div>

          <div className="catalog-controls-row">
            <label className="filter-select-wrap" htmlFor="catalog-variety-select">
              <span className="filter-label">Variety</span>
              <span className="filter-select-shell">
                <select
                  id="catalog-variety-select"
                  className="filter-select"
                  aria-label="Filter by variety"
                  value={selectedVariety}
                  onChange={(e) => setSelectedVariety(e.target.value)}
                >
                  <option value="all">All Varieties</option>
                  {availableVarieties.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={15}
                  strokeWidth={2}
                  className="filter-select-chevron"
                  aria-hidden="true"
                />
              </span>
            </label>

            <label className="filter-select-wrap" htmlFor="catalog-material-select">
              <span className="filter-label">Material</span>
              <span className="filter-select-shell">
                <select
                  id="catalog-material-select"
                  className="filter-select"
                  aria-label="Filter by material"
                  value={selectedMaterial}
                  onChange={(e) => setSelectedMaterial(e.target.value)}
                >
                  <option value="all">All Materials</option>
                  {MATERIALS_LIST.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={15}
                  strokeWidth={2}
                  className="filter-select-chevron"
                  aria-hidden="true"
                />
              </span>
            </label>

            <label className="filter-select-wrap" htmlFor="catalog-price-select">
              <span className="filter-label">Price</span>
              <span className="filter-select-shell">
                <select
                  id="catalog-price-select"
                  className="filter-select"
                  aria-label="Filter by price range"
                  value={priceRange}
                  onChange={(e) => setPriceRange(e.target.value as PriceRange)}
                >
                  <option value="all">Any Price</option>
                  <option value="under8">Under {formatPrice(8)}</option>
                  <option value="8to14">{formatPrice(8)} – {formatPrice(14)}</option>
                  <option value="14to24">{formatPrice(14)} – {formatPrice(24)}</option>
                  <option value="over24">{formatPrice(24)}+</option>
                </select>
                <ChevronDown
                  size={15}
                  strokeWidth={2}
                  className="filter-select-chevron"
                  aria-hidden="true"
                />
              </span>
            </label>

            <label
              className="filter-select-wrap filter-select-wrap--sort"
              htmlFor="catalog-sort-select"
            >
              <span className="filter-label">Sort by</span>
              <span className="filter-select-shell">
                <ArrowUpDown
                  size={14}
                  strokeWidth={2}
                  className="filter-select-icon-left"
                  aria-hidden="true"
                />
                <select
                  id="catalog-sort-select"
                  data-testid="catalog-sort-select"
                  className={`filter-select filter-select--with-icon${
                    sortBy !== 'featured' ? ' is-active-sort' : ''
                  }`}
                  aria-label="Sort products by price, newest arrivals, or popularity"
                  value={sortBy}
                  onChange={(e) => {
                    triggerMicroHapticTick();
                    setSortBy(e.target.value as SortKey);
                  }}
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={15}
                  strokeWidth={2}
                  className="filter-select-chevron"
                  aria-hidden="true"
                />
              </span>
            </label>

            <button
              type="button"
              className={`saved-filter-btn${showSavedOnly ? ' is-active' : ''}`}
              aria-pressed={showSavedOnly}
              onClick={() => onToggleSavedOnly(!showSavedOnly)}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill={showSavedOnly ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
              </svg>
              <span>Saved</span>
              <span className="tabular-nums">({savedIds.size})</span>
            </button>
          </div>
        </div>

        {/* Status Bar: Results Count + Page Size + Reset */}
        <div className="catalog-status-bar">
          <div className="catalog-result-count tabular-nums">
            {filteredProducts.length === 0 ? (
              <span>No matching products found</span>
            ) : (
              <span>
                Showing {startIdx + 1}–
                {Math.min(startIdx + pageSize, filteredProducts.length)} of{' '}
                {filteredProducts.length} products
                {sortBy !== 'featured' ? ` · Sorted by ${SORT_LABELS[sortBy]}` : ''}
              </span>
            )}
            {hasActiveFilters && (
              <button
                type="button"
                className="reset-filters-link"
                onClick={resetAllFilters}
              >
                Reset filters
              </button>
            )}
          </div>

          <div className="page-size-controls" role="group" aria-label="Products per page">
            <span className="page-size-label">Show</span>
            {[12, 24, PRODUCTS.length].map((count) => {
              const label = count === PRODUCTS.length ? 'All' : String(count);
              const isActive = pageSize === count;
              return (
                <button
                  key={count}
                  type="button"
                  className={`page-size-btn${isActive ? ' is-active' : ''}`}
                  onClick={() => setPageSize(count)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Recently Viewed Shelf (shown once user explores products) */}
        {recentlyViewed.length > 0 && (
          <div className="recently-viewed-strip" aria-label="Recently viewed products">
            <span className="recently-viewed-label">Recently Viewed</span>
            <div className="recently-viewed-row">
              {recentlyViewed.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="recent-chip"
                  onClick={() => onQuickView(item)}
                >
                  <img
                    src={item.image}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className="recent-chip-img"
                  />
                  <span className="recent-chip-info">
                    <span className="recent-chip-name">{item.name}</span>
                    <span className="recent-chip-price tabular-nums">
                      {formatPrice(item.price)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Material Quick-Filter Dropdown Directly Above the Catalog Grid */}
        <div
          className="catalog-material-quick-bar"
          data-testid="catalog-material-quick-bar"
        >
          <div
            id="material-filter-dropdown"
            className={`catalog-material-quick-wrap${materialQuickOpen ? ' is-expanded' : ''}${selectedMaterial !== 'all' || selectedCategory !== 'all' ? ' has-active-preset' : ''}`}
            data-expanded={materialQuickOpen}
            data-preset-glow-count={presetGlowKey}
            style={
              {
                '--dropdown-glow-color':
                  selectedMaterial !== 'all'
                    ? MATERIAL_DOT_COLORS[selectedMaterial] ?? '#0284c7'
                    : selectedCategory === 'tumblers'
                      ? '#f97316'
                      : selectedCategory === 'bottles'
                        ? '#14b8a6'
                        : '#0284c7',
              } as React.CSSProperties
            }
            ref={materialQuickRef}
          >
            {presetGlowKey > 0 && (
              <span
                key={presetGlowKey}
                className="catalog-material-glow-ring"
                data-testid="material-dropdown-glow-ring"
                aria-hidden="true"
              />
            )}

            {/* Always-visible live search input at the top of #material-filter-dropdown */}
            {(() => {
              const q = materialSearchQuery.trim().toLowerCase();
              const matMatches = q
                ? MATERIALS_LIST.filter((m) => m.toLowerCase().includes(q))
                : MATERIALS_LIST;
              const allOptionMatch = !q || 'all materials'.includes(q);
              const chipMatches = q
                ? MATERIAL_PRESET_CHIPS.filter(
                    (c) =>
                      c.label.toLowerCase().includes(q) ||
                      c.id.toLowerCase().includes(q)
                  )
                : MATERIAL_PRESET_CHIPS;
              const catMatches = q
                ? QUICK_CATEGORY_PILLS.filter(
                    (p) =>
                      p.label.toLowerCase().includes(q) ||
                      p.description.toLowerCase().includes(q)
                  )
                : QUICK_CATEGORY_PILLS;
              const totalMatchCount =
                matMatches.length + (allOptionMatch ? 1 : 0);

              return (
                <div
                  className="catalog-material-top-search"
                  data-testid="material-dropdown-top-search"
                >
                  <div className="catalog-material-search-wrap is-top">
                    <Search
                      size={13}
                      className="catalog-material-search-icon"
                      aria-hidden="true"
                    />
                    <input
                      ref={materialSearchInputRef}
                      type="search"
                      className="catalog-material-search-input"
                      data-testid="material-dropdown-search-input"
                      placeholder="Filter materials, presets, or categories..."
                      aria-label="Filter available material and category options"
                      value={materialSearchQuery}
                      onChange={(e) => {
                        setMaterialSearchQuery(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          if (materialSearchQuery) {
                            e.preventDefault();
                            e.stopPropagation();
                            setMaterialSearchQuery('');
                          } else if (materialQuickOpen) {
                            setMaterialQuickOpen(false);
                          }
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          if (matMatches.length === 1) {
                            const only = matMatches[0];
                            if ((materialCounts[only] ?? 0) > 0 || selectedMaterial === only) {
                              triggerMicroHapticTick();
                              setSelectedMaterial(only);
                              setMaterialQuickOpen(false);
                            }
                          } else if (q && catMatches.length === 1 && chipMatches.length === 0) {
                            const onlyCat = catMatches[0];
                            triggerMicroHapticTick();
                            if (onlyCat.id === 'all') {
                              onSelectCategory('all');
                              setSelectedMaterial('all');
                            } else if (onlyCat.id === 'thermal') {
                              onSelectCategory('tumblers');
                              setSelectedMaterial('all');
                            } else if (onlyCat.id === 'glass') {
                              onSelectCategory('all');
                              setSelectedMaterial('Borosilicate Glass');
                            } else if (onlyCat.id === 'bottle') {
                              onSelectCategory('bottles');
                              setSelectedMaterial('all');
                            }
                            setMaterialQuickOpen(false);
                          } else if (allOptionMatch && q && matMatches.length === 0) {
                            triggerMicroHapticTick();
                            setSelectedMaterial('all');
                            setMaterialQuickOpen(false);
                          } else if (!materialQuickOpen) {
                            setMaterialQuickOpen(true);
                          }
                        }
                      }}
                    />
                    {materialSearchQuery && (
                      <button
                        type="button"
                        className="catalog-material-search-clear"
                        data-testid="material-dropdown-search-clear"
                        aria-label="Clear filter search"
                        title="Clear search"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerMicroHapticTick();
                          setMaterialSearchQuery('');
                          materialSearchInputRef.current?.focus();
                        }}
                      >
                        <X size={11} strokeWidth={2.5} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {q && (
                    <span
                      className="catalog-material-search-count tabular-nums"
                      data-testid="material-dropdown-search-count"
                    >
                      {totalMatchCount === 0 && chipMatches.length === 0 && catMatches.length === 0
                        ? '0 matches'
                        : `${totalMatchCount} option${totalMatchCount === 1 ? '' : 's'}`}
                    </span>
                  )}
                </div>
              );
            })()}

            <span className="catalog-material-quick-label">
              <Layers size={14} aria-hidden="true" />
              Material
            </span>

            <div className="catalog-material-quick-control">
              <button
                type="button"
                className={`catalog-material-quick-trigger${selectedMaterial !== 'all' ? ' is-filtered' : ''}${materialQuickOpen ? ' is-open' : ''}`}
                data-testid="catalog-material-quick-trigger"
                aria-haspopup="listbox"
                aria-expanded={materialQuickOpen}
                aria-label={`Quick filter by material type, currently ${selectedMaterial === 'all' ? 'All Materials' : selectedMaterial}`}
                onClick={() => {
                  triggerMicroHapticTick();
                  setMaterialQuickOpen((prev) => !prev);
                }}
              >
                <span
                  className="catalog-material-dot"
                  style={{
                    background:
                      selectedMaterial === 'all'
                        ? 'var(--accent, #0284c7)'
                        : MATERIAL_DOT_COLORS[selectedMaterial] ?? '#94a3b8',
                  }}
                  aria-hidden="true"
                />
                <span className="catalog-material-trigger-text">
                  {selectedMaterial === 'all' ? 'All Materials' : selectedMaterial}
                </span>
                <span
                  className="catalog-material-badge-tooltip-host"
                  onMouseEnter={() => {
                    if (stockTooltipTimerRef.current !== null) {
                      window.clearTimeout(stockTooltipTimerRef.current);
                      stockTooltipTimerRef.current = null;
                    }
                    if (!materialQuickOpen) setStockTooltipOpen(true);
                  }}
                  onMouseLeave={() => {
                    stockTooltipTimerRef.current = window.setTimeout(() => {
                      setStockTooltipOpen(false);
                      stockTooltipTimerRef.current = null;
                    }, 120);
                  }}
                  onFocus={() => {
                    if (!materialQuickOpen) setStockTooltipOpen(true);
                  }}
                  onBlur={() => setStockTooltipOpen(false)}
                >
                  <span
                    key={`trigger-badge-${badgePulseKey}`}
                    className={`catalog-material-count-pill tabular-nums${badgePulseKey > 0 ? ' is-pulsing' : ''}`}
                    aria-describedby={
                      stockTooltipOpen && !materialQuickOpen
                        ? 'material-stock-tooltip'
                        : undefined
                    }
                    data-testid="material-filter-badge-count"
                  >
                    {materialCounts[selectedMaterial] ?? 0}
                  </span>

                  {stockTooltipOpen && !materialQuickOpen && (() => {
                    const scopeBucket =
                      materialStockBreakdown[selectedMaterial] ??
                      materialStockBreakdown.all;
                    return (
                      <div
                        id="material-stock-tooltip"
                        role="tooltip"
                        className="catalog-material-stock-tooltip"
                        data-testid="material-stock-tooltip"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="mat-stock-tt-head">
                          <span className="mat-stock-tt-title">
                            Stock Levels by Material
                          </span>
                          <span className="mat-stock-tt-total tabular-nums">
                            {scopeBucket.total} item
                            {scopeBucket.total === 1 ? '' : 's'}
                          </span>
                        </div>

                        <div className="mat-stock-tt-summary tabular-nums">
                          <span className="mat-stock-pill is-in">
                            <i aria-hidden="true" />
                            {scopeBucket.inStock} in stock
                          </span>
                          {scopeBucket.lowStock > 0 && (
                            <span className="mat-stock-pill is-low">
                              <i aria-hidden="true" />
                              {scopeBucket.lowStock} low
                            </span>
                          )}
                          {scopeBucket.outOfStock > 0 && (
                            <span className="mat-stock-pill is-out">
                              <i aria-hidden="true" />
                              {scopeBucket.outOfStock} out
                            </span>
                          )}
                        </div>

                        <div className="mat-stock-tt-list">
                          {MATERIALS_LIST.map((material) => {
                            const bucket = materialStockBreakdown[material];
                            if (!bucket || bucket.total === 0) return null;
                            const isActiveMat = selectedMaterial === material;
                            const dotColor =
                              MATERIAL_DOT_COLORS[material] ?? '#94a3b8';
                            const inPct = Math.round(
                              (bucket.inStock / bucket.total) * 100
                            );
                            const lowPct = Math.round(
                              (bucket.lowStock / bucket.total) * 100
                            );
                            const outPct = Math.max(0, 100 - inPct - lowPct);
                            return (
                              <div
                                key={material}
                                className={`mat-stock-tt-row${isActiveMat ? ' is-active' : ''}`}
                              >
                                <div className="mat-stock-tt-row-top">
                                  <span className="mat-stock-tt-name">
                                    <span
                                      className="catalog-material-dot"
                                      style={{ background: dotColor }}
                                      aria-hidden="true"
                                    />
                                    <span>{material}</span>
                                  </span>
                                  <span className="mat-stock-tt-counts tabular-nums">
                                    <span className="is-in">
                                      {bucket.inStock} in
                                    </span>
                                    {bucket.lowStock > 0 && (
                                      <span className="is-low">
                                        {bucket.lowStock} low
                                      </span>
                                    )}
                                    {bucket.outOfStock > 0 && (
                                      <span className="is-out">
                                        {bucket.outOfStock} out
                                      </span>
                                    )}
                                    {bucket.hasTrackedUnits && (
                                      <span className="is-units">
                                        ({bucket.trackedUnits}u)
                                      </span>
                                    )}
                                  </span>
                                </div>
                                <div
                                  className="mat-stock-tt-bar"
                                  aria-hidden="true"
                                >
                                  {inPct > 0 && (
                                    <span
                                      className="mat-stock-tt-seg is-in"
                                      style={{ width: `${inPct}%` }}
                                    />
                                  )}
                                  {lowPct > 0 && (
                                    <span
                                      className="mat-stock-tt-seg is-low"
                                      style={{ width: `${lowPct}%` }}
                                    />
                                  )}
                                  {outPct > 0 && (
                                    <span
                                      className="mat-stock-tt-seg is-out"
                                      style={{ width: `${outPct}%` }}
                                    />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </span>
                <ChevronDown
                  size={15}
                  className="catalog-material-trigger-chevron"
                  aria-hidden="true"
                />
              </button>

              {selectedMaterial !== 'all' && (
                <button
                  type="button"
                  className="catalog-material-clear-btn"
                  data-testid="catalog-material-quick-clear"
                  aria-label="Clear material filter"
                  title="Show all materials"
                  onClick={() => {
                    triggerMicroHapticTick();
                    setSelectedMaterial('all');
                    setMaterialQuickOpen(false);
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                className={`catalog-material-sound-btn is-${tooltipSoundProfile}${tooltipSoundProfile !== 'silent' ? ' is-on' : ''}${tooltipChiming ? ' is-chiming' : ''}`}
                data-testid="material-tooltip-sound-toggle"
                data-sound-profile={tooltipSoundProfile}
                aria-label={`Sound feedback profile: ${MATERIAL_SOUND_META[tooltipSoundProfile].label}. ${MATERIAL_SOUND_META[tooltipSoundProfile].nextHint}.`}
                title={`Sound profile: ${MATERIAL_SOUND_META[tooltipSoundProfile].label} — ${MATERIAL_SOUND_META[tooltipSoundProfile].nextHint}`}
                onClick={() => {
                  const idx = MATERIAL_SOUND_PROFILES.indexOf(tooltipSoundProfile);
                  const next =
                    MATERIAL_SOUND_PROFILES[
                      (idx + 1) % MATERIAL_SOUND_PROFILES.length
                    ];
                  triggerMicroHapticTick();
                  setTooltipSoundProfile(next);
                  try {
                    window.localStorage.setItem(
                      'wh_material_badge_sound_v1',
                      next
                    );
                  } catch {
                    // Ignore storage errors
                  }
                  if (next !== 'silent') {
                    playMaterialTooltipChime(true, next);
                  }
                }}
              >
                {tooltipSoundProfile === 'chime' ? (
                  <Volume2 size={13} aria-hidden="true" />
                ) : tooltipSoundProfile === 'click' ? (
                  <Volume1 size={13} aria-hidden="true" />
                ) : (
                  <VolumeX size={13} aria-hidden="true" />
                )}
                <span className="catalog-material-sound-label">
                  {MATERIAL_SOUND_META[tooltipSoundProfile].label}
                </span>
              </button>

              <button
                type="button"
                className={`catalog-material-wave-viz is-${tooltipSoundProfile}${tooltipChiming ? ' is-active' : ''}`}
                data-testid="material-sound-wave-visualizer"
                data-sound-profile={tooltipSoundProfile}
                data-frequency={
                  liveFreqLabel ?? MATERIAL_SOUND_META[tooltipSoundProfile].freqLabel
                }
                disabled={tooltipSoundProfile === 'silent'}
                aria-label={
                  tooltipSoundProfile === 'silent'
                    ? 'Audio visualizer silent (0 Hz)'
                    : `Preview ${MATERIAL_SOUND_META[tooltipSoundProfile].label} waveform at ${liveFreqLabel ?? MATERIAL_SOUND_META[tooltipSoundProfile].freqLabel}`
                }
                title={
                  tooltipSoundProfile === 'silent'
                    ? 'Silent mode — no active acoustic frequency'
                    : `Active frequency: ${liveFreqLabel ?? MATERIAL_SOUND_META[tooltipSoundProfile].freqLabel} — click to preview`
                }
                onClick={() => {
                  if (tooltipSoundProfile === 'silent') return;
                  triggerMicroHapticTick();
                  playMaterialTooltipChime(true, tooltipSoundProfile);
                }}
              >
                <svg
                  className="catalog-material-wave-svg"
                  viewBox="0 0 44 18"
                  width="44"
                  height="18"
                  fill="none"
                  aria-hidden="true"
                >
                  <line
                    x1="1"
                    y1="9"
                    x2="43"
                    y2="9"
                    className="catalog-material-wave-axis"
                  />
                  <path
                    ref={wavePathRef}
                    d={getIdleWavePath(tooltipSoundProfile)}
                    className="catalog-material-wave-path"
                  />
                </svg>
                <span className="catalog-material-wave-freq tabular-nums">
                  {liveFreqLabel ?? MATERIAL_SOUND_META[tooltipSoundProfile].freqLabel}
                </span>
              </button>
            </div>

            {/* Instant One-Tap Material Preset Chips inside #material-filter-dropdown */}
            <div
              className="catalog-material-preset-chips"
              role="group"
              aria-label="Quick material presets"
              data-testid="material-preset-chips"
            >
              {(() => {
                const q = materialSearchQuery.trim().toLowerCase();
                const visibleChips = q
                  ? MATERIAL_PRESET_CHIPS.filter(
                      (c) =>
                        c.label.toLowerCase().includes(q) ||
                        c.id.toLowerCase().includes(q)
                    )
                  : MATERIAL_PRESET_CHIPS;
                if (visibleChips.length === 0) {
                  return (
                    <span className="catalog-material-inline-no-match">
                      No matching presets
                    </span>
                  );
                }
                return visibleChips.map((chip) => {
                  const isActive = selectedMaterial === chip.id;
                  const count = materialCounts[chip.id] ?? 0;
                  const isEmpty = count === 0 && !isActive && chip.id !== 'all';
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      aria-pressed={isActive}
                      disabled={isEmpty}
                      data-testid={`material-preset-chip-${chip.label.toLowerCase()}`}
                      className={`catalog-material-preset-chip${isActive ? ' is-active' : ''}${isEmpty ? ' is-empty' : ''}`}
                      style={{ '--mat-color': chip.color } as React.CSSProperties}
                      title={
                        chip.id === 'all'
                          ? `Show all materials (${count})`
                          : `Filter by ${chip.id} (${count})`
                      }
                      onClick={() => {
                        triggerMicroHapticTick();
                        setSelectedMaterial(chip.id);
                        setMaterialQuickOpen(false);
                      }}
                    >
                      <span
                        className="catalog-material-preset-dot"
                        style={{ background: chip.color }}
                        aria-hidden="true"
                      />
                      <span>{chip.label}</span>
                      <span className="catalog-material-preset-count tabular-nums">
                        {count}
                      </span>
                    </button>
                  );
                });
              })()}
            </div>

            {/* Quick-switch category pill row inside #material-filter-dropdown */}
            <div
              className="catalog-material-category-pills"
              role="group"
              aria-label="Quick category switch"
              data-testid="material-category-pill-row"
            >
              <span className="catalog-material-cat-label">Category</span>
              {(() => {
                const q = materialSearchQuery.trim().toLowerCase();
                const visibleCats = q
                  ? QUICK_CATEGORY_PILLS.filter(
                      (p) =>
                        p.label.toLowerCase().includes(q) ||
                        p.description.toLowerCase().includes(q)
                    )
                  : QUICK_CATEGORY_PILLS;
                if (visibleCats.length === 0) {
                  return (
                    <span className="catalog-material-inline-no-match">
                      No matching categories
                    </span>
                  );
                }
                return visibleCats.map((pill) => {
                const isActive =
                  pill.id === 'all'
                    ? selectedCategory === 'all' && selectedMaterial === 'all'
                    : activeQuickCategory === pill.id;
                const count = quickCategoryCounts[pill.id];
                const renderIcon = () => {
                  switch (pill.id) {
                    case 'thermal':
                      return <Flame size={12} aria-hidden="true" />;
                    case 'glass':
                      return <GlassWater size={12} aria-hidden="true" />;
                    case 'bottle':
                      return <FlaskConical size={12} aria-hidden="true" />;
                    default:
                      return <LayoutGrid size={12} aria-hidden="true" />;
                  }
                };
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={isActive}
                    data-testid={`material-category-pill-${pill.id}`}
                    className={`catalog-material-cat-pill is-${pill.id}${isActive ? ' is-active' : ''}`}
                    style={{ '--cat-accent': pill.accent } as React.CSSProperties}
                    title={`${pill.description} (${count})`}
                    onClick={() => {
                      triggerMicroHapticTick();
                      setMaterialQuickOpen(false);
                      if (pill.id === 'all' || isActive) {
                        onSelectCategory('all');
                        setSelectedMaterial('all');
                      } else if (pill.id === 'thermal') {
                        onSelectCategory('tumblers');
                        setSelectedMaterial('all');
                      } else if (pill.id === 'glass') {
                        onSelectCategory('all');
                        setSelectedMaterial('Borosilicate Glass');
                      } else if (pill.id === 'bottle') {
                        onSelectCategory('bottles');
                        setSelectedMaterial('all');
                      }
                    }}
                  >
                    <span className="catalog-material-cat-icon" aria-hidden="true">
                      {renderIcon()}
                    </span>
                    <span>{pill.label}</span>
                    <span className="catalog-material-cat-count tabular-nums">
                      {count}
                    </span>
                  </button>
                  );
                });
              })()}
            </div>

            {/* Pre-configured one-click tag filter buttons inside #material-filter-dropdown */}
            <div
              className="catalog-material-tag-filters"
              role="group"
              aria-label="Quick tag filters"
              data-testid="material-tag-filters"
            >
              <span className="catalog-material-cat-label">Tags</span>
              {(() => {
                const q = materialSearchQuery.trim().toLowerCase();
                const visibleTags = q
                  ? PRODUCT_TAG_FILTERS.filter(
                      (t) =>
                        t.label.toLowerCase().includes(q) ||
                        t.description.toLowerCase().includes(q)
                    )
                  : PRODUCT_TAG_FILTERS;
                if (visibleTags.length === 0) {
                  return (
                    <span className="catalog-material-inline-no-match">
                      No matching tags
                    </span>
                  );
                }
                return visibleTags.map((tag) => {
                  const isActive = selectedTagFilter === tag.id;
                  const count = PRODUCTS.filter((p) =>
                    productMatchesTag(p, tag.id)
                  ).length;
                  const renderTagIcon = () => {
                    switch (tag.id) {
                      case 'eco-friendly':
                        return <Leaf size={12} aria-hidden="true" />;
                      case 'thermal-pro':
                        return <Thermometer size={12} aria-hidden="true" />;
                      case 'ultra-light':
                        return <Feather size={12} aria-hidden="true" />;
                      case 'pure-taste':
                        return <Sparkles size={12} aria-hidden="true" />;
                    }
                  };
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      aria-pressed={isActive}
                      data-testid={`material-tag-btn-${tag.id}`}
                      className={`catalog-material-tag-btn is-${tag.id}${isActive ? ' is-active' : ''}`}
                      style={{ '--tag-color': tag.accent } as React.CSSProperties}
                      title={`${tag.description} (${count})`}
                      onClick={() => {
                        triggerMicroHapticTick();
                        setSelectedTagFilter((prev) =>
                          prev === tag.id ? null : tag.id
                        );
                        setMaterialChangeCount((n) => n + 1);
                        setMaterialQuickOpen(false);
                      }}
                    >
                      <span className="catalog-material-tag-icon" aria-hidden="true">
                        {renderTagIcon()}
                      </span>
                      <span>{tag.label}</span>
                      <span className="catalog-material-tag-count tabular-nums">
                        {count}
                      </span>
                    </button>
                  );
                });
              })()}
            </div>

            <AnimatePresence>
              {materialQuickOpen && (() => {
                const trimmedMatQuery = materialSearchQuery.trim().toLowerCase();
                const showAllOption =
                  !trimmedMatQuery || 'all materials'.includes(trimmedMatQuery);
                const matchingMaterials = trimmedMatQuery
                  ? MATERIALS_LIST.filter((m) =>
                      m.toLowerCase().includes(trimmedMatQuery)
                    )
                  : MATERIALS_LIST;
                const noMaterialMatches =
                  !showAllOption && matchingMaterials.length === 0;

                return (
                  <motion.div
                    key="catalog-material-quick-menu"
                    className="catalog-material-menu"
                    role="listbox"
                    aria-label="Material types"
                    data-testid="catalog-material-quick-menu"
                    initial={{ opacity: 0, y: -16, scaleY: 0.94 }}
                    animate={{ opacity: 1, y: 0, scaleY: 1 }}
                    exit={{ opacity: 0, y: -10, scaleY: 0.96 }}
                    transition={{
                      duration: 0.26,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                  >
                  <div className="catalog-material-menu-head">
                    <span>Material Types</span>
                    <span className="catalog-material-menu-summary tabular-nums">
                      {trimmedMatQuery
                        ? `${matchingMaterials.length} match${matchingMaterials.length === 1 ? '' : 'es'}`
                        : `${MATERIALS_LIST.filter((m) => (materialCounts[m] ?? 0) > 0).length} / ${MATERIALS_LIST.length} available`}
                    </span>
                  </div>

                  {showAllOption && (
                    <button
                      type="button"
                      role="option"
                      aria-selected={selectedMaterial === 'all'}
                      className={`catalog-material-option${selectedMaterial === 'all' ? ' is-selected' : ''}`}
                      style={{ '--mat-color': '#0284c7' } as React.CSSProperties}
                      onClick={() => {
                        triggerMicroHapticTick();
                        setSelectedMaterial('all');
                        setMaterialQuickOpen(false);
                      }}
                    >
                      <span
                        className="catalog-material-dot"
                        style={{ background: 'var(--accent, #0284c7)' }}
                        aria-hidden="true"
                      />
                      <span className="catalog-material-option-label">All Materials</span>
                      <span
                        key={`badge-all-${badgePulseKey}`}
                        className={`catalog-material-option-badge tabular-nums${selectedMaterial === 'all' ? ' is-selected' : ''}${badgePulseKey > 0 ? ' is-pulsing' : ''}`}
                        data-testid="catalog-material-badge-all"
                        aria-label={`${materialCounts.all} of ${totalMaterialCounts.all} items`}
                      >
                        {materialCounts.all}
                        {materialCounts.all < totalMaterialCounts.all && (
                          <span className="catalog-material-badge-total">
                            /{totalMaterialCounts.all}
                          </span>
                        )}
                      </span>
                      {selectedMaterial === 'all' && (
                        <Check size={14} className="catalog-material-option-check" aria-hidden="true" />
                      )}
                    </button>
                  )}

                  {matchingMaterials.map((material) => {
                    const isSelected = selectedMaterial === material;
                    const count = materialCounts[material] ?? 0;
                    const total = totalMaterialCounts[material] ?? 0;
                    const dotColor = MATERIAL_DOT_COLORS[material] ?? '#94a3b8';
                    const slug = material.toLowerCase().replace(/[^a-z0-9]+/g, '-');
                    return (
                      <button
                        key={material}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={count === 0 && !isSelected}
                        className={`catalog-material-option${isSelected ? ' is-selected' : ''}${count === 0 && !isSelected ? ' is-empty' : ''}`}
                        style={{ '--mat-color': dotColor } as React.CSSProperties}
                        onClick={() => {
                          triggerMicroHapticTick();
                          setSelectedMaterial(material);
                          setMaterialQuickOpen(false);
                        }}
                      >
                        <span
                          className="catalog-material-dot"
                          style={{ background: dotColor }}
                          aria-hidden="true"
                        />
                        <span className="catalog-material-option-label">{material}</span>
                        <span
                          key={`badge-${slug}-${badgePulseKey}`}
                          className={`catalog-material-option-badge tabular-nums${isSelected ? ' is-selected' : ''}${count === 0 ? ' is-zero' : ''}${badgePulseKey > 0 && count > 0 ? ' is-pulsing' : ''}`}
                          data-testid={`catalog-material-badge-${slug}`}
                          aria-label={`${count} matching ${material} items`}
                        >
                          {count}
                          {count > 0 && count < total && (
                            <span className="catalog-material-badge-total">
                              /{total}
                            </span>
                          )}
                        </span>
                        {isSelected && (
                          <Check
                            size={14}
                            className="catalog-material-option-check"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}

                  {noMaterialMatches && (
                    <div
                      className="catalog-material-search-empty"
                      data-testid="material-dropdown-search-empty"
                    >
                      <span>No materials match “{materialSearchQuery.trim()}”</span>
                      <button
                        type="button"
                        className="catalog-material-search-reset"
                        onClick={() => {
                          setMaterialSearchQuery('');
                          materialSearchInputRef.current?.focus();
                        }}
                      >
                        Clear
                      </button>
                    </div>
                  )}
                  </motion.div>
                );
              })()}
            </AnimatePresence>
          </div>

          <div className="catalog-bar-right-actions">
            {selectedMaterial !== 'all' && (
              <span className="catalog-material-active-hint tabular-nums">
                Showing {filteredProducts.length} {selectedMaterial} item
                {filteredProducts.length === 1 ? '' : 's'}
              </span>
            )}
            <button
              type="button"
              className="catalog-size-guide-btn"
              data-testid="catalog-size-guide-btn"
              onClick={() => {
                triggerMicroHapticTick();
                setSizeGuideOpen(true);
              }}
            >
              <Ruler size={13} aria-hidden="true" />
              Size Guide
            </button>
          </div>
        </div>

        {/* Active Filter Summary Chips & Saved Filter Presets Strip */}
        {(hasActiveFilters || savedFilterPresets.length > 0) && (
          <div
            className="catalog-active-presets-strip"
            data-testid="catalog-active-presets-strip"
          >
            {hasActiveFilters && (
              <div className="catalog-active-chips-group">
                {selectedCategory !== 'all' && (
                  <button
                    type="button"
                    className="catalog-active-chip"
                    onClick={() => {
                      triggerMicroHapticTick();
                      onSelectCategory('all');
                    }}
                  >
                    {CATEGORY_MAP[selectedCategory].shortName}
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
                {selectedMaterial !== 'all' && (
                  <button
                    type="button"
                    className="catalog-active-chip"
                    onClick={() => {
                      triggerMicroHapticTick();
                      setSelectedMaterial('all');
                    }}
                  >
                    {selectedMaterial}
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
                {selectedTagFilter && (
                  <button
                    type="button"
                    className="catalog-active-chip is-tag"
                    onClick={() => {
                      triggerMicroHapticTick();
                      setSelectedTagFilter(null);
                    }}
                  >
                    {PRODUCT_TAG_FILTERS.find((t) => t.id === selectedTagFilter)?.label}
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
                {priceRange !== 'all' && (
                  <button
                    type="button"
                    className="catalog-active-chip"
                    onClick={() => {
                      triggerMicroHapticTick();
                      setPriceRange('all');
                    }}
                  >
                    {priceRange === 'under8'
                      ? 'Under $8'
                      : priceRange === '8to14'
                        ? '$8–$14'
                        : priceRange === '14to24'
                          ? '$14–$24'
                          : 'Over $24'}
                    <X size={11} aria-hidden="true" />
                  </button>
                )}
                {(selectedCategory !== 'all' ||
                  selectedMaterial !== 'all' ||
                  selectedTagFilter !== null ||
                  priceRange !== 'all') && (
                  <button
                    type="button"
                    className="catalog-save-preset-btn"
                    data-testid="catalog-save-filter-preset-btn"
                    onClick={() => {
                      const parts: string[] = [];
                      if (selectedTagFilter) {
                        const t = PRODUCT_TAG_FILTERS.find((x) => x.id === selectedTagFilter);
                        if (t) parts.push(t.label);
                      }
                      if (selectedMaterial !== 'all') {
                        parts.push(selectedMaterial.split(' ').slice(-1)[0]);
                      }
                      if (selectedCategory !== 'all') {
                        parts.push(CATEGORY_MAP[selectedCategory].shortName.split(' ')[0]);
                      }
                      if (priceRange !== 'all') {
                        parts.push(priceRange === 'under8' ? '<$8' : priceRange === 'over24' ? '>$24' : priceRange);
                      }
                      const name = parts.join(' · ').slice(0, 28) || 'Custom View';
                      const nextPreset = {
                        id: `preset_${Date.now()}`,
                        name,
                        category: selectedCategory,
                        material: selectedMaterial,
                        tag: selectedTagFilter,
                        priceRange,
                      };
                      const next = [
                        nextPreset,
                        ...savedFilterPresets.filter((p) => p.name !== name),
                      ].slice(0, 5);
                      triggerMicroHapticTick();
                      setSavedFilterPresets(next);
                      try {
                        window.localStorage.setItem(
                          'wh_saved_filter_presets_v1',
                          JSON.stringify(next)
                        );
                      } catch {
                        // Ignore storage errors
                      }
                    }}
                  >
                    <Bookmark size={12} aria-hidden="true" />
                    Save Preset
                  </button>
                )}
              </div>
            )}

            {savedFilterPresets.length > 0 && (
              <div className="catalog-saved-presets-group">
                <span className="catalog-saved-presets-label">Saved:</span>
                {savedFilterPresets.map((preset) => (
                  <span key={preset.id} className="catalog-saved-preset-wrap">
                    <button
                      type="button"
                      className="catalog-saved-preset-chip"
                      onClick={() => {
                        triggerMicroHapticTick();
                        onSelectCategory(preset.category);
                        setSelectedMaterial(preset.material);
                        setSelectedTagFilter(preset.tag);
                        setPriceRange(preset.priceRange);
                        setMaterialChangeCount((n) => n + 1);
                      }}
                    >
                      <Bookmark size={10} aria-hidden="true" />
                      {preset.name}
                    </button>
                    <button
                      type="button"
                      className="catalog-saved-preset-del"
                      aria-label={`Remove saved preset ${preset.name}`}
                      onClick={() => {
                        const next = savedFilterPresets.filter(
                          (p) => p.id !== preset.id
                        );
                        setSavedFilterPresets(next);
                        try {
                          window.localStorage.setItem(
                            'wh_saved_filter_presets_v1',
                            JSON.stringify(next)
                          );
                        } catch {
                          // Ignore storage errors
                        }
                      }}
                    >
                      <X size={10} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <BottleSizeGuideModal
          open={sizeGuideOpen}
          onClose={() => setSizeGuideOpen(false)}
        />

        {/* Product Grid, Shimmer Skeleton, or Empty State */}
        {isLoading || initialHydrating || transitionLoading ? (
          <CatalogGridSkeleton
            count={Math.min(pageSize, Math.max(6, visibleProducts.length || 12))}
          />
        ) : visibleProducts.length === 0 ? (
          <div className="catalog-empty">
            <h3>No water gear matches those filters</h3>
            <p>
              Try broadening your search term, switching categories, or clearing
              your price and material filters.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={resetAllFilters}
            >
              Show All {PRODUCTS.length} Products
            </button>
          </div>
        ) : (
          <MotionConfig reducedMotion="user">
            <div
              className="catalog-grid"
              data-material-filter={selectedMaterial}
            >
              {visibleProducts.map((product, index) => (
                <ProductCard
                  key={`${selectedCategory}-${selectedMaterial}-${materialChangeCount}-${safePage}-${sortBy}-${product.id}`}
                  product={product}
                  index={index}
                  isSaved={savedIds.has(product.id)}
                  isCompared={compareIds.includes(product.id)}
                  onToggleSave={onToggleSave}
                  onToggleCompare={onToggleCompare}
                  onQuickView={onQuickView}
                  onAddToBag={onAddToBag}
                  onArPreview={onArPreviewProduct}
                  animateOnMount={materialChangeCount > 0}
                />
              ))}
            </div>
          </MotionConfig>
        )}

        {/* Numbered Pagination */}
        {totalPages > 1 && (
          <nav className="catalog-pagination" aria-label="Catalog pages">
            <button
              type="button"
              className="page-btn"
              disabled={safePage <= 1}
              onClick={() => goToPage(safePage - 1)}
            >
              Previous
            </button>

            <div className="page-numbers">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((num) => (
                <button
                  key={num}
                  type="button"
                  aria-current={num === safePage ? 'page' : undefined}
                  className={`page-num-btn tabular-nums${num === safePage ? ' is-active' : ''}`}
                  onClick={() => goToPage(num)}
                >
                  {num}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="page-btn"
              disabled={safePage >= totalPages}
              onClick={() => goToPage(safePage + 1)}
            >
              Next
            </button>
          </nav>
        )}

        {/* Persistent Floating Quick-Log Hydration Dock (sticks while browsing catalog) */}
        {onLogWater && (
          <div
            className="catalog-hydration-dock-anchor"
            role="region"
            aria-label="Quick hydration intake logger"
          >
            {hydrationDockMinimized ? (
              <button
                type="button"
                className="catalog-hydration-dock is-minimized"
                onClick={() => setHydrationDockMinimized(false)}
                aria-label="Expand quick hydration log buttons"
                title="Expand quick hydration log"
              >
                <HydrationProgressRing
                  consumedMl={hydrationConsumedMl}
                  dailyGoalMl={hydrationGoalMl}
                  interactionSignal={quickLogSignal}
                  size={34}
                  variant="surface"
                  showTooltipTitle={false}
                />
                <span className="catalog-hydration-mini-plus" aria-hidden="true">
                  +ml
                </span>
              </button>
            ) : (
              <div className="catalog-hydration-dock">
                <button
                  type="button"
                  className="catalog-hydration-status"
                  onClick={() => onOpenHydrationDrawer?.()}
                  title="Open full hydration tracker & milestone badges"
                >
                  <HydrationProgressRing
                    consumedMl={hydrationConsumedMl}
                    dailyGoalMl={hydrationGoalMl}
                    interactionSignal={quickLogSignal}
                    size={34}
                    variant="surface"
                    showTooltipTitle={false}
                  />
                  <span className="catalog-hydration-meta">
                    <span className="catalog-hydration-heading">
                      {recentQuickLogMl !== null
                        ? `Logged +${recentQuickLogMl} ml`
                        : 'Quick Hydrate'}
                    </span>
                    <span className="catalog-hydration-ml tabular-nums">
                      {hydrationConsumedMl.toLocaleString()} /{' '}
                      {Math.max(250, hydrationGoalMl).toLocaleString()} ml
                    </span>
                  </span>
                </button>

                <div
                  className="catalog-hydration-actions"
                  role="group"
                  aria-label="Log water intake"
                >
                  <button
                    type="button"
                    className={`catalog-quicklog-btn tabular-nums${
                      recentQuickLogMl === 250 ? ' is-flash' : ''
                    }`}
                    onClick={() => handleQuickLogIntake('Quick Glass', 250)}
                    aria-label="Log 250 milliliters of water"
                  >
                    +250ml
                  </button>
                  <button
                    type="button"
                    className={`catalog-quicklog-btn tabular-nums${
                      recentQuickLogMl === 500 ? ' is-flash' : ''
                    }`}
                    onClick={() => handleQuickLogIntake('Bottle Half-Refill', 500)}
                    aria-label="Log 500 milliliters of water"
                  >
                    +500ml
                  </button>
                  <button
                    type="button"
                    className={`catalog-quicklog-btn catalog-quicklog-btn--lg tabular-nums${
                      recentQuickLogMl === 750 ? ' is-flash' : ''
                    }`}
                    onClick={() => handleQuickLogIntake('Full Flask Refill', 750)}
                    aria-label="Log 750 milliliters of water"
                  >
                    +750ml
                  </button>
                </div>

                <button
                  type="button"
                  className="catalog-hydration-minimize"
                  onClick={() => setHydrationDockMinimized(true)}
                  aria-label="Minimize quick hydration dock"
                  title="Minimize"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
