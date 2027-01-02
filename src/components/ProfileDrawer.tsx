import { useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORY_MAP, PRODUCTS, type Product } from '../data/products';
import type {
  HydrationLog,
  HydrationMilestoneStats,
  OrderRecord,
  OrderReturnRequest,
  SavedAddress,
  UserProfile,
} from '../types/profile';
import type { AddToBagPayload } from './CatalogSection';
import {
  getGiftWrapLabel,
  type BagLineItem,
} from './BagDrawer';
import {
  ShareHydrationModal,
  type ShareMode,
} from './ShareHydrationModal';
import { MilestoneBadgesPanel } from './MilestoneBadgesPanel';
import { WeeklyHydrationChart } from './WeeklyHydrationChart';
import { SpendingAnalyticsChart } from './SpendingAnalyticsChart';
import { HydrationMap } from './HydrationMap';
import { WarrantyCareCard } from './WarrantyCareCard';
import {
  evaluateMilestones,
  type MilestoneBadgeId,
} from '../utils/hydrationMilestones';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  COUNTRY_CURRENCIES,
  normalizeCountryCode,
  type CountryCode,
} from '../utils/currency';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  ClipboardList,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Gift,
  Globe,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Navigation,
  Palette,
  RotateCcw,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Snowflake,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  deleteProductAlertInCloud,
  generateWishlistShareLink,
  type GeneratedWishlistShareResult,
} from '../services/firestoreCommerceSuite';
import {
  COLORWAYS_UPDATED_EVENT,
  deleteSavedColorway,
  loadSavedColorways,
  type SavedCustomColorway,
} from '../utils/savedColorways';
import type { SharedWishlistPayload } from './SharedWishlistModal';
import {
  triggerAddToBagHaptic,
  triggerHeartBurstAnimation,
} from '../utils/hapticFeedback';
import { shareAchievementWithWebShare } from '../utils/achievementShareCard';
import {
  downloadOrderInvoicePng,
  getPaymentMethodLabel,
} from '../utils/paymentHelpers';
import {
  ORDER_TRACKING_STAGES,
  OrderTrackingPanel,
} from './OrderTrackingPanel';
import { OrderStatusTracker } from './OrderStatusTracker';
import { BottleColorImage } from './BottleColorImage';
import { HydrationProgressRing } from './HydrationProgressRing';
import {
  OrderLifecycleDialog,
  type OrderLifecycleDialogMode,
} from './OrderLifecycleDialog';
import { ReferFriendPanel } from './ReferFriendPanel';
import { SubscriptionsPanel } from './SubscriptionsPanel';
import { HydrationRemindersCard } from './HydrationRemindersCard';
import { evaluateGlacierEliteStatus } from '../utils/referrals';

export type ProfileTab =
  | 'overview'
  | 'referrals'
  | 'subscriptions'
  | 'orders'
  | 'reorder'
  | 'addresses'
  | 'wishlist';

interface FrequentlyBoughtEntry {
  key: string;
  item: BagLineItem;
  orderCount: number;
  totalQty: number;
  lastOrderDate: string;
  lastOrderNumber: string;
  catalogProduct?: Product;
}

interface ProfileDrawerProps {
  open: boolean;
  initialTab?: ProfileTab;
  profile: UserProfile;
  addresses: SavedAddress[];
  orders: OrderRecord[];
  hydration: HydrationLog;
  milestoneStats: HydrationMilestoneStats;
  recentlyUnlockedBadgeIds?: MilestoneBadgeId[];
  savedIds: Set<string>;
  studentDiscountActive: boolean;
  onClose: () => void;
  onUpdateProfile: (next: UserProfile) => void;
  onLogWater: (label: string, ml: number) => void;
  onResetWater: () => void;
  onDismissMilestoneCelebration?: () => void;
  onAddAddress: (addr: Omit<SavedAddress, 'id'>) => void;
  onDeleteAddress: (id: string) => void;
  onSetDefaultAddress: (id: string) => void;
  onToggleSave: (productId: string) => void;
  onQuickViewProduct: (product: Product) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
  onReorderItems: (items: BagLineItem[], orderNumber?: string) => void;
  onCancelOrder?: (orderNumber: string, reason: string) => Promise<void> | void;
  onRequestOrderReturn?: (
    orderNumber: string,
    request: Omit<OrderReturnRequest, 'requestedAt' | 'status'>
  ) => Promise<void> | void;
  onUpdateOrderDeliveryNotes?: (
    orderNumber: string,
    notes: string,
    phone?: string,
    photoConfirmationRequested?: boolean,
    deliveryPhotoDataUrl?: string,
    ringDoorbellOnArrival?: boolean,
    deliveryPhotoDataUrls?: string[],
    entrancePin?: { lat: number; lng: number } | null,
    saveAsDefault?: boolean,
    smsStatusUpdatesEnabled?: boolean
  ) => Promise<void> | void;
  pendingReferralCode?: string | null;
  onShowToast?: (message: string) => void;
  onPreviewSharedWishlist?: (payload: SharedWishlistPayload) => void;
  onOpenAdminDashboard?: () => void;
}

