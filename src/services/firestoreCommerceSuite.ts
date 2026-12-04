import type { User } from 'firebase/auth';
import {
  arrayUnion,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  BulkQuoteRecord,
  BulkQuoteStatus,
  OrderRecord,
  ProductAlertRecord,
  ProductAlertType,
  ProductQuestion,
  ProductReview,
  ReferralLeaderboardEntry,
  ReplenishmentSubscription,
  SubscriptionCadenceDays,
  SubscriptionStatus,
} from '../types/profile';
import { evaluateGlacierEliteStatus } from '../utils/referrals';

export const ADMIN_EMAIL = 'gulshankumaritggv@gmail.com';

export function isAdminUser(user: User | null | undefined): boolean {
  return Boolean(
    user?.email && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned || `id_${Date.now()}`;
}

export function computeNextDeliveryDate(cadenceDays: number, offsetSkips = 0): string {
  const target = new Date();
  target.setDate(target.getDate() + cadenceDays * (1 + offsetSkips));
  return target.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function getCurrentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export async function compressMediaImageDataUrl(
  file: File,
  maxChars = 320000
): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl.startsWith('data:image/')) {
        resolve(undefined);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 760;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.74);
        resolve(compressed.length <= maxChars ? compressed : undefined);
      };
      img.onerror = () => resolve(undefined);
      img.src = dataUrl;
    };
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(file);
  });
}

// ============================================================================
// 1. AUTO-REPLENISHMENT SUBSCRIPTIONS
// ============================================================================

export function subscribeUserSubscriptions(
  userId: string,
  onUpdate: (subs: ReplenishmentSubscription[]) => void
): () => void {
  const q = query(
    collection(db, 'users', userId, 'subscriptions'),
    where('ownerId', '==', userId),
    limit(30)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ReplenishmentSubscription[] = snap.docs
        .map((d) => {
          const data = d.data();
          const ts = data.createdAt?.toMillis?.() ?? Date.now();
          const cadence = Number(data.cadenceDays);
          const safeCadence: SubscriptionCadenceDays =
            cadence === 30 || cadence === 90 ? cadence : 60;
          const rawStatus = String(data.status ?? 'active');
          const safeStatus: SubscriptionStatus =
            rawStatus === 'paused' || rawStatus === 'cancelled'
              ? rawStatus
              : 'active';
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? userId),
            productId: String(data.productId ?? ''),
            productName: String(data.productName ?? 'Waterholic Refill'),
            finishName: String(data.finishName ?? 'Standard'),
            sizeLabel: String(data.sizeLabel ?? 'Standard'),
            image: String(data.image ?? ''),
            cadenceDays: safeCadence,
            discountPct: Number(data.discountPct ?? 15),
            unitPrice: Number(data.unitPrice ?? 0),
            status: safeStatus,
            nextDeliveryDate: String(
              data.nextDeliveryDate ?? computeNextDeliveryDate(safeCadence)
            ),
            skippedCount: Number(data.skippedCount ?? 0),
            createdAtMs: ts,
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onUpdate(list);
    },
    () => {
      // Resilient listener
    }
  );
}

export async function createSubscriptionInCloud(
  user: User,
  payload: {
    productId: string;
    productName: string;
    finishName: string;
    sizeLabel: string;
    image: string;
    cadenceDays: SubscriptionCadenceDays;
    discountPct?: number;
    unitPrice: number;
  }
): Promise<boolean> {
  const subId = sanitizeId(`sub_${payload.productId}_${Date.now()}`);
  const path = `users/${user.uid}/subscriptions/${subId}`;
  try {
    await setDoc(doc(db, 'users', user.uid, 'subscriptions', subId), {
      ownerId: user.uid,
      productId: payload.productId.slice(0, 64),
      productName: payload.productName.slice(0, 140),
      finishName: payload.finishName.slice(0, 60),
      sizeLabel: payload.sizeLabel.slice(0, 40),
      image: payload.image.slice(0, 500),
      cadenceDays: payload.cadenceDays,
      discountPct: Math.min(30, Math.max(0, payload.discountPct ?? 15)),
      unitPrice: Math.max(0, Number(payload.unitPrice) || 0),
      status: 'active',
      nextDeliveryDate: computeNextDeliveryDate(payload.cadenceDays),
      skippedCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, path);
    } catch {
      // Handled gracefully
    }
    return false;
  }
}

