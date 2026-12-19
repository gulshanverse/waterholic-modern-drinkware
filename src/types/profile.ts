import type { BagLineItem } from '../components/BagDrawer';
import type { CountryCode } from '../utils/currency';

export interface SavedAddress {
  id: string;
  label: string;
  recipient: string;
  street: string;
  cityStateZip: string;
  isDefault: boolean;
}

export interface DefaultDeliveryInstructions {
  notes?: string;
  phone?: string;
  photoConfirmationRequested?: boolean;
  ringDoorbellOnArrival?: boolean;
  smsStatusUpdatesEnabled?: boolean;
  deliveryPhotoDataUrls?: string[];
  entrancePin?: { lat: number; lng: number } | null;
}

export interface UserProfile {
  name: string;
  email: string;
  phone: string;
  university: string;
  country: CountryCode;
  preferredColor: string;
  dailyGoalMl: number;
  memberSince: string;
  signedIn: boolean;
  savedPincode?: string;
  referralCode?: string;
  referredByCode?: string;
  reminderEnabled?: boolean;
  reminderIntervalMinutes?: 60 | 90 | 120;
  reminderStartHour?: number;
  reminderEndHour?: number;
  streakFreezesRemaining?: number;
  streakFreezeActiveDate?: string;
  defaultDeliveryInstructions?: DefaultDeliveryInstructions;
}

export type GlacierEliteTierId =
  | 'explorer'
  | 'frost'
  | 'permafrost'
  | 'summit'
  | 'sovereign';

export interface GlacierEliteTier {
  id: GlacierEliteTierId;
  level: number;
  name: string;
  shortLabel: string;
  minReferrals: number;
  perkTitle: string;
  perkDescription: string;
  rewardCode?: string;
  accentColor: string;
}

export interface ReferralRecord {
  id: string;
  referrerId: string;
  referredUserId: string;
  referredName: string;
  referralCode: string;
  status: 'completed';
  rewardLabel: string;
  createdAt: string;
  createdAtMs: number;
}

export type ReferralActivityStatus =
  | 'link_shared'
  | 'link_clicked'
  | 'pending_purchase'
  | 'badge_unlocked';

export interface ReferralActivityEvent {
  id: string;
  referrerId: string;
  referralCode: string;
  status: ReferralActivityStatus;
  title: string;
  detail: string;
  actorId?: string;
  actorName?: string;
  badgeName?: string;
  createdAt: string;
  createdAtMs: number;
}

export interface HydrationLog {
  dateKey: string;
  consumedMl: number;
  entries: { id: string; label: string; ml: number; time: string }[];
}

export interface HydrationMilestoneStats {
  dailyTotals: Record<string, number>;
  totalMlAllTime: number;
  currentStreakDays: number;
  bestStreakDays: number;
  daysGoalMet: number;
  dailyGoalMl: number;
  todayConsumedMl: number;
}

export type PaymentMethodId = 'upi' | 'card' | 'netbanking' | 'cod';

export type OrderLifecycleState =
  | 'active'
  | 'cancelled'
  | 'return_requested'
  | 'replacement_requested';

export interface OrderReturnRequest {
  type: 'refund' | 'replacement';
  reason: string;
  pickupSlot: string;
  requestedAt: string;
  status: 'requested' | 'pickup_scheduled' | 'completed';
}

export interface OrderRecord {
  firestoreDocId?: string;
  orderNumber: string;
  date: string;
  customerName: string;
  contact: string;
  address: string;
  paymentMethod: PaymentMethodId;
  paymentSummary?: string;
  transactionId?: string;
  deliverySpeed?: 'standard' | 'priority';
  items: BagLineItem[];
  subtotal: number;
  discountAmount: number;
  discountLabel?: string;
  giftWrapTotal?: number;
  shippingCost: number;
  total: number;
  statusStep: 1 | 2 | 3 | 4; // 1: Confirmed, 2: Packed, 3: In Transit, 4: Delivered
  orderState?: OrderLifecycleState;
  cancellationReason?: string;
  cancelledAt?: string;
  returnRequest?: OrderReturnRequest;
  deliveryNotes?: string;
  deliveryPhone?: string;
  photoConfirmationRequested?: boolean;
  ringDoorbellOnArrival?: boolean;
  smsStatusUpdatesEnabled?: boolean;
  deliveryPhotoDataUrl?: string;
  deliveryPhotoDataUrls?: string[];
  entrancePin?: { lat: number; lng: number };
  scheduledDropOffSlot?: string;
  scheduledDropOffSpot?: string;
}