export function ProfileDrawer({
  open,
  initialTab,
  profile,
  addresses,
  orders,
  hydration,
  milestoneStats,
  recentlyUnlockedBadgeIds = [],
  savedIds,
  studentDiscountActive,
  onClose,
  onUpdateProfile,
  onLogWater,
  onResetWater,
  onDismissMilestoneCelebration,
  onAddAddress,
  onDeleteAddress,
  onSetDefaultAddress,
  onToggleSave,
  onQuickViewProduct,
  onAddToBag,
  onReorderItems,
  onCancelOrder,
  onRequestOrderReturn,
  onUpdateOrderDeliveryNotes,
  pendingReferralCode,
  onShowToast,
  onPreviewSharedWishlist,
  onOpenAdminDashboard,
}: ProfileDrawerProps) {
  const {
    user,
    isAdmin,
    authLoading,
    authError,
    cloudReferrals,
    cloudSubscriptions,
    cloudAlerts,
    signInWithGoogle,
    signOutUser,
  } = useAuth();
  const [savedColorways, setSavedColorways] = useState<SavedCustomColorway[]>(
    () => loadSavedColorways()
  );
  const [removingAlertId, setRemovingAlertId] = useState<string | null>(null);
  useEffect(() => {
    const syncColorways = () => setSavedColorways(loadSavedColorways());
    syncColorways();
    window.addEventListener(COLORWAYS_UPDATED_EVENT, syncColorways);
    window.addEventListener('storage', syncColorways);
    return () => {
      window.removeEventListener(COLORWAYS_UPDATED_EVENT, syncColorways);
      window.removeEventListener('storage', syncColorways);
    };
  }, [open]);
  const activeSubscriptionsCount = useMemo(
    () => cloudSubscriptions.filter((s) => s.status !== 'cancelled').length,
    [cloudSubscriptions]
  );
  const glacierStatus = useMemo(
    () => evaluateGlacierEliteStatus(cloudReferrals.length),
    [cloudReferrals.length]
  );
  const { countryCode, currency, setCountryCode, formatPrice } = useCurrency();
  const [activeTab, setActiveTab] = useState<ProfileTab>(initialTab ?? 'overview');
  const [lifecycleDialog, setLifecycleDialog] =
    useState<OrderLifecycleDialogMode>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [draftProfile, setDraftProfile] = useState<UserProfile>(profile);
  const [trackQuery, setTrackQuery] = useState('');
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [newAddrLabel, setNewAddrLabel] = useState('Dorm Room');
  const [newAddrRecipient, setNewAddrRecipient] = useState(profile.name);
  const [newAddrStreet, setNewAddrStreet] = useState('');
  const [newAddrCity, setNewAddrCity] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [shareInitialMode, setShareInitialMode] = useState<ShareMode>('progress');
  const [shareInitialProductId, setShareInitialProductId] = useState<string | null>(null);
  const [sharingAchievement, setSharingAchievement] = useState(false);
  const [achievementShareStatus, setAchievementShareStatus] = useState<string | null>(null);
  const [confirmClearHistoryOpen, setConfirmClearHistoryOpen] = useState(false);
  const achievementStatusTimerRef = useRef<number | null>(null);

  const openShareStudio = (mode: ShareMode, productId: string | null = null) => {
    setShareInitialMode(mode);
    setShareInitialProductId(productId);
    setShareOpen(true);
  };

  const showAchievementStatus = (msg: string) => {
    setAchievementShareStatus(msg);
    if (achievementStatusTimerRef.current !== null) {
      window.clearTimeout(achievementStatusTimerRef.current);
    }
    achievementStatusTimerRef.current = window.setTimeout(() => {
      setAchievementShareStatus(null);
      achievementStatusTimerRef.current = null;
    }, 3400);
  };

  useEffect(() => {
    if (!open) {
      setConfirmClearHistoryOpen(false);
    }
  }, [open]);

  useEffect(() => {
    if (!confirmClearHistoryOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setConfirmClearHistoryOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmClearHistoryOpen]);

  useEffect(() => {
    return () => {
      if (achievementStatusTimerRef.current !== null) {
        window.clearTimeout(achievementStatusTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (open && initialTab) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!editingProfile) {
      setDraftProfile(profile);
    }
  }, [profile, editingProfile]);

  const savedProducts = PRODUCTS.filter((p) => savedIds.has(p.id));
  const savedIdsSignature = useMemo(
    () => Array.from(savedIds).sort().join(','),
    [savedIds]
  );
  const [wishlistShareBusy, setWishlistShareBusy] = useState(false);
  const [wishlistShareResult, setWishlistShareResult] =
    useState<GeneratedWishlistShareResult | null>(null);
  const [wishlistLinkCopied, setWishlistLinkCopied] = useState(false);
  const [wishlistShareError, setWishlistShareError] = useState<string | null>(
    null
  );
  const wishlistCopyTimerRef = useRef<number | null>(null);
  const [focusedTrackOrderNumber, setFocusedTrackOrderNumber] = useState<
    string | null
  >(null);
  const orderTrackingRef = useRef<HTMLDivElement | null>(null);

  const handleFocusOrderOnMap = (orderNumber: string) => {
    setFocusedTrackOrderNumber(orderNumber);
    setActiveTab('orders');
    window.requestAnimationFrame(() => {
      orderTrackingRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  };

  useEffect(() => {
    setWishlistShareResult(null);
    setWishlistLinkCopied(false);
    setWishlistShareError(null);
  }, [savedIdsSignature]);

  useEffect(() => {
    return () => {
      if (wishlistCopyTimerRef.current !== null) {
        window.clearTimeout(wishlistCopyTimerRef.current);
      }
    };
  }, []);

  const copyWishlistUrl = async (url: string) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      }
      setWishlistLinkCopied(true);
      if (wishlistCopyTimerRef.current !== null) {
        window.clearTimeout(wishlistCopyTimerRef.current);
      }
      wishlistCopyTimerRef.current = window.setTimeout(() => {
        setWishlistLinkCopied(false);
        wishlistCopyTimerRef.current = null;
      }, 2400);
      return true;
    } catch {
      return false;
    }
  };

  const handleShareWishlist = async () => {
    if (savedProducts.length === 0 || wishlistShareBusy) return;
    setWishlistShareBusy(true);
    setWishlistShareError(null);
    try {
      const displayName =
        profile.name && profile.name !== 'Guest'
          ? profile.name
          : user?.displayName || 'Waterholic Friend';
      const firstImage = savedProducts[0]?.image;
      const previewImageUrl =
        firstImage && /^https?:\/\//.test(firstImage) ? firstImage : undefined;

      const result = await generateWishlistShareLink({
        user,
        ownerName: displayName,
        productIds: savedProducts.map((p) => p.id),
        previewImageUrl,
      });
      setWishlistShareResult(result);
      const copied = await copyWishlistUrl(result.url);
      onShowToast?.(
        copied
          ? 'Public wishlist link generated & copied to clipboard!'
          : 'Public wishlist link ready to share!'
      );
    } catch {
      setWishlistShareError(
        'Could not generate a shareable link right now. Please try again.'
      );
    } finally {
      setWishlistShareBusy(false);
    }
  };

  const handleNativeShareWishlist = async () => {
    if (!wishlistShareResult) return;
    const displayName =
      profile.name && profile.name !== 'Guest'
        ? profile.name
        : user?.displayName || 'Waterholic Friend';
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${displayName}'s Waterholic Wishlist`,
          text: `Check out my ${savedProducts.length} saved Waterholic picks!`,
          url: wishlistShareResult.url,
        });
        return;
      } catch {
        // User dismissed native share sheet or unsupported; fall back to copy
      }
    }
    await copyWishlistUrl(wishlistShareResult.url);
    onShowToast?.('Wishlist link copied to clipboard!');
  };
  const hydrationPct = Math.min(
    100,
    Math.round((hydration.consumedMl / Math.max(500, profile.dailyGoalMl)) * 100)
  );
  const initials =
    profile.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'WH';

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateProfile({
      ...draftProfile,
      name: draftProfile.name.trim() || 'Waterholic Member',
      country: normalizeCountryCode(draftProfile.country),
      dailyGoalMl: Math.max(1000, Math.min(6000, Number(draftProfile.dailyGoalMl) || 2500)),
      signedIn: true,
    });
    setEditingProfile(false);
  };

  const handleCreateAddress = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAddrStreet.trim() || !newAddrCity.trim()) return;
    onAddAddress({
      label: newAddrLabel.trim() || 'Address',
      recipient: newAddrRecipient.trim() || profile.name,
      street: newAddrStreet.trim(),
      cityStateZip: newAddrCity.trim(),
      isDefault: addresses.length === 0,
    });
    setNewAddrStreet('');
    setNewAddrCity('');
    setShowAddressForm(false);
  };

  const filteredOrders = trackQuery.trim()
    ? orders.filter((o) =>
        o.orderNumber.toLowerCase().includes(trackQuery.trim().toLowerCase())
      )
    : orders;

  const frequentlyBoughtItems = useMemo<FrequentlyBoughtEntry[]>(() => {
    const productById = new Map(PRODUCTS.map((p) => [p.id, p]));
    const aggregated = new Map<
      string,
      FrequentlyBoughtEntry & { firstSeenIndex: number }
    >();
    let seenCounter = 0;

    for (const order of orders) {
      const seenInOrder = new Set<string>();
      for (const rawItem of order.items) {
        const safeQty = Math.max(1, Number(rawItem.qty) || 1);
        const existing = aggregated.get(rawItem.key);
        if (existing) {
          existing.totalQty += safeQty;
          if (!seenInOrder.has(rawItem.key)) {
            existing.orderCount += 1;
            seenInOrder.add(rawItem.key);
          }
        } else {
          seenInOrder.add(rawItem.key);
          const cleanItem: BagLineItem = {
            key: rawItem.key,
            productId: rawItem.productId,
            name: rawItem.name,
            finishId: rawItem.finishId,
            finishName: rawItem.finishName,
            finishHex: rawItem.finishHex,
            finishIsTransparent: rawItem.finishIsTransparent,
            finishFilter: rawItem.finishFilter,
            sizeLabel: rawItem.sizeLabel,
            price: rawItem.price,
            image: rawItem.image,
            qty: 1,
          };
          aggregated.set(rawItem.key, {
            key: rawItem.key,
            item: cleanItem,
            orderCount: 1,
            totalQty: safeQty,
            lastOrderDate: order.date,
            lastOrderNumber: order.orderNumber,
            catalogProduct: productById.get(rawItem.productId),
            firstSeenIndex: seenCounter++,
          });
        }
      }
    }

    return Array.from(aggregated.values())
      .sort((a, b) => {
        if (b.orderCount !== a.orderCount) return b.orderCount - a.orderCount;
        if (b.totalQty !== a.totalQty) return b.totalQty - a.totalQty;
        return a.firstSeenIndex - b.firstSeenIndex;
      })
      .map(({ firstSeenIndex: _ignored, ...entry }) => entry);
  }, [orders]);

  const totalFrequentlyBoughtUnits = useMemo(
    () => frequentlyBoughtItems.reduce((sum, entry) => sum + entry.totalQty, 0),
    [frequentlyBoughtItems]
  );

  const lifetimeSpent = orders.reduce((sum, o) => sum + o.total, 0);
  const memberTier =
    lifetimeSpent >= 60
      ? 'Glacier Elite'
      : lifetimeSpent >= 24
        ? 'Alpine Club'
        : 'Hydration Member';

  const unlockedMedalCount = useMemo(
    () => evaluateMilestones(milestoneStats).filter((m) => m.unlocked).length,
    [milestoneStats]
  );

  const bottlesSaved = Math.max(
    12,
    Math.round(milestoneStats.totalMlAllTime / 500) + orders.length * 48
  );

  const handleShareAchievement = async () => {
    if (sharingAchievement) return;
    setSharingAchievement(true);
    try {
      const result = await shareAchievementWithWebShare({
        profile,
        milestoneStats,
        bottlesSaved,
        memberTier,
        aspect: 'square',
        paletteId: 'glacial',
      });
      if (result.status === 'shared-file' || result.status === 'shared-text') {
        showAchievementStatus(result.message);
      } else if (result.status === 'fallback') {
        openShareStudio('achievement');
        showAchievementStatus(
          'Opened your Waterholic achievement card ready to save or share.'
        );
      }
    } finally {
      setSharingAchievement(false);
    }
  };

  return (
    <>
      <div
        className="drawer-backdrop"
        hidden={!open}
        onClick={onClose}
      />
      <aside
        className="profile-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-drawer-title"
        hidden={!open}
        data-lenis-prevent
      >
        <div className="drawer-header">
          <div className="profile-header-identity">
            <div className="profile-avatar" aria-hidden="true">
              {initials}
            </div>
            <div>
              <h2 id="profile-drawer-title" className="drawer-title">
                {profile.name}
              </h2>
              <div className="profile-header-meta">
                <span>{memberTier}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{unlockedMedalCount}/6 Medals</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {currency.countryName} ({currency.symbol.trim()} {currency.currencyCode})
                </span>
                {glacierStatus.isGlacierElite && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="glacier-header-badge">
                      <Snowflake size={11} aria-hidden="true" />
                      {glacierStatus.currentTier.shortLabel}
                    </span>
                  </>
                )}
                {studentDiscountActive && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="profile-perk-tag">15% .edu Active</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="profile-header-right-actions">
            {isAdmin && onOpenAdminDashboard && (
              <button
                type="button"
                className="admin-launch-pill-btn"
                data-testid="profile-admin-dashboard-btn"
                onClick={onOpenAdminDashboard}
              >
                <ShieldCheck size={14} aria-hidden="true" />
                <span>Admin</span>
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              aria-label="Close web profile"
              onClick={onClose}
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 256 256"
                fill="none"
                aria-hidden="true"
              >
                <line
                  x1="200"
                  y1="56"
                  x2="56"
                  y2="200"
                  stroke="currentColor"
                  strokeWidth="20"
                  strokeLinecap="round"
                />
                <line
                  x1="200"
                  y1="200"
                  x2="56"
                  y2="56"
                  stroke="currentColor"
                  strokeWidth="20"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </div>

        {/* Profile Navigation Tabs */}
        <div className="profile-tabs" role="tablist" aria-label="Account sections">
          {(
            [
              { id: 'overview', label: 'Profile' },
              {
                id: 'referrals',
                label:
                  cloudReferrals.length > 0
                    ? `Refer (${cloudReferrals.length})`
                    : 'Refer & Earn',
              },
              {
                id: 'subscriptions',
                label:
                  activeSubscriptionsCount > 0
                    ? `Refills (${activeSubscriptionsCount})`
                    : 'Refills',
              },
              { id: 'orders', label: `Orders (${orders.length})` },
              { id: 'reorder', label: 'Reorder History' },
              { id: 'addresses', label: `Addresses (${addresses.length})` },
              { id: 'wishlist', label: `Saved (${savedProducts.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`profile-tab-btn${activeTab === tab.id ? ' is-active' : ''}`}
              data-testid={`profile-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="drawer-body profile-body" data-lenis-prevent>
          {/* TAB 1: PROFILE OVERVIEW & DAILY HYDRATION TRACKER */}
          {activeTab === 'overview' && (
            <div className="profile-stack">
              {/* Google Cloud Account Sign-In & Sync */}
              <div className="profile-card profile-cloud-card">
                <div className="profile-cloud-row">
                  <div className="profile-cloud-info">
                    <span className="profile-cloud-icon" aria-hidden="true">
                      <Cloud size={17} />
                    </span>
                    <div>
                      <h3>
                        {user
                          ? `Signed in as ${user.displayName || user.email}`
                          : 'Sync Your Waterholic Profile'}
                      </h3>
                      <p className="profile-muted">
                        {user
                          ? 'Your hydration logs, saved gear, orders & AI Studio creations stay synced across devices.'
                          : 'Sign in with Google to save hydration progress, orders, wishlist & AI bottle designs to the cloud.'}
                      </p>
                    </div>
                  </div>
                  {user ? (
                    <button
                      type="button"
                      className="btn-card-ghost"
                      onClick={() => void signOutUser()}
                    >
                      <LogOut size={14} aria-hidden="true" />
                      Sign Out
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-card-primary"
                      disabled={authLoading}
                      onClick={() => void signInWithGoogle().catch(() => {})}
                    >
                      <LogIn size={14} aria-hidden="true" />
                      {authLoading ? 'Loading...' : 'Sign in with Google'}
                    </button>
                  )}
                </div>
                {authError && (
                  <p className="creativelab-error" role="alert">
                    {authError}
                  </p>
                )}
              </div>

              {/* Compact Refer a Friend & Glacier Elite Status Card */}
              <div className="profile-card glacier-overview-teaser">
                <div className="glacier-teaser-row">
                  <div className="glacier-teaser-info">
                    <span className="glacier-teaser-icon" aria-hidden="true">
                      <Snowflake size={16} />
                    </span>
                    <div>
                      <span className="order-tracking-kicker">
                        {glacierStatus.isGlacierElite
                          ? `Glacier Elite · Tier ${glacierStatus.currentTier.level}`
                          : 'Refer a Friend'}
                      </span>
                      <h3 className="tabular-nums">
                        {glacierStatus.isGlacierElite
                          ? `${glacierStatus.currentTier.name} (${cloudReferrals.length} ${
                              cloudReferrals.length === 1 ? 'friend' : 'friends'
                            })`
                          : 'Unlock Glacier Elite Badge Tiers'}
                      </h3>
                      <p className="profile-muted">
                        {glacierStatus.nextTier
                          ? `Share your unique link — ${glacierStatus.referralsToNext} more ${
                              glacierStatus.referralsToNext === 1 ? 'friend' : 'friends'
                            } unlocks ${glacierStatus.nextTier.shortLabel}.`
                          : 'Maximum Sovereign Glacier Elite tier unlocked.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-card-secondary glacier-teaser-btn"
                    onClick={() => setActiveTab('referrals')}
                  >
                    Invite
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Compact Latest Order Status Summary */}
              {orders.length > 0 && (() => {
                const latestOrder =
                  orders.find(
                    (o) => o.orderState !== 'cancelled' && o.statusStep < 4
                  ) ?? orders[0];
                const isLatestActive =
                  latestOrder.orderState !== 'cancelled' &&
                  latestOrder.statusStep < 4;
                const latestStage =
                  ORDER_TRACKING_STAGES.find(
                    (s) => s.step === latestOrder.statusStep
                  ) ?? ORDER_TRACKING_STAGES[0];
                return (
                  <div className="profile-card profile-latest-order-card">
                    <div className="profile-latest-order-head">
                      <div className="profile-latest-order-title-wrap">
                        <span className="profile-latest-order-icon" aria-hidden="true">
                          <Truck size={15} />
                        </span>
                        <div>
                          <span className="order-tracking-kicker">
                            {isLatestActive
                              ? 'Active Order Status'
                              : 'Latest Order Status'}
                          </span>
                          <h3 className="tabular-nums">
                            #{latestOrder.orderNumber} · {latestStage.label}
                          </h3>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-card-secondary profile-latest-order-btn"
                        onClick={() =>
                          handleFocusOrderOnMap(latestOrder.orderNumber)
                        }
                      >
                        {isLatestActive ? 'Live Map' : 'Track & Map'}
                        <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    </div>
                    {latestOrder.orderState !== 'cancelled' && (
                      <OrderStatusTracker
                        orderNumber={latestOrder.orderNumber}
                        statusStep={latestOrder.statusStep}
                        compact
                        isCloudSynced={Boolean(user)}
                      />
                    )}
                    <p className="profile-muted profile-latest-order-sub">
                      {latestStage.headline} · {latestOrder.address}
                    </p>
                  </div>
                );
              })()}

              {/* Daily Hydration Goal Tracker */}
              <div className="profile-card">
                <div className="profile-card-head">
                  <div>
                    <h3>Daily Hydration Tracker</h3>
                    <p className="profile-muted tabular-nums">
                      {hydration.consumedMl.toLocaleString()} ml of{' '}
                      {profile.dailyGoalMl.toLocaleString()} ml daily goal
                    </p>
                  </div>
                  <button
                    type="button"
                    className="bag-remove-btn"
                    disabled={
                      hydration.entries.length === 0 &&
                      hydration.consumedMl === 0
                    }
                    onClick={() => setConfirmClearHistoryOpen(true)}
                  >
                    Reset day
                  </button>
                </div>

                <div className="hydration-tracker-hero">
                  <HydrationProgressRing
                    consumedMl={hydration.consumedMl}
                    dailyGoalMl={profile.dailyGoalMl}
                    size={86}
                    variant="surface"
                    isVisible={open && activeTab === 'overview'}
                    subLabel={hydrationPct >= 100 ? 'DONE' : 'GOAL'}
                  />

                  <div className="hydration-tracker-summary">
                    <div className="hydration-tracker-readout tabular-nums">
                      <strong>{hydration.consumedMl.toLocaleString()} ml</strong>
                      <span>
                        {hydrationPct >= 100
                          ? 'Daily target complete'
                          : `${Math.max(
                              0,
                              profile.dailyGoalMl - hydration.consumedMl
                            ).toLocaleString()} ml left today`}
                      </span>
                    </div>
                    <div className="hydration-progress-track" aria-hidden="true">
                      <div
                        className="hydration-progress-fill"
                        style={{ width: `${hydrationPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="hydration-quick-row">
                  <button
                    type="button"
                    className="hydration-add-btn"
                    onClick={() => onLogWater('Glass of Water', 250)}
                  >
                    +250 ml Glass
                  </button>
                  <button
                    type="button"
                    className="hydration-add-btn"
                    onClick={() => onLogWater('Bottle Refill', 500)}
                  >
                    +500 ml Refill
                  </button>
                  <button
                    type="button"
                    className="hydration-add-btn"
                    onClick={() => onLogWater('Waterholic Flask', 950)}
                  >
                    +950 ml Flask
                  </button>
                </div>

                {hydration.entries.length > 0 && (
                  <div className="hydration-log-list">
                    <div className="hydration-log-header">
                      <span className="hydration-log-title tabular-nums">
                        Today&apos;s Hydration Log ({hydration.entries.length})
                      </span>
                      <button
                        type="button"
                        className="hydration-clear-history-btn"
                        data-testid="clear-hydration-history-btn"
                        onClick={() => setConfirmClearHistoryOpen(true)}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                        Clear History
                      </button>
                    </div>
                    {hydration.entries.slice(0, 4).map((entry) => (
                      <div key={entry.id} className="hydration-log-row tabular-nums">
                        <span>{entry.label}</span>
                        <span>
                          +{entry.ml} ml · {entry.time}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="hydration-share-bar">
                  <button
                    type="button"
                    className="btn-card-primary hydration-share-btn"
                    onClick={() => openShareStudio('progress')}
                  >
                    Share your Hydration
                  </button>
                  <button
                    type="button"
                    className="btn-card-secondary"
                    onClick={() =>
                      openShareStudio('product', savedProducts[0]?.id ?? null)
                    }
                  >
                    Share Favorite Bottle
                  </button>
                </div>
              </div>

              {/* Smart Hydration Reminders & Glacier Elite Streak Freeze */}
              <HydrationRemindersCard
                profile={profile}
                todayDateKey={hydration.dateKey}
                streakDays={milestoneStats.currentStreakDays}
                onUpdateProfile={onUpdateProfile}
                onShowToast={onShowToast}
              />

              {/* Weekly Hydration Trends (Last 7 Days, Recharts) */}
              {open && (
                <WeeklyHydrationChart
                  dailyTotals={milestoneStats.dailyTotals}
                  todayKey={hydration.dateKey}
                  todayConsumedMl={hydration.consumedMl}
                  dailyGoalMl={profile.dailyGoalMl}
                />
              )}

              {/* Spending Analytics (Monthly Order Spend & Total Volume Purchased, Recharts) */}
              {open && (
                <SpendingAnalyticsChart
                  orders={orders}
                  onOpenOrders={() => setActiveTab('orders')}
                  onBrowseCatalog={() => {
                    onClose();
                    window.requestAnimationFrame(() => {
                      document
                        .getElementById('catalog')
                        ?.scrollIntoView({ behavior: 'smooth' });
                    });
                  }}
                />
              )}

              {/* Weekly Hydration Route Map with Web Share API Image Sharing */}
              {open && (
                <HydrationMap
                  memberName={profile.name}
                  dailyTotals={milestoneStats.dailyTotals}
                  todayKey={hydration.dateKey}
                  todayConsumedMl={hydration.consumedMl}
                  dailyGoalMl={profile.dailyGoalMl}
                  streakDays={milestoneStats.currentStreakDays}
                />
              )}

              {/* Milestone Badges & Dynamic Animated SVG Medals */}
              <MilestoneBadgesPanel
                stats={milestoneStats}
                recentlyUnlockedIds={recentlyUnlockedBadgeIds}
                onLogWater={onLogWater}
                onDismissCelebration={onDismissMilestoneCelebration}
                onShareAchievement={() => void handleShareAchievement()}
                onPreviewAchievementCard={() => openShareStudio('achievement')}
                isSharingAchievement={sharingAchievement}
                shareAchievementStatus={achievementShareStatus}
              />

              {/* Account Stats Summary */}
              <div className="profile-stats-grid tabular-nums">
                <div className="profile-stat-box">
                  <span className="profile-stat-num">{orders.length}</span>
                  <span className="profile-stat-lbl">Orders</span>
                </div>
                <div className="profile-stat-box">
                  <span className="profile-stat-num">{savedProducts.length}</span>
                  <span className="profile-stat-lbl">Saved</span>
                </div>
                <div className="profile-stat-box">
                  <span className="profile-stat-num">{bottlesSaved}</span>
                  <span className="profile-stat-lbl">Bottles Saved</span>
                </div>
              </div>

              {/* Member Details / Edit Profile Form */}
              <div className="profile-card">
                <div className="profile-card-head">
                  <h3>Member Details</h3>
                  {!editingProfile && (
                    <button
                      type="button"
                      className="btn-card-secondary"
                      onClick={() => {
                        setDraftProfile(profile);
                        setEditingProfile(true);
                      }}
                    >
                      Edit Profile
                    </button>
                  )}
                </div>

                {editingProfile ? (
                  <form className="checkout-form" onSubmit={handleSaveProfile}>
                    <div className="form-field">
                      <label htmlFor="prof-name">Full Name</label>
                      <input
                        id="prof-name"
                        type="text"
                        required
                        value={draftProfile.name}
                        onChange={(e) =>
                          setDraftProfile({ ...draftProfile, name: e.target.value })
                        }
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="prof-email">Email Address</label>
                      <input
                        id="prof-email"
                        type="email"
                        required
                        value={draftProfile.email}
                        onChange={(e) =>
                          setDraftProfile({ ...draftProfile, email: e.target.value })
                        }
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="prof-phone">Phone Number</label>
                      <input
                        id="prof-phone"
                        type="tel"
                        value={draftProfile.phone}
                        onChange={(e) =>
                          setDraftProfile({ ...draftProfile, phone: e.target.value })
                        }
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="prof-uni">College / University (Optional)</label>
                      <input
                        id="prof-uni"
                        type="text"
                        placeholder="e.g. University of Colorado"
                        value={draftProfile.university}
                        onChange={(e) =>
                          setDraftProfile({
                            ...draftProfile,
                            university: e.target.value,
                          })
                        }
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="prof-goal">Daily Water Goal (ml)</label>
                      <input
                        id="prof-goal"
                        type="number"
                        min={1000}
                        max={6000}
                        step={250}
                        value={draftProfile.dailyGoalMl}
                        onChange={(e) =>
                          setDraftProfile({
                            ...draftProfile,
                            dailyGoalMl: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="prof-country">Country &amp; Pricing Currency</label>
                      <select
                        id="prof-country"
                        className="filter-select"
                        value={normalizeCountryCode(draftProfile.country)}
                        onChange={(e) =>
                          setDraftProfile({
                            ...draftProfile,
                            country: normalizeCountryCode(e.target.value),
                          })
                        }
                      >
                        {COUNTRY_CURRENCIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.countryName} ({c.symbol.trim()} {c.currencyCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="prof-color">Preferred Bottle Colour</label>
                      <select
                        id="prof-color"
                        className="filter-select"
                        value={draftProfile.preferredColor}
                        onChange={(e) =>
                          setDraftProfile({
                            ...draftProfile,
                            preferredColor: e.target.value,
                          })
                        }
                      >
                        <option value="Ocean Blue">Ocean Blue</option>
                        <option value="Rose Pink">Rose Pink</option>
                        <option value="Transparent">Transparent</option>
                        <option value="Alpine Sage">Alpine Sage</option>
                        <option value="Basalt Black">Basalt Black</option>
                        <option value="Glacier Silver">Glacier Silver</option>
                      </select>
                    </div>
                    <div className="profile-form-actions">
                      <button
                        type="button"
                        className="btn-card-secondary"
                        onClick={() => setEditingProfile(false)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn-card-primary">
                        Save Changes
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="profile-country-switcher">
                      <label
                        htmlFor="prof-quick-country"
                        className="profile-country-label"
                      >
                        <Globe size={14} aria-hidden="true" />
                        <span>Country &amp; Currency</span>
                      </label>
                      <select
                        id="prof-quick-country"
                        className="filter-select profile-country-select"
                        aria-label="Select country and pricing currency"
                        value={countryCode}
                        onChange={(e) =>
                          setCountryCode(e.target.value as CountryCode)
                        }
                      >
                        {COUNTRY_CURRENCIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.countryName} ({c.symbol.trim()} {c.currencyCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="modal-specs-table">
                      <div className="modal-spec-row">
                        <span>Email</span>
                        <span>{profile.email}</span>
                      </div>
                      <div className="modal-spec-row">
                        <span>Phone</span>
                        <span className="tabular-nums">{profile.phone || 'Not set'}</span>
                      </div>
                      <div className="modal-spec-row">
                        <span>Campus</span>
                        <span>{profile.university || 'Not set'}</span>
                      </div>
                      <div className="modal-spec-row">
                        <span>Preferred Colour</span>
                        <span>{profile.preferredColor}</span>
                      </div>
                      <div className="modal-spec-row">
                        <span>Member Since</span>
                        <span>{profile.memberSince}</span>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: ORDER HISTORY & LIVE TRACKING */}
          {activeTab === 'orders' && (
            <div className="profile-stack">
              {orders.length > 0 && (
                <div ref={orderTrackingRef}>
                  <OrderTrackingPanel
                    orders={orders}
                    formatPrice={formatPrice}
                    focusedOrderNumber={focusedTrackOrderNumber}
                    isVisible={open}
                    defaultPhone={profile.phone}
                    defaultDeliveryInstructions={profile.defaultDeliveryInstructions}
                    onUpdateDeliveryNotes={onUpdateOrderDeliveryNotes}
                    onReorderItems={onReorderItems}
                  />
                </div>
              )}

              <div className="order-track-search">
                <input
                  type="search"
                  className="catalog-search-input"
                  style={{ paddingLeft: '14px' }}
                  placeholder="Filter by Order ID (e.g. WH-4821)..."
                  aria-label="Track order by ID"
                  value={trackQuery}
                  onChange={(e) => setTrackQuery(e.target.value)}
                />
              </div>

              {filteredOrders.length === 0 ? (
                <div className="profile-empty-box">
                  <p>
                    {orders.length === 0
                      ? 'You have not placed an order yet. Completed checkouts will appear here with live shipment tracking.'
                      : 'No order matches that ID.'}
                  </p>
                  <a
                    href="#catalog"
                    className="btn btn-primary btn-sm"
                    onClick={onClose}
                  >
                    Shop Waterholic
                  </a>
                </div>
              ) : (
                filteredOrders.map((order) => {
                  const state = order.orderState ?? 'active';
                  const isCancelled = state === 'cancelled';
                  const isReturnOrReplace =
                    state === 'return_requested' ||
                    state === 'replacement_requested';
                  const canCancel =
                    state === 'active' &&
                    order.statusStep < 4 &&
                    Boolean(onCancelOrder);
                  const canReturn =
                    state === 'active' &&
                    order.statusStep === 4 &&
                    Boolean(onRequestOrderReturn);

                  return (
                  <article
                    key={order.orderNumber}
                    className={`order-history-card${isCancelled ? ' is-cancelled' : ''}`}
                  >
                    <div className="order-history-top">
                      <div>
                        <strong className="tabular-nums">
                          Order #{order.orderNumber}
                        </strong>
                        <div className="profile-muted">
                          {order.date} ·{' '}
                          {getPaymentMethodLabel(
                            order.paymentMethod,
                            order.paymentSummary
                          )}
                        </div>
                        {order.transactionId && (
                          <div className="order-history-txn">
                            Ref: {order.transactionId}
                          </div>
                        )}
                      </div>
                      <span className="order-history-total tabular-nums">
                        {formatPrice(order.total)}
                      </span>
                    </div>

                    {isCancelled ? (
                      <div className="order-lifecycle-banner is-cancelled">
                        <strong>
                          Order Cancelled
                          {order.cancelledAt ? ` · ${order.cancelledAt}` : ''}
                        </strong>
                        {order.cancellationReason && (
                          <span>Reason: {order.cancellationReason}</span>
                        )}
                      </div>
                    ) : (
                      <>
                        <OrderStatusTracker
                          orderNumber={order.orderNumber}
                          statusStep={order.statusStep}
                          isCloudSynced={Boolean(user)}
                        />
                        {isReturnOrReplace && order.returnRequest && (
                          <div className="order-lifecycle-banner is-return">
                            <strong>
                              {order.returnRequest.type === 'replacement'
                                ? 'Free Replacement Scheduled'
                                : 'Return & Refund Requested'}
                            </strong>
                            <span>
                              Pickup: {order.returnRequest.pickupSlot} ·{' '}
                              {order.returnRequest.reason}
                            </span>
                          </div>
                        )}
                      </>
                    )}

                    <div className="order-items-mini">
                      {order.items.map((item) => {
                        const hasGift =
                          item.gift?.enabled &&
                          (item.gift.giftWrap ||
                            Boolean(item.gift.message?.trim()) ||
                            Boolean(item.gift.recipientName?.trim()));
                        const wrapFee =
                          item.gift?.enabled && item.gift.giftWrap
                            ? (item.gift.wrapFee || 5) * item.qty
                            : 0;
                        return (
                          <div key={item.key} className="order-mini-entry">
                            <div className="order-mini-row tabular-nums">
                              <span>
                                {item.qty}× {item.name} ({item.finishName})
                              </span>
                              <span>{formatPrice(item.price * item.qty + wrapFee)}</span>
                            </div>
                            {hasGift && item.gift && (
                              <div className="order-mini-gift">
                                <Gift size={12} aria-hidden="true" />
                                <span>
                                  {item.gift.giftWrap
                                    ? `${getGiftWrapLabel(item.gift.wrapStyle)}`
                                    : 'Gift Card'}
                                  {item.gift.recipientName?.trim()
                                    ? ` · To ${item.gift.recipientName.trim()}`
                                    : ''}
                                  {item.gift.message?.trim()
                                    ? `: “${item.gift.message.trim()}”`
                                    : ''}
                                </span>
                              </div>
                            )}
                            {item.specialInstructions?.trim() && (
                              <div className="order-mini-note">
                                <ClipboardList size={12} aria-hidden="true" />
                                <span>
                                  Instructions: {item.specialInstructions.trim()}
                                </span>
                              </div>
                            )}
                            {item.allergyInfo?.trim() && (
                              <div className="order-mini-note is-allergy">
                                <AlertTriangle size={12} aria-hidden="true" />
                                <span>
                                  Allergy Info: {item.allergyInfo.trim()}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="order-history-footer">
                      <span className="profile-muted">
                        Ship to: {order.address}
                      </span>
                      <div className="order-history-actions">
                        {state === 'active' && order.statusStep < 4 && (
                          <button
                            type="button"
                            className="btn-card-secondary order-live-map-btn"
                            onClick={() =>
                              handleFocusOrderOnMap(order.orderNumber)
                            }
                          >
                            <Navigation size={12} aria-hidden="true" />
                            Live Map
                          </button>
                        )}
                        {canCancel && (
                          <button
                            type="button"
                            className="btn-card-secondary order-cancel-btn"
                            onClick={() =>
                              setLifecycleDialog({ kind: 'cancel', order })
                            }
                          >
                            Cancel Order
                          </button>
                        )}
                        {canReturn && (
                          <button
                            type="button"
                            className="btn-card-secondary order-return-btn"
                            onClick={() =>
                              setLifecycleDialog({ kind: 'return', order })
                            }
                          >
                            Return / Replace
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-card-secondary order-receipt-btn"
                          onClick={() =>
                            downloadOrderInvoicePng(order, formatPrice)
                          }
                        >
                          <Download size={13} aria-hidden="true" />
                          Receipt
                        </button>
                        <button
                          type="button"
                          className="btn-card-primary order-quick-reorder-btn"
                          aria-label={`Quick reorder all items from Order #${order.orderNumber}`}
                          onClick={(e) => {
                            triggerAddToBagHaptic(e.currentTarget);
                            onReorderItems(order.items, order.orderNumber);
                            onClose();
                          }}
                        >
                          <RotateCcw size={13} aria-hidden="true" />
                          Quick Reorder
                        </button>
                      </div>
                    </div>
                  </article>
                  );
                })
              )}
              <WarrantyCareCard />
            </div>
          )}

          {/* TAB 3: REORDER HISTORY (FREQUENTLY BOUGHT ITEMS) */}
          {activeTab === 'reorder' && (
            <div className="profile-stack">
              <div className="profile-card reorder-history-summary">
                <div className="profile-card-head">
                  <div>
                    <h3>Frequently Bought Items</h3>
                    <p className="profile-muted">
                      Ranked by purchase frequency across your past orders for
                      one-tap restocking.
                    </p>
                  </div>
                </div>
                {frequentlyBoughtItems.length > 0 && (
                  <div className="reorder-history-stats tabular-nums">
                    <span>
                      {frequentlyBoughtItems.length}{' '}
                      {frequentlyBoughtItems.length === 1
                        ? 'unique product'
                        : 'unique products'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {totalFrequentlyBoughtUnits}{' '}
                      {totalFrequentlyBoughtUnits === 1 ? 'unit' : 'units'}{' '}
                      ordered
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {orders.length}{' '}
                      {orders.length === 1 ? 'order' : 'orders'}
                    </span>
                  </div>
                )}
              </div>

              {frequentlyBoughtItems.length === 0 ? (
                <div className="profile-empty-box">
                  <p>
                    You haven&apos;t purchased any items yet. Once you place an
                    order, your frequently bought bottles and accessories will
                    appear here for instant reordering.
                  </p>
                  <a
                    href="#catalog"
                    className="btn btn-primary btn-sm"
                    onClick={onClose}
                  >
                    Browse Catalog
                  </a>
                </div>
              ) : (
                <div className="reorder-history-list">
                  {frequentlyBoughtItems.map((entry) => {
                    const { item, catalogProduct } = entry;
                    return (
                      <article
                        key={entry.key}
                        className="profile-card reorder-history-card"
                      >
                        <BottleColorImage
                          src={item.image}
                          alt={item.name}
                          maxDimension={220}
                          className="reorder-history-thumb"
                          finish={
                            item.finishHex
                              ? {
                                  id: item.finishId ?? item.finishName,
                                  hex: item.finishHex,
                                  isTransparent: item.finishIsTransparent,
                                  filter: item.finishFilter,
                                }
                              : undefined
                          }
                        />
                        <div className="reorder-history-info">
                          <div className="reorder-history-top">
                            {catalogProduct ? (
                              <button
                                type="button"
                                className="reorder-history-name-btn"
                                onClick={() => {
                                  onQuickViewProduct(catalogProduct);
                                  onClose();
                                }}
                              >
                                {item.name}
                              </button>
                            ) : (
                              <div className="reorder-history-name">
                                {item.name}
                              </div>
                            )}
                            <span className="reorder-history-price tabular-nums">
                              {formatPrice(item.price)}
                            </span>
                          </div>

                          <div className="reorder-history-variant">
                            <span>{item.finishName}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.sizeLabel}</span>
                          </div>

                          <div className="reorder-history-freq tabular-nums">
                            <span className="reorder-history-count">
                              Ordered {entry.orderCount}×
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {entry.totalQty}{' '}
                              {entry.totalQty === 1 ? 'unit' : 'units'} total
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Last bought {entry.lastOrderDate}</span>
                          </div>

                          <div className="reorder-history-actions">
                            <button
                              type="button"
                              className="btn-card-primary order-quick-reorder-btn"
                              aria-label={`Quick reorder ${item.name} (${item.finishName}, ${item.sizeLabel})`}
                              onClick={(e) => {
                                triggerAddToBagHaptic(e.currentTarget);
                                onReorderItems([{ ...item, qty: 1 }]);
                                onClose();
                              }}
                            >
                              <RotateCcw size={13} aria-hidden="true" />
                              Quick Reorder
                            </button>
                            {catalogProduct && (
                              <button
                                type="button"
                                className="btn-card-secondary"
                                onClick={() => {
                                  onQuickViewProduct(catalogProduct);
                                  onClose();
                                }}
                              >
                                Details
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: SAVED SHIPPING ADDRESSES */}
          {activeTab === 'addresses' && (
            <div className="profile-stack">
              <div className="profile-card-head">
                <h3>Saved Addresses</h3>
                <button
                  type="button"
                  className="btn-card-primary"
                  onClick={() => setShowAddressForm((v) => !v)}
                >
                  {showAddressForm ? 'Close Form' : '+ Add Address'}
                </button>
              </div>

              {showAddressForm && (
                <form
                  className="profile-card checkout-form"
                  onSubmit={handleCreateAddress}
                >
                  <div className="form-field">
                    <label htmlFor="addr-label">Label</label>
                    <input
                      id="addr-label"
                      type="text"
                      required
                      placeholder="Dorm Room, Home, Campus Mailroom"
                      value={newAddrLabel}
                      onChange={(e) => setNewAddrLabel(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="addr-recipient">Recipient Name</label>
                    <input
                      id="addr-recipient"
                      type="text"
                      required
                      value={newAddrRecipient}
                      onChange={(e) => setNewAddrRecipient(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="addr-street">Street / Dorm Building</label>
                    <input
                      id="addr-street"
                      type="text"
                      required
                      placeholder="214 Baker Hall, Room 308"
                      value={newAddrStreet}
                      onChange={(e) => setNewAddrStreet(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="addr-city">City, State & ZIP</label>
                    <input
                      id="addr-city"
                      type="text"
                      required
                      placeholder="Boulder, CO 80309"
                      value={newAddrCity}
                      onChange={(e) => setNewAddrCity(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn-card-primary">
                    Save Address
                  </button>
                </form>
              )}

              {addresses.map((addr) => (
                <div key={addr.id} className="profile-card address-card">
                  <div className="address-card-head">
                    <strong>
                      {addr.label}
                      {addr.isDefault && (
                        <span className="profile-perk-tag"> · Default</span>
                      )}
                    </strong>
                    <div className="address-actions">
                      {!addr.isDefault && (
                        <button
                          type="button"
                          className="bag-remove-btn"
                          onClick={() => onSetDefaultAddress(addr.id)}
                        >
                          Set Default
                        </button>
                      )}
                      {addresses.length > 1 && (
                        <button
                          type="button"
                          className="bag-remove-btn"
                          onClick={() => onDeleteAddress(addr.id)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="profile-muted">
                    {addr.recipient}
                    <br />
                    {addr.street}
                    <br />
                    {addr.cityStateZip}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* TAB 4: SAVED WISHLIST, CUSTOM COLORWAYS & RESTOCK ALERTS */}
          {activeTab === 'wishlist' && (
            <div className="profile-stack">
              {/* Saved Custom 3D Studio Colorways */}
              <div
                className="profile-card saved-colorways-card"
                data-testid="profile-saved-colorways-card"
              >
                <div className="saved-section-head">
                  <div className="saved-section-title">
                    <Palette size={15} aria-hidden="true" />
                    <strong>Saved Custom Colorways ({savedColorways.length})</strong>
                  </div>
                  <a
                    href="#studio-3d"
                    className="saved-section-link"
                    onClick={onClose}
                  >
                    Open 3D Studio
                  </a>
                </div>
                {savedColorways.length === 0 ? (
                  <p className="saved-section-empty">
                    Customize a finish, size, and laser engraving in the 3D Studio and tap Save Colorway to keep it here.
                  </p>
                ) : (
                  <div className="saved-colorways-list">
                    {savedColorways.map((cw) => (
                      <div key={cw.id} className="saved-colorway-row">
                        <span
                          className={`saved-colorway-swatch${cw.isGlass ? ' swatch-transparent' : ''}`}
                          style={cw.isGlass ? undefined : { background: cw.finishHex }}
                          aria-hidden="true"
                        />
                        <div className="saved-colorway-info">
                          <strong>{cw.label}</strong>
                          <span>
                            {cw.finishLabel} · {cw.sizeLabel}
                            {cw.engravingText ? ` · “${cw.engravingText}” (${cw.engravingFont ?? 'sans'})` : ''}
                            {cw.showBoot ? ' · Silicone Boot' : ''}
                          </span>
                        </div>
                        <div className="saved-colorway-actions">
                          <button
                            type="button"
                            className="saved-colorway-bag-btn"
                            aria-label={`Add ${cw.label} to bag`}
                            onClick={() => {
                              const flagship =
                                PRODUCTS.find((p) => p.id === 'waterholic-flagship-flask') ??
                                PRODUCTS[0];
                              onAddToBag({
                                product: flagship,
                                finish: {
                                  id: cw.finishId,
                                  name: cw.finishLabel,
                                  hex: cw.finishHex,
                                  isTransparent: cw.isGlass,
                                },
                                sizeLabel: cw.sizeLabel,
                                unitPrice: cw.priceUsd,
                                qty: 1,
                                engravingText: cw.engravingText,
                              });
                              onShowToast?.(`Added ${cw.label} to your bag.`);
                            }}
                          >
                            <ShoppingBag size={13} aria-hidden="true" />
                            <span>Add</span>
                          </button>
                          <button
                            type="button"
                            className="saved-colorway-del-btn"
                            aria-label={`Delete saved colorway ${cw.label}`}
                            onClick={() => {
                              setSavedColorways(deleteSavedColorway(cw.id));
                              onShowToast?.('Removed saved colorway.');
                            }}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Active Restock & Price Drop Alerts */}
              <div
                className="profile-card restock-alerts-card"
                data-testid="profile-restock-alerts-card"
              >
                <div className="saved-section-head">
                  <div className="saved-section-title">
                    <Bell size={15} aria-hidden="true" />
                    <strong>Restock &amp; Drop Alerts ({cloudAlerts.length})</strong>
                  </div>
                </div>
                {!user ? (
                  <p className="saved-section-empty">
                    Sign in with Google to receive instant restock and price-drop alerts on your saved finishes.
                  </p>
                ) : cloudAlerts.length === 0 ? (
                  <p className="saved-section-empty">
                    No active alerts yet. Open any product card to subscribe to Restock, Price Drop, or Limited Drop alerts.
                  </p>
                ) : (
                  <div className="restock-alerts-list">
                    {cloudAlerts.map((alert) => (
                      <div key={alert.id} className="restock-alert-row">
                        <div className="restock-alert-info">
                          <span className={`restock-alert-chip is-${alert.alertType}`}>
                            {alert.alertType === 'restock'
                              ? 'Restock'
                              : alert.alertType === 'price_drop'
                                ? 'Price Drop'
                                : 'Limited Drop'}
                          </span>
                          <strong>{alert.productName}</strong>
                          <span>
                            {alert.finishName} · Target {formatPrice(alert.targetPrice)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="saved-colorway-del-btn"
                          disabled={removingAlertId === alert.id}
                          aria-label={`Remove alert for ${alert.productName}`}
                          onClick={async () => {
                            setRemovingAlertId(alert.id);
                            try {
                              await deleteProductAlertInCloud(user, alert.id);
                              onShowToast?.(`Removed alert for ${alert.productName}.`);
                            } catch {
                              onShowToast?.('Could not remove alert right now.');
                            } finally {
                              setRemovingAlertId(null);
                            }
                          }}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {savedProducts.length === 0 ? (
                <div
                  className="profile-empty-box profile-empty-box--wishlist"
                  data-testid="wishlist-empty-state"
                >
                  <div
                    className="wishlist-empty-illustration"
                    aria-hidden="true"
                  >
                    <svg
                      viewBox="0 0 180 144"
                      fill="none"
                      xmlns="http://www.w3.org/2000/svg"
                      className="wishlist-empty-svg"
                    >
                      <defs>
                        <linearGradient
                          id="whEmptyBg"
                          x1="28"
                          y1="14"
                          x2="152"
                          y2="132"
                          gradientUnits="userSpaceOnUse"
                        >
                          <stop offset="0%" stopColor="currentColor" stopOpacity="0.14" />
                          <stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
                        </linearGradient>
                        <linearGradient
                          id="whBottleFill"
                          x1="68"
                          y1="32"
                          x2="112"
                          y2="122"
                          gradientUnits="userSpaceOnUse"
                        >
                          <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
                          <stop offset="100%" stopColor="currentColor" stopOpacity="0.08" />
                        </linearGradient>
                      </defs>

                      {/* Soft circular glacier backdrop */}
                      <circle cx="90" cy="74" r="56" fill="url(#whEmptyBg)" />

                      {/* Subtle alpine mountain ridge behind bottle */}
                      <path
                        d="M36 108L60 78L76 95L102 64L124 89L144 108"
                        stroke="currentColor"
                        strokeOpacity="0.22"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />

                      {/* Ground shadow */}
                      <ellipse
                        cx="88"
                        cy="122"
                        rx="30"
                        ry="5.5"
                        fill="currentColor"
                        fillOpacity="0.12"
                      />

                      {/* Insulated Waterholic bottle body */}
                      <rect
                        x="72"
                        y="26"
                        width="32"
                        height="11"
                        rx="4"
                        fill="currentColor"
                        fillOpacity="0.26"
                        stroke="currentColor"
                        strokeWidth="2.2"
                      />
                      <path
                        d="M78 26V21.5C78 18.46 80.46 16 83.5 16H92.5C95.54 16 98 18.46 98 21.5V26"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                      <path
                        d="M68 50C68 42.5 72.5 38 77 37H99C103.5 38 108 42.5 108 50V111C108 115.97 103.97 120 99 120H77C72.03 120 68 115.97 68 111V50Z"
                        fill="url(#whBottleFill)"
                        stroke="currentColor"
                        strokeWidth="2.3"
                        strokeLinejoin="round"
                      />
                      {/* Glossy specular highlight on bottle */}
                      <path
                        d="M76 54V104"
                        stroke="currentColor"
                        strokeOpacity="0.35"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                      />
                      {/* Minimal water wave emblem on bottle */}
                      <path
                        d="M79 80C82 77 85 77 88 80C91 83 94 83 97 80"
                        stroke="currentColor"
                        strokeOpacity="0.6"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />

                      {/* Floating heart badge */}
                      <g className="wishlist-empty-heart">
                        <circle
                          cx="120"
                          cy="48"
                          r="17"
                          className="wishlist-empty-heart-bg"
                        />
                        <path
                          d="M120 55.6L118.85 54.55C114.75 50.83 112 48.34 112 45.3C112 42.81 113.95 40.86 116.44 40.86C117.85 40.86 119.2 41.52 120 42.55C120.8 41.52 122.15 40.86 123.56 40.86C126.05 40.86 128 42.81 128 45.3C128 48.34 125.25 50.83 121.15 54.56L120 55.6Z"
                          className="wishlist-empty-heart-icon"
                        />
                      </g>

                      {/* Decorative water droplets & sparkle */}
                      <path
                        d="M47 46C47 46 42.5 51.5 42.5 54.5C42.5 57 44.5 59 47 59C49.5 59 51.5 57 51.5 54.5C51.5 51.5 47 46 47 46Z"
                        fill="currentColor"
                        fillOpacity="0.22"
                        stroke="currentColor"
                        strokeOpacity="0.55"
                        strokeWidth="1.6"
                      />
                      <circle cx="138" cy="78" r="3" fill="currentColor" fillOpacity="0.28" />
                      <circle cx="52" cy="74" r="2.2" fill="currentColor" fillOpacity="0.24" />
                    </svg>
                  </div>

                  <div className="wishlist-empty-copy">
                    <h3 className="wishlist-empty-title">
                      Your saved lineup is empty
                    </h3>
                    <p>
                      Tap the heart icon on any of our {PRODUCTS.length} bottles,
                      tumblers, or purifiers to build your personal shortlist for
                      quick comparison or checkout.
                    </p>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary wishlist-empty-cta"
                    data-testid="wishlist-browse-catalog-btn"
                    onClick={() => {
                      onClose();
                      window.requestAnimationFrame(() => {
                        const catalogEl = document.getElementById('catalog');
                        if (catalogEl) {
                          catalogEl.scrollIntoView({
                            behavior: 'smooth',
                            block: 'start',
                          });
                        } else {
                          window.location.hash = 'catalog';
                        }
                      });
                    }}
                  >
                    Browse Catalog
                  </button>
                </div>
              ) : (
                <>
                  <div className="wishlist-share-bar">
                    <div className="wishlist-share-bar-meta">
                      <strong>
                        {savedProducts.length} Saved{' '}
                        {savedProducts.length === 1 ? 'Product' : 'Products'}
                      </strong>
                      <span>Share a public link with friends or family</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm wishlist-share-trigger-btn"
                      data-testid="share-wishlist-btn"
                      disabled={wishlistShareBusy}
                      onClick={() => void handleShareWishlist()}
                    >
                      {wishlistShareBusy ? (
                        <>
                          <Loader2 size={14} className="spin" aria-hidden="true" />
                          <span>Generating...</span>
                        </>
                      ) : (
                        <>
                          <Share2 size={14} aria-hidden="true" />
                          <span>Share Wishlist</span>
                        </>
                      )}
                    </button>
                  </div>

                  {wishlistShareError && (
                    <p className="wishlist-share-error" role="alert">
                      {wishlistShareError}
                    </p>
                  )}

                  {wishlistShareResult && (
                    <div
                      className="wishlist-share-link-card"
                      data-testid="wishlist-share-link-card"
                      role="status"
                      aria-live="polite"
                    >
                      <div className="wishlist-share-link-head">
                        <span className="wishlist-share-link-badge">
                          <Link2 size={13} aria-hidden="true" />
                          <span>
                            {wishlistShareResult.provider ===
                            'firebase_dynamic_links'
                              ? 'Firebase Dynamic Link Ready'
                              : wishlistShareResult.isCloudBacked
                                ? 'Public Firebase Link Ready'
                                : 'Public Share Link Ready'}
                          </span>
                        </span>
                        {onPreviewSharedWishlist && (
                          <button
                            type="button"
                            className="wishlist-share-preview-link"
                            onClick={() => {
                              const displayName =
                                profile.name && profile.name !== 'Guest'
                                  ? profile.name
                                  : user?.displayName || 'Waterholic Friend';
                              onPreviewSharedWishlist({
                                ownerName: displayName,
                                title: `${displayName}'s Waterholic Wishlist`,
                                products: savedProducts,
                                isCloudBacked: wishlistShareResult.isCloudBacked,
                              });
                            }}
                          >
                            <span>Preview</span>
                            <ExternalLink size={12} aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      <div className="wishlist-share-url-row">
                        <input
                          type="text"
                          readOnly
                          value={wishlistShareResult.url}
                          aria-label="Shareable public wishlist URL"
                          className="wishlist-share-url-input"
                          onFocus={(e) => e.currentTarget.select()}
                        />
                        <button
                          type="button"
                          className={`btn btn-sm wishlist-share-copy-btn${wishlistLinkCopied ? ' is-copied' : ''}`}
                          data-testid="wishlist-copy-url-btn"
                          onClick={() => {
                            void copyWishlistUrl(wishlistShareResult.url).then(
                              (ok) => {
                                if (ok) {
                                  onShowToast?.('Wishlist link copied!');
                                }
                              }
                            );
                          }}
                        >
                          {wishlistLinkCopied ? (
                            <>
                              <Check size={14} aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy size={14} aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="wishlist-share-link-foot">
                        <span>
                          Anyone with this link can view &amp; shop your{' '}
                          {savedProducts.length} saved{' '}
                          {savedProducts.length === 1 ? 'item' : 'items'}.
                        </span>
                        <button
                          type="button"
                          className="wishlist-share-native-btn"
                          onClick={() => void handleNativeShareWishlist()}
                        >
                          <Share2 size={12} aria-hidden="true" />
                          <span>Send</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {savedProducts.map((product) => {
                  const defaultFinish = product.finishes[0];
                  const defaultSize =
                    product.sizes.find((s) => s.priceDelta === 0) ??
                    product.sizes[0];
                  return (
                    <div key={product.id} className="bag-item">
                      <img
                        src={product.image}
                        alt={product.name}
                        referrerPolicy="no-referrer"
                        className="bag-item-thumb"
                      />
                      <div className="bag-item-info">
                        <div className="bag-item-top">
                          <div className="bag-item-name">{product.name}</div>
                          <button
                            type="button"
                            className="bag-remove-btn"
                            onClick={(e) => {
                              triggerHeartBurstAnimation(e.currentTarget, false);
                              onToggleSave(product.id);
                            }}
                          >
                            Remove
                          </button>
                        </div>
                        <div className="bag-item-meta tabular-nums">
                          {CATEGORY_MAP[product.category].shortName} ·{' '}
                          {formatPrice(product.price)}
                        </div>
                        <div className="wishlist-row-actions">
                          <button
                            type="button"
                            className="btn-card-secondary"
                            onClick={() => openShareStudio('product', product.id)}
                          >
                            Share Card
                          </button>
                          <button
                            type="button"
                            className="btn-card-secondary"
                            onClick={() => {
                              onClose();
                              onQuickViewProduct(product);
                            }}
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            className="btn-card-primary"
                            onClick={(e) => {
                              triggerAddToBagHaptic(e.currentTarget);
                              onAddToBag({
                                product,
                                finish: defaultFinish,
                                sizeLabel:
                                  defaultSize?.label ?? product.capacity,
                                unitPrice:
                                  product.price +
                                  (defaultSize?.priceDelta ?? 0),
                                qty: 1,
                              });
                            }}
                          >
                            Add to Bag
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
                </>
              )}
            </div>
          )}

          {/* TAB 6: REFER A FRIEND & GLACIER ELITE BADGE TIERS */}
          {activeTab === 'referrals' && (
            <ReferFriendPanel
              pendingReferralCode={pendingReferralCode}
              onShowToast={onShowToast}
            />
          )}

          {/* TAB 7: AUTO-REPLENISHMENT SUBSCRIPTIONS */}
          {activeTab === 'subscriptions' && (
            <SubscriptionsPanel onShowToast={onShowToast} />
          )}
        </div>
      </aside>

      {confirmClearHistoryOpen && (
        <div
          className="hydration-confirm-backdrop"
          role="presentation"
          onClick={() => setConfirmClearHistoryOpen(false)}
          data-lenis-prevent
        >
          <div
            className="hydration-confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="clear-hydration-dialog-title"
            aria-describedby="clear-hydration-dialog-desc"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="hydration-confirm-icon" aria-hidden="true">
              <Trash2 size={18} />
            </div>
            <h3
              id="clear-hydration-dialog-title"
              className="hydration-confirm-title"
            >
              Clear Today&apos;s Hydration History?
            </h3>
            <p
              id="clear-hydration-dialog-desc"
              className="hydration-confirm-desc tabular-nums"
            >
              This will delete all {hydration.entries.length}{' '}
              {hydration.entries.length === 1 ? 'entry' : 'entries'} (
              {hydration.consumedMl.toLocaleString()} ml) logged today and reset
              today&apos;s progress to 0 ml. Earlier days in your weekly trend
              will not be affected.
            </p>
            <div className="hydration-confirm-actions">
              <button
                type="button"
                className="btn-card-secondary"
                onClick={() => setConfirmClearHistoryOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="hydration-confirm-delete-btn"
                data-testid="confirm-clear-hydration-btn"
                onClick={() => {
                  onResetWater();
                  setConfirmClearHistoryOpen(false);
                }}
              >
                <Trash2 size={13} aria-hidden="true" />
                Clear History
              </button>
            </div>
          </div>
        </div>
      )}

      <OrderLifecycleDialog
        mode={lifecycleDialog}
        onClose={() => setLifecycleDialog(null)}
        onConfirmCancel={async (orderNumber, reason) => {
          if (onCancelOrder) await onCancelOrder(orderNumber, reason);
        }}
        onConfirmReturn={async (orderNumber, req) => {
          if (onRequestOrderReturn) await onRequestOrderReturn(orderNumber, req);
        }}
      />

      <ShareHydrationModal
        open={shareOpen}
        initialMode={shareInitialMode}
        initialProductId={shareInitialProductId}
        profile={profile}
        hydration={hydration}
        milestoneStats={milestoneStats}
        savedProducts={savedProducts}
        bottlesSaved={bottlesSaved}
        memberTier={memberTier}
        onClose={() => setShareOpen(false)}
      />
    </>
  );
}