export async function updateSubscriptionInCloud(
  user: User,
  subId: string,
  patch: Partial<{
    cadenceDays: SubscriptionCadenceDays;
    status: SubscriptionStatus;
    nextDeliveryDate: string;
    skippedCount: number;
  }>
): Promise<boolean> {
  const safeId = sanitizeId(subId);
  const path = `users/${user.uid}/subscriptions/${safeId}`;
  try {
    await updateDoc(doc(db, 'users', user.uid, 'subscriptions', safeId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } catch {
      // Handled gracefully
    }
    return false;
  }
}

// ============================================================================
// 2. STOCK & PRICE-DROP ALERTS ("NOTIFY ME")
// ============================================================================

export function subscribeUserAlerts(
  userId: string,
  onUpdate: (alerts: ProductAlertRecord[]) => void
): () => void {
  const q = query(
    collection(db, 'users', userId, 'alerts'),
    where('ownerId', '==', userId),
    limit(30)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ProductAlertRecord[] = snap.docs
        .map((d) => {
          const data = d.data();
          const ts = data.createdAt?.toMillis?.() ?? Date.now();
          const rawType = String(data.alertType ?? 'price_drop');
          const safeType: ProductAlertType =
            rawType === 'restock' || rawType === 'limited_drop'
              ? rawType
              : 'price_drop';
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? userId),
            productId: String(data.productId ?? ''),
            productName: String(data.productName ?? 'Waterholic Product'),
            finishId: String(data.finishId ?? 'default'),
            finishName: String(data.finishName ?? 'Signature'),
            image: String(data.image ?? ''),
            alertType: safeType,
            targetPrice: Number(data.targetPrice ?? 0),
            read: Boolean(data.read),
            createdAt: new Date(ts).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
            }),
            createdAtMs: ts,
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onUpdate(list);
    },
    () => {
      // Resilient listener
    }
  );
}

export async function createProductAlertInCloud(
  user: User,
  payload: {
    productId: string;
    productName: string;
    finishId: string;
    finishName: string;
    image: string;
    alertType: ProductAlertType;
    targetPrice: number;
  }
): Promise<boolean> {
  const alertId = sanitizeId(
    `alert_${payload.productId}_${payload.finishId}_${payload.alertType}`
  );
  const path = `users/${user.uid}/alerts/${alertId}`;
  try {
    const ref = doc(db, 'users', user.uid, 'alerts', alertId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        alertType: payload.alertType,
        targetPrice: Math.max(0, Number(payload.targetPrice) || 0),
        read: false,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        productId: payload.productId.slice(0, 64),
        productName: payload.productName.slice(0, 140),
        finishId: payload.finishId.slice(0, 40),
        finishName: payload.finishName.slice(0, 60),
        image: payload.image.slice(0, 500),
        alertType: payload.alertType,
        targetPrice: Math.max(0, Number(payload.targetPrice) || 0),
        read: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, path);
    } catch {
      // Handled gracefully
    }
    return false;
  }
}

export async function markAlertReadInCloud(
  user: User,
  alertId: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', user.uid, 'alerts', sanitizeId(alertId)), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking
  }
}

export async function deleteProductAlertInCloud(
  user: User,
  alertId: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'alerts', sanitizeId(alertId)));
  } catch {
    // Non-blocking
  }
}

// ============================================================================
// 3. GLACIER ELITE REFERRAL LEADERBOARD
// ============================================================================

export function subscribeReferralLeaderboard(
  onUpdate: (entries: ReferralLeaderboardEntry[]) => void
): () => void {
  const q = query(collection(db, 'referralLeaderboard'), limit(25));
  return onSnapshot(
    q,
    (snap) => {
      const list: ReferralLeaderboardEntry[] = snap.docs
        .map((d) => {
          const data = d.data();
          const ts = data.updatedAt?.toMillis?.() ?? Date.now();
          return {
            userId: String(data.userId ?? d.id),
            displayName: String(data.displayName ?? 'Waterholic Ambassador'),
            referralCount: Number(data.referralCount ?? 0),
            tierName: String(data.tierName ?? 'Glacier Explorer'),
            tierLevel: Number(data.tierLevel ?? 0),
            monthKey: String(data.monthKey ?? getCurrentMonthKey()),
            updatedAtMs: ts,
          };
        })
        .sort((a, b) => b.referralCount - a.referralCount || b.updatedAtMs - a.updatedAtMs);
      onUpdate(list);
    },
    () => {
      // Resilient listener
    }
  );
}