export interface ProductReview {
  id: string;
  productId?: string;
  authorId?: string;
  author: string;
  rating: number;
  date: string;
  comment: string;
  verified?: boolean;
  finishName?: string;
  sizeLabel?: string;
  mediaDataUrl?: string;
  mediaType?: 'photo' | 'video_poster';
  helpfulCount?: number;
  upvotedBy?: string[];
  createdAtMs?: number;
}

export type SubscriptionCadenceDays = 30 | 60 | 90;
export type SubscriptionStatus = 'active' | 'paused' | 'cancelled';

export interface ReplenishmentSubscription {
  id: string;
  ownerId: string;
  productId: string;
  productName: string;
  finishName: string;
  sizeLabel: string;
  image: string;
  cadenceDays: SubscriptionCadenceDays;
  discountPct: number;
  unitPrice: number;
  status: SubscriptionStatus;
  nextDeliveryDate: string;
  skippedCount: number;
  createdAtMs: number;
}

export type ProductAlertType = 'restock' | 'price_drop' | 'limited_drop';

export interface ProductAlertRecord {
  id: string;
  ownerId: string;
  productId: string;
  productName: string;
  finishId: string;
  finishName: string;
  image: string;
  alertType: ProductAlertType;
  targetPrice: number;
  read: boolean;
  createdAt: string;
  createdAtMs: number;
}

export interface ReferralLeaderboardEntry {
  userId: string;
  displayName: string;
  referralCount: number;
  tierName: string;
  tierLevel: number;
  monthKey: string;
  updatedAtMs: number;
}

export type BulkQuoteStatus = 'new' | 'quoted' | 'approved';

export interface BulkQuoteRecord {
  id: string;
  ownerId: string;
  organizationName: string;
  contactName: string;
  contactEmail: string;
  eventType: string;
  productId: string;
  productName: string;
  finishName: string;
  quantity: number;
  engravingText: string;
  unitPrice: number;
  discountPct: number;
  estimatedTotal: number;
  turnaroundLabel: string;
  notes: string;
  status: BulkQuoteStatus;
  createdAt: string;
  createdAtMs: number;
}

export type ProductQaTopic = 'specs' | 'finishes' | 'care' | 'general';

export interface ProductAnswer {
  id: string;
  questionId: string;
  authorId?: string;
  authorName: string;
  answerText: string;
  helpfulCount: number;
  upvotedBy?: string[];
  isOfficial?: boolean;
  createdAt: string;
  seeded?: boolean;
}

export interface ProductQuestion {
  id: string;
  productId: string;
  authorId?: string;
  authorName: string;
  question: string;
  topic?: ProductQaTopic;
  finishName?: string;
  answer?: string;
  answeredBy?: string;
  answers?: ProductAnswer[];
  helpfulCount: number;
  upvotedBy?: string[];
  createdAt: string;
  seeded?: boolean;
}

export type SupportTicketStatus = 'open' | 'in_progress' | 'resolved';

export interface SupportTicketRecord {
  id: string;
  ownerId: string;
  name: string;
  email: string;
  topic: string;
  orderNumber?: string;
  message: string;
  status: SupportTicketStatus;
  adminReply?: string;
  createdAt: string;
  createdAtMs: number;
}

export interface NewsletterSubscriberRecord {
  id: string;
  email: string;
  source: 'support' | 'footer';
  country?: string;
  createdAt: string;
  createdAtMs: number;
}

export type ProductStockOverrideStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface ProductInventoryOverride {
  productId: string;
  stockStatus: ProductStockOverrideStatus;
  stockCount: number;
  salePriceUsd?: number;
  restockNote?: string;
  updatedAtMs: number;
}

export interface SharedWishlistRecord {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  productIds: string[];
  createdAtMs: number;
  updatedAtMs: number;
}


