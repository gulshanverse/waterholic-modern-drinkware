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
}

export interface ProductReview {
  id: string;
  author: string;
  rating: number;
  date: string;
  comment: string;
  verified?: boolean;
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