export async function syncUserLeaderboardEntry(
  user: User,
  referralCount: number,
  customDisplayName?: string
): Promise<void> {
  const status = evaluateGlacierEliteStatus(referralCount);
  const displayName = (
    customDisplayName ||
    user.displayName ||
    user.email?.split('@')[0] ||
    'Waterholic Member'
  )
    .trim()
    .slice(0, 80);
  try {
    await setDoc(doc(db, 'referralLeaderboard', user.uid), {
      userId: user.uid,
      displayName,
      referralCount: Math.max(0, Math.min(10000, Math.floor(referralCount))),
      tierName: status.currentTier.shortLabel.slice(0, 60),
      tierLevel: status.currentTier.level,
      monthKey: getCurrentMonthKey(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking leaderboard sync
  }
}

// ============================================================================
// 4. PHOTO & VIDEO CUSTOMER REVIEWS
// ============================================================================

export function subscribeProductReviews(
  productId: string,
  onUpdate: (reviews: ProductReview[]) => void
): () => void {
  const q = query(
    collection(db, 'productReviews'),
    where('productId', '==', productId),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ProductReview[] = snap.docs
        .map((d) => {
          const data = d.data();
          const ts = data.createdAt?.toMillis?.() ?? Date.now();
          return {
            id: d.id,
            productId: String(data.productId ?? productId),
            authorId: String(data.authorId ?? ''),
            author: String(data.authorName ?? 'Waterholic Member'),
            rating: Math.max(1, Math.min(5, Number(data.rating) || 5)),
            comment: String(data.comment ?? ''),
            finishName:
              typeof data.finishName === 'string' ? data.finishName : undefined,
            sizeLabel:
              typeof data.sizeLabel === 'string' ? data.sizeLabel : undefined,
            verified: Boolean(data.verified),
            mediaDataUrl:
              typeof data.mediaDataUrl === 'string'
                ? data.mediaDataUrl
                : undefined,
            mediaType:
              data.mediaType === 'video_poster' || data.mediaType === 'photo'
                ? data.mediaType
                : undefined,
            helpfulCount: Number(data.helpfulCount ?? 0),
            upvotedBy: Array.isArray(data.upvotedBy)
              ? data.upvotedBy.map(String)
              : [],
            date: new Date(ts).toLocaleDateString('en-US', {
              month: 'short',
              year: 'numeric',
            }),
            createdAtMs: ts,
          };
        })
        .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
      onUpdate(list);
    },
    () => {
      // Resilient listener
    }
  );
}

export async function submitProductReviewInCloud(
  user: User,
  payload: {
    productId: string;
    authorName: string;
    rating: number;
    comment: string;
    finishName?: string;
    sizeLabel?: string;
    verified: boolean;
    mediaDataUrl?: string;
    mediaType?: 'photo' | 'video_poster';
  }
): Promise<boolean> {
  const reviewId = sanitizeId(`rev_${payload.productId}_${Date.now()}`);
  const path = `productReviews/${reviewId}`;
  try {
    const docData: Record<string, unknown> = {
      productId: payload.productId.slice(0, 64),
      authorId: user.uid,
      authorName: (payload.authorName.trim() || user.displayName || 'Waterholic Member').slice(0, 80),
      rating: Math.max(1, Math.min(5, Math.round(payload.rating))),
      comment: payload.comment.trim().slice(0, 1000),
      verified: Boolean(payload.verified),
      helpfulCount: 0,
      upvotedBy: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.finishName) docData.finishName = payload.finishName.slice(0, 60);
    if (payload.sizeLabel) docData.sizeLabel = payload.sizeLabel.slice(0, 40);
    if (payload.mediaDataUrl && payload.mediaDataUrl.length <= 360000) {
      docData.mediaDataUrl = payload.mediaDataUrl;
      docData.mediaType = payload.mediaType ?? 'photo';
    }
    await setDoc(doc(db, 'productReviews', reviewId), docData);
    return true;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, path);
    } catch {
      // Handled gracefully
    }
    return false;
  }
}

export async function upvoteProductReviewInCloud(
  user: User,
  reviewId: string
): Promise<boolean> {
  const safeId = sanitizeId(reviewId);
  try {
    await updateDoc(doc(db, 'productReviews', safeId), {
      helpfulCount: increment(1),
      upvotedBy: arrayUnion(user.uid),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// 5. CORPORATE, TEAM & EVENT BULK CUSTOMIZER QUOTES
// ============================================================================

export function calculateBulkTier(quantity: number): {
  discountPct: number;
  turnaroundLabel: string;
  tierLabel: string;
} {
  if (quantity >= 300) {
    return {
      discountPct: 38,
      turnaroundLabel: '12–16 business days · Dedicated production run',
      tierLabel: 'Enterprise 300+',
    };
  }
  if (quantity >= 150) {
    return {
      discountPct: 30,
      turnaroundLabel: '9–12 business days · Priority laser engraving',
      tierLabel: 'Summit 150+',
    };
  }
  if (quantity >= 50) {
    return {
      discountPct: 22,
      turnaroundLabel: '6–9 business days · Express batch engraving',
      tierLabel: 'Team 50+',
    };
  }
  return {
    discountPct: 15,
    turnaroundLabel: '4–6 business days · Fast studio turnaround',
    tierLabel: 'Starter 20+',
  };
}

export async function submitBulkQuoteInCloud(
  user: User,
  payload: {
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
  }
): Promise<{ ok: boolean; quoteId?: string }> {
  const quoteId = sanitizeId(`bq_${Date.now()}_${user.uid.slice(0, 6)}`);
  const path = `bulkQuotes/${quoteId}`;
  try {
    await setDoc(doc(db, 'bulkQuotes', quoteId), {
      ownerId: user.uid,
      organizationName: payload.organizationName.trim().slice(0, 120),
      contactName: payload.contactName.trim().slice(0, 100),
      contactEmail: payload.contactEmail.trim().slice(0, 180),
      eventType: payload.eventType.trim().slice(0, 60),
      productId: payload.productId.slice(0, 64),
      productName: payload.productName.slice(0, 140),
      finishName: payload.finishName.slice(0, 60),
      quantity: Math.max(20, Math.min(500, Math.round(payload.quantity))),
      engravingText: payload.engravingText.trim().slice(0, 40),
      unitPrice: Math.max(0, Number(payload.unitPrice) || 0),
      discountPct: Math.max(0, Math.min(50, Number(payload.discountPct) || 0)),
      estimatedTotal: Math.max(0, Number(payload.estimatedTotal) || 0),
      turnaroundLabel: payload.turnaroundLabel.slice(0, 60),
      notes: payload.notes.trim().slice(0, 400),
      status: 'new',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ok: true, quoteId };
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, path);
    } catch {
      // Handled gracefully
    }
    return { ok: false };
  }
}

export function subscribeUserBulkQuotes(
  userId: string,
  onUpdate: (quotes: BulkQuoteRecord[]) => void
): () => void {
  const q = query(
    collection(db, 'bulkQuotes'),
    where('ownerId', '==', userId),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: BulkQuoteRecord[] = snap.docs
        .map((d) => mapBulkQuoteDoc(d.id, d.data()))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onUpdate(list);
    },
    () => {}
  );
}

function mapBulkQuoteDoc(id: string, data: Record<string, unknown>): BulkQuoteRecord {
  const createdObj = data.createdAt as { toMillis?: () => number } | undefined;
  const ts = createdObj?.toMillis?.() ?? Date.now();
  const rawStatus = String(data.status ?? 'new');
  const status: BulkQuoteStatus =
    rawStatus === 'quoted' || rawStatus === 'approved' ? rawStatus : 'new';
  return {
    id,
    ownerId: String(data.ownerId ?? ''),
    organizationName: String(data.organizationName ?? ''),
    contactName: String(data.contactName ?? ''),
    contactEmail: String(data.contactEmail ?? ''),
    eventType: String(data.eventType ?? 'Corporate'),
    productId: String(data.productId ?? ''),
    productName: String(data.productName ?? ''),
    finishName: String(data.finishName ?? ''),
    quantity: Number(data.quantity ?? 20),
    engravingText: String(data.engravingText ?? ''),
    unitPrice: Number(data.unitPrice ?? 0),
    discountPct: Number(data.discountPct ?? 15),
    estimatedTotal: Number(data.estimatedTotal ?? 0),
    turnaroundLabel: String(data.turnaroundLabel ?? ''),
    notes: String(data.notes ?? ''),
    status,
    createdAt: new Date(ts).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }),
    createdAtMs: ts,
  };
}

// ============================================================================
// 6. SMART HYDRATION REMINDERS & STREAK FREEZE
// ============================================================================

export async function saveHydrationReminderSettingsInCloud(
  user: User,
  settings: {
    reminderEnabled: boolean;
    reminderIntervalMinutes: 60 | 90 | 120;
    reminderStartHour: number;
    reminderEndHour: number;
  }
): Promise<boolean> {
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      reminderEnabled: Boolean(settings.reminderEnabled),
      reminderIntervalMinutes: settings.reminderIntervalMinutes,
      reminderStartHour: Math.max(6, Math.min(12, settings.reminderStartHour)),
      reminderEndHour: Math.max(17, Math.min(23, settings.reminderEndHour)),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function activateStreakFreezeInCloud(
  user: User,
  todayKey: string,
  remainingAfterUse: number
): Promise<boolean> {
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      streakFreezesRemaining: Math.max(0, Math.min(5, remainingAfterUse)),
      streakFreezeActiveDate: todayKey.slice(0, 20),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// 7. ADMIN LAUNCH DASHBOARD SERVICES (RBAC-ENFORCED)
// ============================================================================

export interface AdminOrderRow extends OrderRecord {
  ownerId: string;
  docPath: string;
  createdAtMs: number;
}

export async function loadAdminOrders(): Promise<AdminOrderRow[]> {
  try {
    const snap = await getDocs(query(collectionGroup(db, 'orders'), limit(40)));
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts = data.createdAt?.toMillis?.() ?? Date.now();
        return {
          firestoreDocId: d.id,
          ownerId: String(data.ownerId ?? ''),
          docPath: d.ref.path,
          orderNumber: String(data.orderNumber ?? d.id),
          date: String(data.date ?? ''),
          customerName: String(data.customerName ?? 'Customer'),
          contact: String(data.contact ?? ''),
          address: String(data.address ?? ''),
          paymentMethod:
            data.paymentMethod === 'upi' ||
            data.paymentMethod === 'netbanking' ||
            data.paymentMethod === 'cod'
              ? data.paymentMethod
              : 'card',
          items: Array.isArray(data.items) ? data.items : [],
          subtotal: Number(data.subtotal ?? 0),
          discountAmount: Number(data.discountAmount ?? 0),
          shippingCost: Number(data.shippingCost ?? 0),
          total: Number(data.total ?? 0),
          statusStep: (Number(data.statusStep) as 1 | 2 | 3 | 4) || 1,
          orderState:
            data.orderState === 'cancelled' ||
            data.orderState === 'return_requested' ||
            data.orderState === 'replacement_requested'
              ? data.orderState
              : 'active',
          createdAtMs: ts,
        } as AdminOrderRow;
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch {
    return [];
  }
}

export async function advanceAdminOrderStatus(
  ownerId: string,
  orderDocId: string,
  nextStep: 1 | 2 | 3 | 4
): Promise<boolean> {
  try {
    await updateDoc(doc(db, 'users', ownerId, 'orders', orderDocId), {
      statusStep: nextStep,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadAdminQuestions(): Promise<ProductQuestion[]> {
  try {
    const snap = await getDocs(query(collection(db, 'productQuestions'), limit(40)));
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts = data.createdAt?.toMillis?.() ?? Date.now();
        return {
          id: d.id,
          productId: String(data.productId ?? ''),
          authorId: String(data.authorId ?? ''),
          authorName: String(data.authorName ?? 'Customer'),
          question: String(data.question ?? ''),
          topic:
            data.topic === 'specs' ||
            data.topic === 'finishes' ||
            data.topic === 'care'
              ? data.topic
              : 'general',
          finishName:
            typeof data.finishName === 'string' ? data.finishName : undefined,
          answer: typeof data.answer === 'string' ? data.answer : undefined,
          answeredBy:
            typeof data.answeredBy === 'string' ? data.answeredBy : undefined,
          helpfulCount: Number(data.helpfulCount ?? 0),
          createdAt: new Date(ts).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
        } as ProductQuestion;
      });
  } catch {
    return [];
  }
}

export async function postAdminOfficialAnswer(
  adminUser: User,
  questionId: string,
  answerText: string
): Promise<boolean> {
  const cleanText = answerText.trim().slice(0, 500);
  if (cleanText.length < 2) return false;
  const safeQId = sanitizeId(questionId);
  const answerId = sanitizeId(`official_${Date.now()}`);
  try {
    await setDoc(
      doc(db, 'productQuestions', safeQId, 'answers', answerId),
      {
        questionId: safeQId,
        authorId: adminUser.uid,
        authorName: 'Waterholic Care Team',
        answerText: cleanText,
        helpfulCount: 0,
        upvotedBy: [],
        isOfficial: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    await updateDoc(doc(db, 'productQuestions', safeQId), {
      answer: cleanText,
      answeredBy: 'Waterholic Care Team (Official)',
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadAdminBulkQuotes(): Promise<BulkQuoteRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'bulkQuotes'), limit(40)));
    return snap.docs
      .map((d) => mapBulkQuoteDoc(d.id, d.data()))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch {
    return [];
  }
}

export async function updateAdminBulkQuoteStatus(
  quoteId: string,
  status: BulkQuoteStatus
): Promise<boolean> {
  try {
    await updateDoc(doc(db, 'bulkQuotes', sanitizeId(quoteId)), {
      status,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export interface AdminAnalyticsSnapshot {
  totalReferrals: number;
  totalReviews: number;
  topPairs: Array<{
    id: string;
    anchorProductId: string;
    companionProductId: string;
    coPurchaseCount: number;
  }>;
  topAmbassadors: ReferralLeaderboardEntry[];
}

export async function loadAdminAnalytics(): Promise<AdminAnalyticsSnapshot> {
  try {
    const [refSnap, revSnap, pairSnap, lbSnap] = await Promise.all([
      getDocs(query(collection(db, 'referrals'), limit(100))),
      getDocs(query(collection(db, 'productReviews'), limit(100))),
      getDocs(query(collection(db, 'purchasePatterns'), limit(40))),
      getDocs(query(collection(db, 'referralLeaderboard'), limit(20))),
    ]);

    const topPairs = pairSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          anchorProductId: String(data.anchorProductId ?? ''),
          companionProductId: String(data.companionProductId ?? ''),
          coPurchaseCount: Number(data.coPurchaseCount ?? 0),
        };
      })
      .sort((a, b) => b.coPurchaseCount - a.coPurchaseCount)
      .slice(0, 8);

    const topAmbassadors: ReferralLeaderboardEntry[] = lbSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          userId: String(data.userId ?? d.id),
          displayName: String(data.displayName ?? 'Member'),
          referralCount: Number(data.referralCount ?? 0),
          tierName: String(data.tierName ?? 'Explorer'),
          tierLevel: Number(data.tierLevel ?? 0),
          monthKey: String(data.monthKey ?? getCurrentMonthKey()),
          updatedAtMs: data.updatedAt?.toMillis?.() ?? Date.now(),
        };
      })
      .sort((a, b) => b.referralCount - a.referralCount)
      .slice(0, 8);

    return {
      totalReferrals: refSnap.size,
      totalReviews: revSnap.size,
      topPairs,
      topAmbassadors,
    };
  } catch {
    return {
      totalReferrals: 0,
      totalReviews: 0,
      topPairs: [],
      topAmbassadors: [],
    };
  }
}
