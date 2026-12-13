import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  limit,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../lib/firebase';
import type { BagLineItem } from '../components/BagDrawer';
import type {
  DefaultDeliveryInstructions,
  HydrationLog,
  OrderLifecycleState,
  OrderRecord,
  OrderReturnRequest,
  ProductAnswer,
  ProductAlertRecord,
  ProductInventoryOverride,
  ProductQaTopic,
  ProductQuestion,
  ReferralActivityEvent,
  ReferralActivityStatus,
  ReferralRecord,
  ReplenishmentSubscription,
  SavedAddress,
  UserProfile,
} from '../types/profile';
import { DEFAULT_COUNTRY_CODE, normalizeCountryCode } from '../utils/currency';
import {
  clearPendingReferralCode,
  evaluateGlacierEliteStatus,
  generateReferralCodeForUid,
  normalizeReferralCode,
} from '../utils/referrals';
import {
  isAdminUser,
  subscribeProductInventory,
  subscribeUserAlerts,
  subscribeUserSubscriptions,
  syncUserLeaderboardEntry,
} from '../services/firestoreCommerceSuite';

export interface StudioCreationRecord {
  id: string;
  ownerId: string;
  kind: 'image' | 'edit' | 'reel';
  title: string;
  prompt: string;
  aspectRatio: '1:1' | '16:9' | '9:16' | '3:4' | '4:3';
  previewDataUrl?: string;
  createdAtMs: number;
}

export interface PersistedChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  model: string;
  groundingMode: 'none' | 'search' | 'maps';
}

interface CloudProfilePayload {
  profile: Partial<UserProfile>;
  savedIds: string[];
  savedForLater: BagLineItem[];
  savedAddresses: SavedAddress[];
  studentDiscountActive: boolean;
  studentEmail: string;
}

export type OrderLifecyclePatch =
  | {
      orderState: 'cancelled';
      cancellationReason: string;
      cancelledAt: string;
    }
  | {
      orderState: 'return_requested' | 'replacement_requested';
      returnRequest: OrderReturnRequest;
    };

interface AuthContextValue {
  user: User | null;
  isAdmin: boolean;
  authLoading: boolean;
  authError: string | null;
  inventoryMap: Record<string, ProductInventoryOverride>;
  cloudCreations: StudioCreationRecord[];
  cloudOrders: OrderRecord[];
  cloudChatHistory: PersistedChatMessage[];
  cloudSubscriptions: ReplenishmentSubscription[];
  cloudAlerts: ProductAlertRecord[];
  myReferralCode: string;
  cloudReferrals: ReferralRecord[];
  cloudReferralActivity: ReferralActivityEvent[];
  claimedReferralCode: string | null;
  claimedReferrerName: string | null;
  claimReferralCodeInCloud: (code: string) => Promise<{
    ok: boolean;
    message: string;
    referrerName?: string;
    rewardCode?: string;
  }>;
  recordReferralShareEventInCloud: (
    channel: 'copy_link' | 'copy_code' | 'web_share'
  ) => Promise<void>;
  recordReferralClickInCloud: (code: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  loadCloudUserBundle: (
    dateKey: string
  ) => Promise<{
    profileDoc: CloudProfilePayload | null;
    hydrationDoc: HydrationLog | null;
  }>;
  syncProfileToCloud: (payload: {
    profile: UserProfile;
    savedIds: string[];
    savedForLater?: BagLineItem[];
    savedAddresses?: SavedAddress[];
    studentDiscountActive: boolean;
    studentEmail: string;
  }) => Promise<void>;
  savePincodeToCloud: (pincode: string) => Promise<boolean>;
  syncHydrationToCloud: (hydration: HydrationLog) => Promise<void>;
  saveOrderToCloud: (order: OrderRecord) => Promise<void>;
  updateOrderLifecycleInCloud: (
    order: OrderRecord,
    patch: OrderLifecyclePatch
  ) => Promise<boolean>;
  updateOrderDeliveryNotesInCloud: (
    order: OrderRecord,
    deliveryNotes: string,
    deliveryPhone?: string,
    photoConfirmationRequested?: boolean,
    deliveryPhotoDataUrl?: string,
    ringDoorbellOnArrival?: boolean,
    deliveryPhotoDataUrls?: string[],
    entrancePin?: { lat: number; lng: number } | null,
    smsStatusUpdatesEnabled?: boolean
  ) => Promise<boolean>;
  subscribeProductQuestions: (
    productId: string,
    onUpdate: (questions: ProductQuestion[]) => void
  ) => () => void;
  submitProductQuestionToCloud: (payload: {
    productId: string;
    question: string;
    topic?: ProductQaTopic;
    finishName?: string;
    authorName?: string;
  }) => Promise<ProductQuestion | null>;
  upvoteProductQuestionInCloud: (
    questionId: string,
    currentCount: number
  ) => Promise<boolean>;
  subscribeProductAnswers: (
    questionId: string,
    onUpdate: (answers: ProductAnswer[]) => void
  ) => () => void;
  submitProductAnswerToCloud: (payload: {
    questionId: string;
    answerText: string;
    authorName?: string;
  }) => Promise<ProductAnswer | null>;
  upvoteProductAnswerInCloud: (
    questionId: string,
    answerId: string
  ) => Promise<boolean>;
  subscribePurchasePatterns: (
    anchorProductId: string,
    onUpdate: (counts: Record<string, number>) => void
  ) => () => void;
  recordPurchasePatternsInCloud: (productIds: string[]) => Promise<boolean>;
  saveCreationToCloud: (creation: {
    kind: 'image' | 'edit' | 'reel';
    title: string;
    prompt: string;
    aspectRatio: '1:1' | '16:9' | '9:16' | '3:4' | '4:3';
    previewDataUrl?: string;
  }) => Promise<void>;
  deleteCreationFromCloud: (creationId: string) => Promise<void>;
  saveChatTurnToCloud: (msg: {
    role: 'user' | 'assistant';
    text: string;
    model: string;
    groundingMode: 'none' | 'search' | 'maps';
  }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned || `id_${Date.now()}`;
}

function sanitizeBagLineItems(
  items: BagLineItem[],
  maxItems: number
): Record<string, unknown>[] {
  return items.slice(0, maxItems).map((item) => {
    const base: Record<string, unknown> = {
      key: String(item.key).slice(0, 140),
      productId: String(item.productId).slice(0, 64),
      name: String(item.name).slice(0, 140),
      finishName: String(item.finishName).slice(0, 60),
      sizeLabel: String(item.sizeLabel).slice(0, 40),
      price: Math.max(0, Number(item.price) || 0),
      qty: Math.max(1, Math.min(99, Number(item.qty) || 1)),
      image: String(item.image).slice(0, 500),
    };
    if (item.finishId) base.finishId = String(item.finishId).slice(0, 40);
    if (item.finishHex) base.finishHex = String(item.finishHex).slice(0, 20);
    if (typeof item.finishIsTransparent === 'boolean') {
      base.finishIsTransparent = item.finishIsTransparent;
    }
    if (item.finishFilter) {
      base.finishFilter = String(item.finishFilter).slice(0, 140);
    }
    if (item.gift?.enabled) {
      base.gift = {
        enabled: true,
        recipientName: (item.gift.recipientName ?? '').trim().slice(0, 60),
        message: (item.gift.message ?? '').trim().slice(0, 180),
        giftWrap: Boolean(item.gift.giftWrap),
        wrapStyle: item.gift.giftWrap ? item.gift.wrapStyle : 'none',
        wrapFee: item.gift.giftWrap
          ? Math.max(0, Math.min(50, Number(item.gift.wrapFee) || 0))
          : 0,
      };
    }
    const cleanInstructions = (item.specialInstructions ?? '')
      .trim()
      .slice(0, 240);
    if (cleanInstructions) {
      base.specialInstructions = cleanInstructions;
    }
    const cleanAllergy = (item.allergyInfo ?? '').trim().slice(0, 240);
    if (cleanAllergy) {
      base.allergyInfo = cleanAllergy;
    }
    return base;
  });
}

function parseSavedForLater(raw: unknown): BagLineItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 30)
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      key: String(item.key ?? `${item.productId}_${Date.now()}`),
      productId: String(item.productId ?? ''),
      name: String(item.name ?? 'Waterholic Bottle'),
      finishName: String(item.finishName ?? 'Standard'),
      finishId: typeof item.finishId === 'string' ? item.finishId : undefined,
      finishHex: typeof item.finishHex === 'string' ? item.finishHex : undefined,
      finishIsTransparent:
        typeof item.finishIsTransparent === 'boolean'
          ? item.finishIsTransparent
          : undefined,
      finishFilter:
        typeof item.finishFilter === 'string' ? item.finishFilter : undefined,
      sizeLabel: String(item.sizeLabel ?? '750 ml'),
      price: Math.max(0, Number(item.price) || 0),
      qty: Math.max(1, Math.min(99, Number(item.qty) || 1)),
      image: String(item.image ?? ''),
    }))
    .filter((item) => Boolean(item.productId));
}

function sanitizeSavedAddresses(addresses: SavedAddress[]): SavedAddress[] {
  return addresses.slice(0, 15).map((addr, idx) => ({
    id: String(addr.id || `addr-${idx + 1}`).slice(0, 48),
    label: String(addr.label || 'Address').trim().slice(0, 40),
    recipient: String(addr.recipient || '').trim().slice(0, 100),
    street: String(addr.street || '').trim().slice(0, 160),
    cityStateZip: String(addr.cityStateZip || '').trim().slice(0, 120),
    isDefault: Boolean(addr.isDefault),
  }));
}

function parseSavedAddresses(raw: unknown): SavedAddress[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 15)
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object')
    )
    .map((item, idx) => ({
      id: String(item.id ?? `addr-${idx + 1}`).slice(0, 48),
      label: String(item.label ?? 'Address').slice(0, 40),
      recipient: String(item.recipient ?? '').slice(0, 100),
      street: String(item.street ?? '').slice(0, 160),
      cityStateZip: String(item.cityStateZip ?? '').slice(0, 120),
      isDefault: Boolean(item.isDefault),
    }))
    .filter((a) => Boolean(a.street || a.cityStateZip));
}

function sanitizeDefaultDeliveryInstructions(
  raw: unknown
): DefaultDeliveryInstructions | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const notes =
    typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 240) : '';
  const phone =
    typeof obj.phone === 'string' ? obj.phone.trim().slice(0, 32) : '';
  const photoConfirmationRequested = Boolean(obj.photoConfirmationRequested);
  const ringDoorbellOnArrival = Boolean(obj.ringDoorbellOnArrival);
  const smsStatusUpdatesEnabled = Boolean(obj.smsStatusUpdatesEnabled);
  const deliveryPhotoDataUrls = Array.isArray(obj.deliveryPhotoDataUrls)
    ? obj.deliveryPhotoDataUrls
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter((u) => u.startsWith('data:image/') && u.length <= 160000)
        .slice(0, 4)
    : [];
  let entrancePin: { lat: number; lng: number } | null = null;
  if (obj.entrancePin && typeof obj.entrancePin === 'object') {
    const p = obj.entrancePin as { lat?: unknown; lng?: unknown };
    if (
      typeof p.lat === 'number' &&
      typeof p.lng === 'number' &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lng) &&
      p.lat >= -90 &&
      p.lat <= 90 &&
      p.lng >= -180 &&
      p.lng <= 180
    ) {
      entrancePin = {
        lat: Number(p.lat.toFixed(6)),
        lng: Number(p.lng.toFixed(6)),
      };
    }
  }
  const hasAny = Boolean(
    notes ||
      phone ||
      photoConfirmationRequested ||
      ringDoorbellOnArrival ||
      smsStatusUpdatesEnabled ||
      deliveryPhotoDataUrls.length > 0 ||
      entrancePin
  );
  if (!hasAny) return undefined;
  return {
    notes,
    phone,
    photoConfirmationRequested,
    ringDoorbellOnArrival,
    smsStatusUpdatesEnabled,
    deliveryPhotoDataUrls,
    entrancePin,
  };
}

async function compressDataUrl(dataUrl: string, maxChars = 360000): Promise<string | undefined> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return undefined;
  if (dataUrl.length <= maxChars) return dataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 640;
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
      const jpeg = canvas.toDataURL('image/jpeg', 0.72);
      resolve(jpeg.length <= maxChars ? jpeg : undefined);
    };
    img.onerror = () => resolve(undefined);
    img.src = dataUrl;
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [cloudCreations, setCloudCreations] = useState<StudioCreationRecord[]>([]);
  const [cloudOrders, setCloudOrders] = useState<OrderRecord[]>([]);
  const [cloudChatHistory, setCloudChatHistory] = useState<PersistedChatMessage[]>([]);
  const [cloudSubscriptions, setCloudSubscriptions] = useState<
    ReplenishmentSubscription[]
  >([]);
  const [cloudAlerts, setCloudAlerts] = useState<ProductAlertRecord[]>([]);
  const [myReferralCode, setMyReferralCode] = useState<string>('');
  const [cloudReferrals, setCloudReferrals] = useState<ReferralRecord[]>([]);
  const [cloudReferralActivity, setCloudReferralActivity] = useState<
    ReferralActivityEvent[]
  >([]);
  const [claimedReferralCode, setClaimedReferralCode] = useState<string | null>(null);
  const [claimedReferrerName, setClaimedReferrerName] = useState<string | null>(null);
  const [inventoryMap, setInventoryMap] = useState<
    Record<string, ProductInventoryOverride>
  >({});
  const isAdmin = isAdminUser(user);

  // Public real-time listener for admin-managed product stock & sale overrides
  useEffect(() => {
    const unsubInventory = subscribeProductInventory((map) => {
      setInventoryMap(map);
    });
    return () => unsubInventory();
  }, []);

  const ensureUserInFlightRef = useRef<Map<string, Promise<boolean>>>(new Map());

  const ensureParentUserDoc = useCallback(async (u: User): Promise<boolean> => {
    const existing = ensureUserInFlightRef.current.get(u.uid);
    if (existing) return existing;

    const run = (async (): Promise<boolean> => {
      const userPath = `users/${u.uid}`;
      const userRef = doc(db, 'users', u.uid);
      try {
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          await setDoc(userRef, {
            ownerId: u.uid,
            name: (u.displayName || 'Waterholic Member').slice(0, 120),
            email: (u.email || '').slice(0, 180),
            phone: '',
            university: '',
            country: DEFAULT_COUNTRY_CODE,
            preferredColor: 'Ocean Blue',
            dailyGoalMl: 2500,
            memberSince: new Date().toLocaleDateString('en-US', {
              month: 'short',
              year: 'numeric',
            }),
            savedIds: [],
            studentDiscountActive: false,
            studentEmail: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        return true;
      } catch (error) {
        if (isFirestoreOfflineError(error)) {
          return false;
        }
        handleFirestoreError(error, OperationType.WRITE, userPath);
      } finally {
        ensureUserInFlightRef.current.delete(u.uid);
      }
    })();

    ensureUserInFlightRef.current.set(u.uid, run);
    return run;
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);
      if (nextUser) {
        try {
          await ensureParentUserDoc(nextUser);
        } catch {
          // Error already logged via handleFirestoreError
        }
      } else {
        setCloudCreations([]);
        setCloudOrders([]);
        setCloudChatHistory([]);
        setCloudSubscriptions([]);
        setCloudAlerts([]);
        setMyReferralCode('');
        setCloudReferrals([]);
        setCloudReferralActivity([]);
        setClaimedReferralCode(null);
        setClaimedReferrerName(null);
      }
    });
    return () => unsub();
  }, [ensureParentUserDoc]);

  // Real-time listeners for user's saved AI Studio creations, orders & concierge history
  useEffect(() => {
    if (!user) return;

    const creationsPath = `users/${user.uid}/creations`;
    const creationsQuery = query(
      collection(db, 'users', user.uid, 'creations'),
      where('ownerId', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(18)
    );
    const unsubCreations = onSnapshot(
      creationsQuery,
      (snap) => {
        const list: StudioCreationRecord[] = snap.docs.map((d) => {
          const data = d.data();
          const ts = data.createdAt?.toMillis?.() ?? Date.now();
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? user.uid),
            kind: (data.kind as 'image' | 'edit' | 'reel') || 'image',
            title: String(data.title ?? 'Custom Design'),
            prompt: String(data.prompt ?? ''),
            aspectRatio:
              (data.aspectRatio as StudioCreationRecord['aspectRatio']) || '1:1',
            previewDataUrl:
              typeof data.previewDataUrl === 'string'
                ? data.previewDataUrl
                : undefined,
            createdAtMs: ts,
          };
        });
        setCloudCreations(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, creationsPath);
        } catch {
          // Keep UI resilient if index is warming up
        }
      }
    );

    const ordersPath = `users/${user.uid}/orders`;
    const ordersQuery = query(
      collection(db, 'users', user.uid, 'orders'),
      where('ownerId', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const unsubOrders = onSnapshot(
      ordersQuery,
      (snap) => {
        const list: OrderRecord[] = snap.docs.map((d) => {
          const data = d.data();
          const pm =
            data.paymentMethod === 'upi' ||
            data.paymentMethod === 'netbanking' ||
            data.paymentMethod === 'cod'
              ? data.paymentMethod
              : 'card';
          const rawState = data.orderState;
          const orderState: OrderLifecycleState =
            rawState === 'cancelled' ||
            rawState === 'return_requested' ||
            rawState === 'replacement_requested'
              ? rawState
              : 'active';
          const rawRet = data.returnRequest;
          const returnRequest: OrderReturnRequest | undefined =
            rawRet && typeof rawRet === 'object'
              ? {
                  type: rawRet.type === 'replacement' ? 'replacement' : 'refund',
                  reason: String(rawRet.reason ?? ''),
                  pickupSlot: String(rawRet.pickupSlot ?? ''),
                  requestedAt: String(rawRet.requestedAt ?? ''),
                  status:
                    rawRet.status === 'completed' ||
                    rawRet.status === 'pickup_scheduled'
                      ? rawRet.status
                      : 'requested',
                }
              : undefined;
          return {
            firestoreDocId: d.id,
            orderNumber: String(data.orderNumber ?? d.id),
            date: String(data.date ?? ''),
            customerName: String(data.customerName ?? ''),
            contact: String(data.contact ?? ''),
            address: String(data.address ?? ''),
            paymentMethod: pm,
            paymentSummary:
              typeof data.paymentSummary === 'string'
                ? data.paymentSummary
                : undefined,
            transactionId:
              typeof data.transactionId === 'string'
                ? data.transactionId
                : undefined,
            deliverySpeed:
              data.deliverySpeed === 'priority' ? 'priority' : 'standard',
            items: Array.isArray(data.items) ? data.items : [],
            subtotal: Number(data.subtotal ?? 0),
            discountAmount: Number(data.discountAmount ?? 0),
            discountLabel:
              typeof data.discountLabel === 'string'
                ? data.discountLabel
                : undefined,
            giftWrapTotal:
              typeof data.giftWrapTotal === 'number' ? data.giftWrapTotal : 0,
            shippingCost: Number(data.shippingCost ?? 0),
            total: Number(data.total ?? 0),
            statusStep: (Number(data.statusStep) as 1 | 2 | 3 | 4) || 1,
            orderState,
            cancellationReason:
              typeof data.cancellationReason === 'string'
                ? data.cancellationReason
                : undefined,
            cancelledAt:
              typeof data.cancelledAt === 'string'
                ? data.cancelledAt
                : undefined,
            returnRequest,
            deliveryNotes:
              typeof data.deliveryNotes === 'string'
                ? data.deliveryNotes
                : undefined,
            deliveryPhone:
              typeof data.deliveryPhone === 'string'
                ? data.deliveryPhone
                : undefined,
            photoConfirmationRequested:
              typeof data.photoConfirmationRequested === 'boolean'
                ? data.photoConfirmationRequested
                : undefined,
            ringDoorbellOnArrival:
              typeof data.ringDoorbellOnArrival === 'boolean'
                ? data.ringDoorbellOnArrival
                : undefined,
            smsStatusUpdatesEnabled:
              typeof data.smsStatusUpdatesEnabled === 'boolean'
                ? data.smsStatusUpdatesEnabled
                : undefined,
            deliveryPhotoDataUrl:
              typeof data.deliveryPhotoDataUrl === 'string' &&
              data.deliveryPhotoDataUrl.startsWith('data:image/')
                ? data.deliveryPhotoDataUrl
                : undefined,
            deliveryPhotoDataUrls: Array.isArray(data.deliveryPhotoDataUrls)
              ? data.deliveryPhotoDataUrls
                  .filter(
                    (u: unknown): u is string =>
                      typeof u === 'string' && u.startsWith('data:image/')
                  )
                  .slice(0, 4)
              : typeof data.deliveryPhotoDataUrl === 'string' &&
                  data.deliveryPhotoDataUrl.startsWith('data:image/')
                ? [data.deliveryPhotoDataUrl]
                : undefined,
            entrancePin:
              data.entrancePin &&
              typeof data.entrancePin === 'object' &&
              typeof (data.entrancePin as { lat?: unknown }).lat === 'number' &&
              typeof (data.entrancePin as { lng?: unknown }).lng === 'number' &&
              Number.isFinite((data.entrancePin as { lat: number }).lat) &&
              Number.isFinite((data.entrancePin as { lng: number }).lng)
                ? {
                    lat: (data.entrancePin as { lat: number }).lat,
                    lng: (data.entrancePin as { lng: number }).lng,
                  }
                : undefined,
          };
        });
        setCloudOrders(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, ordersPath);
        } catch {
          // Resilient listener
        }
      }
    );

    const chatPath = `users/${user.uid}/chatMessages`;
    const chatQuery = query(
      collection(db, 'users', user.uid, 'chatMessages'),
      where('ownerId', '==', user.uid),
      orderBy('createdAt', 'asc'),
      limit(30)
    );
    const unsubChat = onSnapshot(
      chatQuery,
      (snap) => {
        const list: PersistedChatMessage[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            role: data.role === 'assistant' ? 'assistant' : 'user',
            text: String(data.text ?? ''),
            model: String(data.model ?? 'gemini-4-hydrogen'),
            groundingMode:
              data.groundingMode === 'search' || data.groundingMode === 'maps'
                ? data.groundingMode
                : 'none',
          };
        });
        setCloudChatHistory(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, chatPath);
        } catch {
          // Resilient listener
        }
      }
    );

    // Provision unique referral code, load user's claim status & subscribe to successful referrals
    let cancelled = false;
    const initReferralState = async () => {
      try {
        const ready = await ensureParentUserDoc(user);
        if (!ready) {
          if (!cancelled) {
            setMyReferralCode(generateReferralCodeForUid(user.uid));
          }
          return;
        }
        const userRef = doc(db, 'users', user.uid);
        const userSnap = await getDoc(userRef);
        const existingUserCode =
          userSnap.exists() && typeof userSnap.data().referralCode === 'string'
            ? normalizeReferralCode(userSnap.data().referralCode)
            : '';

        let resolvedCode =
          existingUserCode.length >= 4
            ? existingUserCode
            : generateReferralCodeForUid(user.uid);
        const ownerName = (
          (userSnap.exists() && typeof userSnap.data().name === 'string'
            ? userSnap.data().name
            : user.displayName) || 'Waterholic Member'
        )
          .trim()
          .slice(0, 80);

        const codeRef = doc(db, 'referralCodes', resolvedCode);
        const codeSnap = await getDoc(codeRef);
        if (!codeSnap.exists()) {
          await setDoc(codeRef, {
            code: resolvedCode,
            ownerId: user.uid,
            ownerName,
            createdAt: serverTimestamp(),
          });
        } else if (codeSnap.data().ownerId !== user.uid) {
          resolvedCode = generateReferralCodeForUid(user.uid, user.uid.slice(-4));
          const fallbackRef = doc(db, 'referralCodes', resolvedCode);
          const fallbackSnap = await getDoc(fallbackRef);
          if (!fallbackSnap.exists()) {
            await setDoc(fallbackRef, {
              code: resolvedCode,
              ownerId: user.uid,
              ownerName,
              createdAt: serverTimestamp(),
            });
          }
        }

        if (userSnap.exists() && existingUserCode !== resolvedCode) {
          await updateDoc(userRef, {
            referralCode: resolvedCode,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }

        if (!cancelled) {
          setMyReferralCode(resolvedCode);
        }

        // Check whether this member has already claimed a friend's referral invite
        const ownClaimSnap = await getDoc(doc(db, 'referrals', user.uid));
        if (ownClaimSnap.exists() && !cancelled) {
          const claimData = ownClaimSnap.data();
          const claimedCode = String(claimData.referralCode ?? '');
          setClaimedReferralCode(claimedCode || null);
          if (claimedCode) {
            const refCodeSnap = await getDoc(doc(db, 'referralCodes', claimedCode)).catch(
              () => null
            );
            if (refCodeSnap?.exists() && !cancelled) {
              setClaimedReferrerName(String(refCodeSnap.data().ownerName ?? 'a friend'));
            }
          }
        }
      } catch (error) {
        if (isFirestoreOfflineError(error)) {
          if (!cancelled) {
            setMyReferralCode(generateReferralCodeForUid(user.uid));
          }
          return;
        }
        try {
          handleFirestoreError(error, OperationType.WRITE, 'referralCodes');
        } catch {
          // Keep UI resilient; compute deterministic fallback preview
          if (!cancelled) {
            setMyReferralCode(generateReferralCodeForUid(user.uid));
          }
        }
      }
    };
    void initReferralState();

    const referralsQuery = query(
      collection(db, 'referrals'),
      where('referrerId', '==', user.uid),
      limit(50)
    );
    const unsubReferrals = onSnapshot(
      referralsQuery,
      (snap) => {
        const list: ReferralRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            const ts = data.createdAt?.toMillis?.() ?? Date.now();
            return {
              id: d.id,
              referrerId: String(data.referrerId ?? user.uid),
              referredUserId: String(data.referredUserId ?? d.id),
              referredName: String(data.referredName ?? 'Waterholic Friend'),
              referralCode: String(data.referralCode ?? ''),
              status: 'completed' as const,
              rewardLabel: String(
                data.rewardLabel ?? 'Glacier Elite +1 · GLACIER15'
              ),
              createdAt: new Date(ts).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              }),
              createdAtMs: ts,
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setCloudReferrals(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'referrals');
        } catch {
          // Resilient listener
        }
      }
    );

    const referralActivityQuery = query(
      collection(db, 'referralActivity'),
      where('referrerId', '==', user.uid),
      limit(40)
    );
    const unsubReferralActivity = onSnapshot(
      referralActivityQuery,
      (snap) => {
        const list: ReferralActivityEvent[] = snap.docs
          .map((d) => {
            const data = d.data();
            const ts = data.createdAt?.toMillis?.() ?? Date.now();
            const rawStatus = String(data.status ?? 'link_clicked');
            const status: ReferralActivityStatus =
              rawStatus === 'link_shared' ||
              rawStatus === 'link_clicked' ||
              rawStatus === 'pending_purchase' ||
              rawStatus === 'badge_unlocked'
                ? rawStatus
                : 'link_clicked';
            return {
              id: d.id,
              referrerId: String(data.referrerId ?? user.uid),
              referralCode: String(data.referralCode ?? ''),
              status,
              title: String(data.title ?? 'Referral Activity'),
              detail: String(data.detail ?? ''),
              actorId:
                typeof data.actorId === 'string' ? data.actorId : undefined,
              actorName:
                typeof data.actorName === 'string' ? data.actorName : undefined,
              badgeName:
                typeof data.badgeName === 'string' ? data.badgeName : undefined,
              createdAt: new Date(ts).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              }),
              createdAtMs: ts,
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setCloudReferralActivity(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'referralActivity');
        } catch {
          // Resilient listener
        }
      }
    );

    const unsubSubs = subscribeUserSubscriptions(user.uid, setCloudSubscriptions);
    const unsubAlerts = subscribeUserAlerts(user.uid, setCloudAlerts);

    return () => {
      cancelled = true;
      unsubCreations();
      unsubOrders();
      unsubChat();
      unsubReferrals();
      unsubReferralActivity();
      unsubSubs();
      unsubAlerts();
    };
  }, [user, ensureParentUserDoc]);

  // Sync verified referral tier to public monthly Glacier Elite leaderboard
  useEffect(() => {
    if (!user || cloudReferrals.length === 0) return;
    void syncUserLeaderboardEntry(user, cloudReferrals.length);
  }, [user, cloudReferrals.length]);

  // Automatically record deterministic 'badge_unlocked' events when Glacier Elite tiers unlock
  useEffect(() => {
    if (!user || !myReferralCode || cloudReferrals.length === 0) return;
    const status = evaluateGlacierEliteStatus(cloudReferrals.length);
    if (status.unlockedEliteTiers.length === 0) return;

    const existingIds = new Set(cloudReferralActivity.map((ev) => ev.id));
    status.unlockedEliteTiers.forEach((tier) => {
      const eventId = sanitizeId(`badge_${user.uid}_${tier.id}`);
      if (existingIds.has(eventId)) return;
      const eventRef = doc(db, 'referralActivity', eventId);
      void getDoc(eventRef)
        .then((snap) => {
          if (snap.exists()) return;
          return setDoc(eventRef, {
            referrerId: user.uid,
            referralCode: myReferralCode,
            status: 'badge_unlocked',
            title: `${tier.name} Unlocked`,
            detail: `${tier.perkTitle} unlocked after reaching ${tier.minReferrals} verified ${
              tier.minReferrals === 1 ? 'referral' : 'referrals'
            }.`,
            badgeName: tier.shortLabel,
            createdAt: serverTimestamp(),
          });
        })
        .catch(() => {});
    });
  }, [user, myReferralCode, cloudReferrals.length, cloudReferralActivity]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      if (result.user) {
        await ensureParentUserDoc(result.user);
      }
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Google sign-in failed.';
      setAuthError(msg);
      throw error;
    }
  }, [ensureParentUserDoc]);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
  }, []);

  const loadCloudUserBundle = useCallback(
    async (dateKey: string) => {
      if (!user) return { profileDoc: null, hydrationDoc: null };
      const userPath = `users/${user.uid}`;
      const hydPath = `users/${user.uid}/hydrationLogs/${dateKey}`;
      let profileDoc: CloudProfilePayload | null = null;
      let hydrationDoc: HydrationLog | null = null;

      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (snap.exists()) {
          const d = snap.data();
          profileDoc = {
            profile: {
              name: String(d.name ?? user.displayName ?? 'Waterholic Member'),
              email: String(d.email ?? user.email ?? ''),
              phone: String(d.phone ?? ''),
              university: String(d.university ?? ''),
              country: normalizeCountryCode(
                typeof d.country === 'string' ? d.country : DEFAULT_COUNTRY_CODE
              ),
              preferredColor: String(d.preferredColor ?? 'Ocean Blue'),
              dailyGoalMl: Number(d.dailyGoalMl ?? 2500),
              memberSince: String(d.memberSince ?? 'Nov 2026'),
              signedIn: true,
              savedPincode:
                typeof d.savedPincode === 'string' ? d.savedPincode : '',
              reminderEnabled: Boolean(d.reminderEnabled),
              reminderIntervalMinutes:
                d.reminderIntervalMinutes === 60 || d.reminderIntervalMinutes === 120
                  ? d.reminderIntervalMinutes
                  : 90,
              reminderStartHour:
                typeof d.reminderStartHour === 'number' ? d.reminderStartHour : 9,
              reminderEndHour:
                typeof d.reminderEndHour === 'number' ? d.reminderEndHour : 20,
              streakFreezesRemaining:
                typeof d.streakFreezesRemaining === 'number'
                  ? d.streakFreezesRemaining
                  : 1,
              streakFreezeActiveDate:
                typeof d.streakFreezeActiveDate === 'string'
                  ? d.streakFreezeActiveDate
                  : '',
              defaultDeliveryInstructions: sanitizeDefaultDeliveryInstructions(
                d.defaultDeliveryInstructions
              ),
            },
            savedIds: Array.isArray(d.savedIds) ? d.savedIds.map(String) : [],
            savedForLater: parseSavedForLater(d.savedForLater),
            savedAddresses: parseSavedAddresses(d.savedAddresses),
            studentDiscountActive: Boolean(d.studentDiscountActive),
            studentEmail: String(d.studentEmail ?? ''),
          };
        }
      } catch (error) {
        if (!isFirestoreOfflineError(error)) {
          handleFirestoreError(error, OperationType.GET, userPath);
        }
        return { profileDoc, hydrationDoc };
      }

      try {
        const hydSnap = await getDoc(
          doc(db, 'users', user.uid, 'hydrationLogs', sanitizeId(dateKey))
        );
        if (hydSnap.exists()) {
          const d = hydSnap.data();
          hydrationDoc = {
            dateKey: String(d.dateKey ?? dateKey),
            consumedMl: Number(d.consumedMl ?? 0),
            entries: Array.isArray(d.entries) ? d.entries : [],
          };
        }
      } catch (error) {
        if (!isFirestoreOfflineError(error)) {
          handleFirestoreError(error, OperationType.GET, hydPath);
        }
      }

      return { profileDoc, hydrationDoc };
    },
    [user]
  );

  const syncProfileToCloud = useCallback(
    async (payload: {
      profile: UserProfile;
      savedIds: string[];
      savedForLater?: BagLineItem[];
      savedAddresses?: SavedAddress[];
      studentDiscountActive: boolean;
      studentEmail: string;
    }) => {
      if (!user) return;
      const userPath = `users/${user.uid}`;
      const userRef = doc(db, 'users', user.uid);
      try {
        const snap = await getDoc(userRef);
        const boundedSaved = payload.savedIds.slice(0, 120);
        const safePincode = (payload.profile.savedPincode ?? '')
          .trim()
          .slice(0, 16);
        const safeDefaultInstructions = sanitizeDefaultDeliveryInstructions(
          payload.profile.defaultDeliveryInstructions
        );
        const updatePayload: Record<string, unknown> = {
          name: payload.profile.name.slice(0, 120) || 'Waterholic Member',
          email: payload.profile.email.slice(0, 180),
          phone: payload.profile.phone.slice(0, 40),
          university: payload.profile.university.slice(0, 120),
          country: normalizeCountryCode(payload.profile.country),
          preferredColor: payload.profile.preferredColor.slice(0, 60),
          dailyGoalMl: Math.max(
            500,
            Math.min(8000, Number(payload.profile.dailyGoalMl) || 2500)
          ),
          savedIds: boundedSaved,
          studentDiscountActive: Boolean(payload.studentDiscountActive),
          studentEmail: payload.studentEmail.slice(0, 180),
          savedPincode: safePincode,
          defaultDeliveryInstructions: safeDefaultInstructions ?? null,
          updatedAt: serverTimestamp(),
        };
        if (payload.savedForLater) {
          updatePayload.savedForLater = sanitizeBagLineItems(
            payload.savedForLater,
            30
          );
        }
        if (payload.savedAddresses) {
          updatePayload.savedAddresses = sanitizeSavedAddresses(
            payload.savedAddresses
          );
        }
        if (snap.exists()) {
          await updateDoc(userRef, updatePayload);
        } else {
          await setDoc(userRef, {
            ownerId: user.uid,
            ...updatePayload,
            memberSince: payload.profile.memberSince.slice(0, 40) || 'Nov 2026',
            savedForLater: payload.savedForLater
              ? sanitizeBagLineItems(payload.savedForLater, 30)
              : [],
            savedAddresses: payload.savedAddresses
              ? sanitizeSavedAddresses(payload.savedAddresses)
              : [],
            createdAt: serverTimestamp(),
          });
        }
      } catch (error) {
        if (isFirestoreOfflineError(error)) return;
        handleFirestoreError(error, OperationType.WRITE, userPath);
      }
    },
    [user]
  );

  const savePincodeToCloud = useCallback(
    async (pincode: string): Promise<boolean> => {
      if (!user) return false;
      const safePincode = pincode.trim().toUpperCase().slice(0, 16);
      const userPath = `users/${user.uid}`;
      const userRef = doc(db, 'users', user.uid);
      try {
        await ensureParentUserDoc(user);
        await updateDoc(userRef, {
          savedPincode: safePincode,
          updatedAt: serverTimestamp(),
        });
        return true;
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.UPDATE, userPath);
        } catch {
          // Keep estimator resilient if offline or rules reject unverified session
        }
        return false;
      }
    },
    [user, ensureParentUserDoc]
  );

  const syncHydrationToCloud = useCallback(
    async (hydration: HydrationLog) => {
      if (!user) return;
      const ready = await ensureParentUserDoc(user);
      if (!ready) return;
      const safeDate = sanitizeId(hydration.dateKey);
      const path = `users/${user.uid}/hydrationLogs/${safeDate}`;
      const ref = doc(db, 'users', user.uid, 'hydrationLogs', safeDate);
      try {
        const snap = await getDoc(ref);
        const boundedEntries = hydration.entries.slice(0, 60);
        const consumedMl = Math.max(
          0,
          Math.min(25000, Number(hydration.consumedMl) || 0)
        );
        if (snap.exists()) {
          await updateDoc(ref, {
            consumedMl,
            entries: boundedEntries,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            ownerId: user.uid,
            dateKey: safeDate,
            consumedMl,
            entries: boundedEntries,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        if (isFirestoreOfflineError(error)) return;
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [user, ensureParentUserDoc]
  );

  const saveOrderToCloud = useCallback(
    async (order: OrderRecord) => {
      if (!user) return;
      await ensureParentUserDoc(user);
      const safeId = sanitizeId(`${order.orderNumber}_${Date.now()}`);
      const path = `users/${user.uid}/orders/${safeId}`;
      try {
        const sanitizedItems = sanitizeBagLineItems(order.items, 50);

        const safeMethod =
          order.paymentMethod === 'upi' ||
          order.paymentMethod === 'netbanking' ||
          order.paymentMethod === 'cod'
            ? order.paymentMethod
            : 'card';
        const docPayload: Record<string, unknown> = {
          ownerId: user.uid,
          orderNumber: order.orderNumber.slice(0, 40),
          date: order.date.slice(0, 40),
          customerName: order.customerName.slice(0, 120) || 'Waterholic Member',
          contact: order.contact.slice(0, 180),
          address: order.address.slice(0, 300),
          paymentMethod: safeMethod,
          items: sanitizedItems,
          subtotal: Math.max(0, Number(order.subtotal) || 0),
          discountAmount: Math.max(0, Number(order.discountAmount) || 0),
          shippingCost: Math.max(0, Number(order.shippingCost) || 0),
          total: Math.max(0, Number(order.total) || 0),
          statusStep: order.statusStep,
          orderState: order.orderState ?? 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (order.paymentSummary) {
          docPayload.paymentSummary = order.paymentSummary.slice(0, 80);
        }
        if (order.transactionId) {
          docPayload.transactionId = order.transactionId.slice(0, 64);
        }
        if (order.deliverySpeed === 'standard' || order.deliverySpeed === 'priority') {
          docPayload.deliverySpeed = order.deliverySpeed;
        }
        if (order.discountLabel) {
          docPayload.discountLabel = order.discountLabel.slice(0, 120);
        }
        if (typeof order.giftWrapTotal === 'number' && order.giftWrapTotal > 0) {
          docPayload.giftWrapTotal = Math.max(
            0,
            Math.min(10000, order.giftWrapTotal)
          );
        }
        if (typeof order.deliveryNotes === 'string' && order.deliveryNotes.trim()) {
          docPayload.deliveryNotes = order.deliveryNotes.trim().slice(0, 240);
        }
        if (typeof order.deliveryPhone === 'string' && order.deliveryPhone.trim()) {
          docPayload.deliveryPhone = order.deliveryPhone.trim().slice(0, 32);
        }
        if (typeof order.photoConfirmationRequested === 'boolean') {
          docPayload.photoConfirmationRequested = order.photoConfirmationRequested;
        }
        if (typeof order.ringDoorbellOnArrival === 'boolean') {
          docPayload.ringDoorbellOnArrival = order.ringDoorbellOnArrival;
        }
        if (typeof order.smsStatusUpdatesEnabled === 'boolean') {
          docPayload.smsStatusUpdatesEnabled = order.smsStatusUpdatesEnabled;
        }
        if (
          typeof order.deliveryPhotoDataUrl === 'string' &&
          order.deliveryPhotoDataUrl.startsWith('data:image/') &&
          order.deliveryPhotoDataUrl.length <= 240000
        ) {
          docPayload.deliveryPhotoDataUrl = order.deliveryPhotoDataUrl;
        }
        if (Array.isArray(order.deliveryPhotoDataUrls)) {
          const safeGallery = order.deliveryPhotoDataUrls
            .filter(
              (u): u is string =>
                typeof u === 'string' &&
                u.startsWith('data:image/') &&
                u.length <= 160000
            )
            .slice(0, 4);
          if (safeGallery.length > 0) {
            docPayload.deliveryPhotoDataUrls = safeGallery;
            if (!docPayload.deliveryPhotoDataUrl) {
              docPayload.deliveryPhotoDataUrl = safeGallery[0];
            }
          }
        }
        if (
          order.entrancePin &&
          Number.isFinite(order.entrancePin.lat) &&
          Number.isFinite(order.entrancePin.lng)
        ) {
          docPayload.entrancePin = {
            lat: Number(order.entrancePin.lat.toFixed(6)),
            lng: Number(order.entrancePin.lng.toFixed(6)),
          };
        }
        await setDoc(doc(db, 'users', user.uid, 'orders', safeId), docPayload);
        // Feed multi-item checkout baskets into Frequently Bought Together co-purchase patterns
        const uniqueOrderProductIds = Array.from(
          new Set(order.items.map((it) => it.productId).filter(Boolean))
        ).slice(0, 6);
        if (uniqueOrderProductIds.length >= 2) {
          const anchor = uniqueOrderProductIds[0].trim().slice(0, 64);
          for (const companionRaw of uniqueOrderProductIds.slice(1, 4)) {
            const companion = companionRaw.trim().slice(0, 64);
            if (!anchor || !companion || anchor === companion) continue;
            const pairId = sanitizeId(`${anchor}__${companion}`);
            const pairRef = doc(db, 'purchasePatterns', pairId);
            void (async () => {
              try {
                const snap = await getDoc(pairRef);
                if (snap.exists()) {
                  await updateDoc(pairRef, {
                    coPurchaseCount: increment(1),
                    lastPurchasedAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                } else {
                  await setDoc(pairRef, {
                    anchorProductId: anchor,
                    companionProductId: companion,
                    coPurchaseCount: 1,
                    lastPurchasedAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }
              } catch {
                // Non-blocking co-purchase telemetry
              }
            })();
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [user, ensureParentUserDoc]
  );

  const updateOrderLifecycleInCloud = useCallback(
    async (order: OrderRecord, patch: OrderLifecyclePatch): Promise<boolean> => {
      if (!user) return false;
      const ordersCol = collection(db, 'users', user.uid, 'orders');
      let targetDocId = order.firestoreDocId;
      try {
        if (!targetDocId) {
          const matchSnap = await getDocs(
            query(
              ordersCol,
              where('ownerId', '==', user.uid),
              where('orderNumber', '==', order.orderNumber),
              limit(1)
            )
          );
          if (!matchSnap.empty) {
            targetDocId = matchSnap.docs[0].id;
          }
        }
        if (!targetDocId) return false;
        const ref = doc(db, 'users', user.uid, 'orders', sanitizeId(targetDocId));
        if (patch.orderState === 'cancelled') {
          await updateDoc(ref, {
            orderState: 'cancelled',
            cancellationReason: patch.cancellationReason.trim().slice(0, 160),
            cancelledAt: patch.cancelledAt.trim().slice(0, 40),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(ref, {
            orderState: patch.orderState,
            returnRequest: {
              type: patch.returnRequest.type,
              reason: patch.returnRequest.reason.trim().slice(0, 160),
              pickupSlot: patch.returnRequest.pickupSlot.trim().slice(0, 80),
              requestedAt: patch.returnRequest.requestedAt.trim().slice(0, 40),
              status: patch.returnRequest.status,
            },
            updatedAt: serverTimestamp(),
          });
        }
        return true;
      } catch (error) {
        try {
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `users/${user.uid}/orders/${targetDocId ?? order.orderNumber}`
          );
        } catch {
          // Allow optimistic local update to stay responsive
        }
        return false;
      }
    },
    [user]
  );

  const updateOrderDeliveryNotesInCloud = useCallback(
    async (
      order: OrderRecord,
      deliveryNotes: string,
      deliveryPhone?: string,
      photoConfirmationRequested?: boolean,
      deliveryPhotoDataUrl?: string,
      ringDoorbellOnArrival?: boolean,
      deliveryPhotoDataUrls?: string[],
      entrancePin?: { lat: number; lng: number } | null,
      smsStatusUpdatesEnabled?: boolean
    ): Promise<boolean> => {
      if (!user) return false;
      const ordersCol = collection(db, 'users', user.uid, 'orders');
      let targetDocId = order.firestoreDocId;
      try {
        if (!targetDocId) {
          const matchSnap = await getDocs(
            query(
              ordersCol,
              where('ownerId', '==', user.uid),
              where('orderNumber', '==', order.orderNumber),
              limit(1)
            )
          );
          if (!matchSnap.empty) {
            targetDocId = matchSnap.docs[0].id;
          }
        }
        if (!targetDocId) return false;
        const ref = doc(db, 'users', user.uid, 'orders', sanitizeId(targetDocId));
        const updatePayload: Record<string, unknown> = {
          deliveryNotes: deliveryNotes.trim().slice(0, 240),
          updatedAt: serverTimestamp(),
        };
        if (typeof deliveryPhone === 'string') {
          updatePayload.deliveryPhone = deliveryPhone.trim().slice(0, 32);
        }
        if (typeof photoConfirmationRequested === 'boolean') {
          updatePayload.photoConfirmationRequested = photoConfirmationRequested;
        }
        if (typeof ringDoorbellOnArrival === 'boolean') {
          updatePayload.ringDoorbellOnArrival = ringDoorbellOnArrival;
        }
        if (typeof smsStatusUpdatesEnabled === 'boolean') {
          updatePayload.smsStatusUpdatesEnabled = smsStatusUpdatesEnabled;
        }
        if (Array.isArray(deliveryPhotoDataUrls)) {
          const safeGallery = deliveryPhotoDataUrls
            .map((u) => (typeof u === 'string' ? u.trim() : ''))
            .filter(
              (u) => u.startsWith('data:image/') && u.length <= 160000
            )
            .slice(0, 4);
          updatePayload.deliveryPhotoDataUrls = safeGallery;
          updatePayload.deliveryPhotoDataUrl = safeGallery[0] ?? '';
        } else if (typeof deliveryPhotoDataUrl === 'string') {
          const cleanedPhoto = deliveryPhotoDataUrl.trim();
          if (
            cleanedPhoto === '' ||
            (cleanedPhoto.startsWith('data:image/') &&
              cleanedPhoto.length <= 240000)
          ) {
            updatePayload.deliveryPhotoDataUrl = cleanedPhoto;
          }
        }
        if (entrancePin === null) {
          updatePayload.entrancePin = null;
        } else if (
          entrancePin &&
          Number.isFinite(entrancePin.lat) &&
          Number.isFinite(entrancePin.lng)
        ) {
          updatePayload.entrancePin = {
            lat: Number(entrancePin.lat.toFixed(6)),
            lng: Number(entrancePin.lng.toFixed(6)),
          };
        }
        await updateDoc(ref, updatePayload);
        return true;
      } catch (error) {
        try {
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `users/${user.uid}/orders/${targetDocId ?? order.orderNumber}`
          );
        } catch {
          // Keep optimistic local update responsive if offline
        }
        return false;
      }
    },
    [user]
  );

  const subscribeProductQuestions = useCallback(
    (productId: string, onUpdate: (questions: ProductQuestion[]) => void) => {
      const safeProductId = productId.trim().slice(0, 64);
      if (!safeProductId) {
        onUpdate([]);
        return () => {};
      }
      const q = query(
        collection(db, 'productQuestions'),
        where('productId', '==', safeProductId),
        limit(30)
      );
      return onSnapshot(
        q,
        (snap) => {
          const list: ProductQuestion[] = snap.docs
            .map((d) => {
              const data = d.data();
              const ms = data.createdAt?.toMillis?.() ?? Date.now();
              const rawTopic = data.topic;
              const topic: ProductQaTopic =
                rawTopic === 'specs' ||
                rawTopic === 'finishes' ||
                rawTopic === 'care'
                  ? rawTopic
                  : 'general';
              const upvotedBy = Array.isArray(data.upvotedBy)
                ? data.upvotedBy.filter(
                    (uid): uid is string => typeof uid === 'string'
                  )
                : [];
              return {
                id: d.id,
                productId: String(data.productId ?? safeProductId),
                authorId:
                  typeof data.authorId === 'string' ? data.authorId : undefined,
                authorName: String(data.authorName ?? 'Waterholic Shopper'),
                question: String(data.question ?? ''),
                topic,
                finishName:
                  typeof data.finishName === 'string' && data.finishName.trim()
                    ? data.finishName.trim()
                    : undefined,
                answer:
                  typeof data.answer === 'string' ? data.answer : undefined,
                answeredBy:
                  typeof data.answeredBy === 'string'
                    ? data.answeredBy
                    : undefined,
                helpfulCount: Math.max(0, Number(data.helpfulCount) || 0),
                upvotedBy,
                createdAt: new Date(ms).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                }),
                _sortMs: ms,
              };
            })
            .sort((a, b) => b._sortMs - a._sortMs)
            .map(({ _sortMs: _unused, ...rest }) => rest);
          onUpdate(list);
        },
        () => {
          // Keep Q&A resilient when offline or rules warming up
        }
      );
    },
    []
  );

  const submitProductQuestionToCloud = useCallback(
    async (payload: {
      productId: string;
      question: string;
      topic?: ProductQaTopic;
      finishName?: string;
      authorName?: string;
    }): Promise<ProductQuestion | null> => {
      if (!user) return null;
      const cleanQuestion = payload.question.trim().slice(0, 300);
      if (cleanQuestion.length < 5) return null;
      const safeProductId = payload.productId.trim().slice(0, 64);
      const qId = sanitizeId(
        `qa_${safeProductId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      );
      const authorName = (
        payload.authorName ||
        user.displayName ||
        'Verified Shopper'
      )
        .trim()
        .slice(0, 80);
      const safeTopic: ProductQaTopic =
        payload.topic === 'specs' ||
        payload.topic === 'finishes' ||
        payload.topic === 'care'
          ? payload.topic
          : 'general';
      const safeFinish = payload.finishName?.trim().slice(0, 60);
      const docData: Record<string, unknown> = {
        productId: safeProductId,
        authorId: user.uid,
        authorName,
        question: cleanQuestion,
        topic: safeTopic,
        helpfulCount: 0,
        upvotedBy: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeFinish) {
        docData.finishName = safeFinish;
      }
      try {
        await setDoc(doc(db, 'productQuestions', qId), docData);
        return {
          id: qId,
          productId: safeProductId,
          authorId: user.uid,
          authorName,
          question: cleanQuestion,
          topic: safeTopic,
          finishName: safeFinish,
          helpfulCount: 0,
          upvotedBy: [],
          createdAt: new Date().toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
        };
      } catch (error) {
        try {
          handleFirestoreError(
            error,
            OperationType.CREATE,
            `productQuestions/${qId}`
          );
        } catch {
          // Return null so caller falls back gracefully
        }
        return null;
      }
    },
    [user]
  );

  const upvoteProductQuestionInCloud = useCallback(
    async (questionId: string, _currentCount: number): Promise<boolean> => {
      if (!user) return false;
      const safeId = sanitizeId(questionId);
      try {
        await updateDoc(doc(db, 'productQuestions', safeId), {
          helpfulCount: increment(1),
          upvotedBy: arrayUnion(user.uid),
          updatedAt: serverTimestamp(),
        });
        return true;
      } catch {
        return false;
      }
    },
    [user]
  );

  const subscribeProductAnswers = useCallback(
    (questionId: string, onUpdate: (answers: ProductAnswer[]) => void) => {
      const safeQId = sanitizeId(questionId);
      if (!safeQId) {
        onUpdate([]);
        return () => {};
      }
      const q = query(
        collection(db, 'productQuestions', safeQId, 'answers'),
        limit(20)
      );
      return onSnapshot(
        q,
        (snap) => {
          const list: ProductAnswer[] = snap.docs
            .map((d) => {
              const data = d.data();
              const ms = data.createdAt?.toMillis?.() ?? Date.now();
              const upvotedBy = Array.isArray(data.upvotedBy)
                ? data.upvotedBy.filter(
                    (uid): uid is string => typeof uid === 'string'
                  )
                : [];
              return {
                id: d.id,
                questionId: String(data.questionId ?? safeQId),
                authorId:
                  typeof data.authorId === 'string' ? data.authorId : undefined,
                authorName: String(data.authorName ?? 'Waterholic Member'),
                answerText: String(data.answerText ?? ''),
                helpfulCount: Math.max(0, Number(data.helpfulCount) || 0),
                upvotedBy,
                isOfficial: Boolean(data.isOfficial),
                createdAt: new Date(ms).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                }),
                _sortMs: ms,
              };
            })
            .sort(
              (a, b) =>
                Number(Boolean(b.isOfficial)) - Number(Boolean(a.isOfficial)) ||
                b.helpfulCount - a.helpfulCount ||
                a._sortMs - b._sortMs
            )
            .map(({ _sortMs: _unused, ...rest }) => rest);
          onUpdate(list);
        },
        () => {
          // Keep Q&A answers resilient when offline
        }
      );
    },
    []
  );

  const submitProductAnswerToCloud = useCallback(
    async (payload: {
      questionId: string;
      answerText: string;
      authorName?: string;
    }): Promise<ProductAnswer | null> => {
      if (!user) return null;
      const cleanAnswer = payload.answerText.trim().slice(0, 500);
      if (cleanAnswer.length < 2) return null;
      const safeQId = sanitizeId(payload.questionId);
      const aId = sanitizeId(
        `ans_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      );
      const authorName = (
        payload.authorName ||
        user.displayName ||
        'Verified Owner'
      )
        .trim()
        .slice(0, 80);
      const isOfficial = user.email === 'gulshankumaritggv@gmail.com';
      try {
        await setDoc(doc(db, 'productQuestions', safeQId, 'answers', aId), {
          questionId: safeQId,
          authorId: user.uid,
          authorName,
          answerText: cleanAnswer,
          helpfulCount: 0,
          upvotedBy: [],
          isOfficial,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return {
          id: aId,
          questionId: safeQId,
          authorId: user.uid,
          authorName,
          answerText: cleanAnswer,
          helpfulCount: 0,
          upvotedBy: [],
          isOfficial,
          createdAt: new Date().toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
        };
      } catch (error) {
        try {
          handleFirestoreError(
            error,
            OperationType.CREATE,
            `productQuestions/${safeQId}/answers/${aId}`
          );
        } catch {
          // Return null so caller falls back gracefully
        }
        return null;
      }
    },
    [user]
  );

  const upvoteProductAnswerInCloud = useCallback(
    async (questionId: string, answerId: string): Promise<boolean> => {
      if (!user) return false;
      const safeQId = sanitizeId(questionId);
      const safeAId = sanitizeId(answerId);
      try {
        await updateDoc(doc(db, 'productQuestions', safeQId, 'answers', safeAId), {
          helpfulCount: increment(1),
          upvotedBy: arrayUnion(user.uid),
          updatedAt: serverTimestamp(),
        });
        return true;
      } catch {
        return false;
      }
    },
    [user]
  );

  const subscribePurchasePatterns = useCallback(
    (
      anchorProductId: string,
      onUpdate: (counts: Record<string, number>) => void
    ) => {
      const safeAnchor = anchorProductId.trim().slice(0, 64);
      if (!safeAnchor) {
        onUpdate({});
        return () => {};
      }
      const q = query(
        collection(db, 'purchasePatterns'),
        where('anchorProductId', '==', safeAnchor),
        limit(12)
      );
      return onSnapshot(
        q,
        (snap) => {
          const map: Record<string, number> = {};
          for (const d of snap.docs) {
            const data = d.data();
            const companion =
              typeof data.companionProductId === 'string'
                ? data.companionProductId
                : '';
            const count = Math.max(0, Number(data.coPurchaseCount) || 0);
            if (companion && count > 0) {
              map[companion] = count;
            }
          }
          onUpdate(map);
        },
        () => {
          // Keep FBT UI resilient when offline
        }
      );
    },
    []
  );

  const recordPurchasePatternsInCloud = useCallback(
    async (productIds: string[]): Promise<boolean> => {
      if (!user) return false;
      const uniqueIds = Array.from(
        new Set(
          productIds
            .map((id) => id.trim().slice(0, 64))
            .filter((id) => id.length > 0)
        )
      ).slice(0, 5);
      if (uniqueIds.length < 2) return false;

      const anchor = uniqueIds[0];
      const companions = uniqueIds.slice(1);
      let recordedAny = false;

      await Promise.all(
        companions.map(async (companion) => {
          if (anchor === companion) return;
          const pairId = sanitizeId(`${anchor}__${companion}`);
          const ref = doc(db, 'purchasePatterns', pairId);
          try {
            const snap = await getDoc(ref);
            if (snap.exists()) {
              await updateDoc(ref, {
                coPurchaseCount: increment(1),
                lastPurchasedAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } else {
              await setDoc(ref, {
                anchorProductId: anchor,
                companionProductId: companion,
                coPurchaseCount: 1,
                lastPurchasedAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            recordedAny = true;
          } catch {
            // Keep bundle add-to-bag smooth even if offline
          }
        })
      );

      return recordedAny;
    },
    [user]
  );

  const saveCreationToCloud = useCallback(
    async (creation: {
      kind: 'image' | 'edit' | 'reel';
      title: string;
      prompt: string;
      aspectRatio: '1:1' | '16:9' | '9:16' | '3:4' | '4:3';
      previewDataUrl?: string;
    }) => {
      if (!user) return;
      await ensureParentUserDoc(user);
      const safeId = sanitizeId(`cr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const path = `users/${user.uid}/creations/${safeId}`;
      try {
        const compressed = creation.previewDataUrl
          ? await compressDataUrl(creation.previewDataUrl)
          : undefined;
        const payload: Record<string, unknown> = {
          ownerId: user.uid,
          kind: creation.kind,
          title: creation.title.slice(0, 140) || 'Custom Waterholic Design',
          prompt: creation.prompt.slice(0, 1200) || 'Waterholic studio design',
          aspectRatio: creation.aspectRatio,
          createdAt: serverTimestamp(),
        };
        if (compressed) {
          payload.previewDataUrl = compressed;
        }
        await setDoc(doc(db, 'users', user.uid, 'creations', safeId), payload);
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [user, ensureParentUserDoc]
  );

  const deleteCreationFromCloud = useCallback(
    async (creationId: string) => {
      if (!user) return;
      const safeId = sanitizeId(creationId);
      const path = `users/${user.uid}/creations/${safeId}`;
      try {
        await deleteDoc(doc(db, 'users', user.uid, 'creations', safeId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [user]
  );

  const saveChatTurnToCloud = useCallback(
    async (msg: {
      role: 'user' | 'assistant';
      text: string;
      model: string;
      groundingMode: 'none' | 'search' | 'maps';
    }) => {
      if (!user) return;
      await ensureParentUserDoc(user);
      const safeId = sanitizeId(`msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const path = `users/${user.uid}/chatMessages/${safeId}`;
      try {
        await setDoc(doc(db, 'users', user.uid, 'chatMessages', safeId), {
          ownerId: user.uid,
          role: msg.role,
          text: msg.text.slice(0, 8000),
          model: msg.model.slice(0, 80),
          groundingMode: msg.groundingMode,
          createdAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [user, ensureParentUserDoc]
  );

  const claimReferralCodeInCloud = useCallback(
    async (
      rawCode: string
    ): Promise<{
      ok: boolean;
      message: string;
      referrerName?: string;
      rewardCode?: string;
    }> => {
      if (!user) {
        return {
          ok: false,
          message: 'Please sign in with Google to redeem a friend referral code.',
        };
      }
      const code = normalizeReferralCode(rawCode);
      if (code.length < 4 || code.length > 20) {
        return {
          ok: false,
          message: 'Enter a valid Waterholic referral code (e.g. WH-7K4M9P).',
        };
      }
      if (myReferralCode && code === myReferralCode) {
        return {
          ok: false,
          message: 'You cannot redeem your own referral code. Share it with a friend instead!',
        };
      }

      const claimPath = `referrals/${user.uid}`;
      try {
        await ensureParentUserDoc(user);

        const existingClaim = await getDoc(doc(db, 'referrals', user.uid));
        if (existingClaim.exists()) {
          const prevCode = String(existingClaim.data().referralCode ?? '');
          setClaimedReferralCode(prevCode || code);
          clearPendingReferralCode();
          return {
            ok: false,
            message: prevCode
              ? `You already redeemed referral code ${prevCode}. Each account can claim one invite.`
              : 'You have already redeemed a friend referral invite.',
          };
        }

        const codeSnap = await getDoc(doc(db, 'referralCodes', code));
        if (!codeSnap.exists()) {
          return {
            ok: false,
            message: `Referral code "${code}" was not found. Double-check the link from your friend.`,
          };
        }

        const codeData = codeSnap.data();
        const referrerId = String(codeData.ownerId ?? '');
        const referrerName = String(codeData.ownerName ?? 'a Waterholic member');

        if (!referrerId || referrerId === user.uid) {
          return {
            ok: false,
            message: 'You cannot redeem your own referral code. Share it with a friend instead!',
          };
        }

        const referredName = (user.displayName || user.email?.split('@')[0] || 'Waterholic Friend')
          .trim()
          .slice(0, 80);

        await setDoc(doc(db, 'referrals', user.uid), {
          referrerId,
          referredUserId: user.uid,
          referredName,
          referralCode: code,
          status: 'completed',
          rewardLabel: 'Glacier Elite +1 · GLACIER15',
          createdAt: serverTimestamp(),
        });

        // Log 'Pending Purchase' in the referrer's Activity Feed
        const pendingEventId = sanitizeId(`pending_${code}_${user.uid}`);
        await setDoc(doc(db, 'referralActivity', pendingEventId), {
          referrerId,
          referralCode: code,
          status: 'pending_purchase',
          title: `${referredName} claimed your invite`,
          detail: 'Pending Purchase · GLACIER15 unlocked and ready for their first bottle order.',
          actorId: user.uid,
          actorName: referredName,
          createdAt: serverTimestamp(),
        }).catch(() => {});

        await updateDoc(doc(db, 'users', user.uid), {
          referredByCode: code,
          updatedAt: serverTimestamp(),
        }).catch(() => {});

        setClaimedReferralCode(code);
        setClaimedReferrerName(referrerName);
        clearPendingReferralCode();

        return {
          ok: true,
          referrerName,
          rewardCode: 'GLACIER15',
          message: `Invite from ${referrerName} confirmed! Use code GLACIER15 in your bag for 15% off.`,
        };
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.CREATE, claimPath);
        } catch {
          // Return clean user-facing message
        }
        return {
          ok: false,
          message:
            'Could not verify that referral code right now. Ensure your account email is verified and try again.',
        };
      }
    },
    [user, myReferralCode, ensureParentUserDoc]
  );

  const recordReferralShareEventInCloud = useCallback(
    async (channel: 'copy_link' | 'copy_code' | 'web_share') => {
      if (!user || !myReferralCode) return;
      // Avoid flooding the feed with repeated clicks within the same minute
      const minuteBucket = Math.floor(Date.now() / 60000);
      const eventId = sanitizeId(`share_${channel}_${user.uid}_${minuteBucket}`);
      const titleMap = {
        copy_link: 'Referral link copied',
        copy_code: `Invite code ${myReferralCode} copied`,
        web_share: 'Referral invite shared',
      };
      const detailMap = {
        copy_link: 'Waiting for your friend to click the link and claim GLACIER15.',
        copy_code: 'Ready for a friend to redeem inside Refer & Earn.',
        web_share: 'Sent via native share sheet — tracking link clicks in real time.',
      };
      try {
        const ref = doc(db, 'referralActivity', eventId);
        const snap = await getDoc(ref);
        if (snap.exists()) return;
        await setDoc(ref, {
          referrerId: user.uid,
          referralCode: myReferralCode,
          status: 'link_shared',
          title: titleMap[channel],
          detail: detailMap[channel],
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking activity log
      }
    },
    [user, myReferralCode]
  );

  const recordReferralClickInCloud = useCallback(
    async (rawCode: string) => {
      if (!user) return;
      const code = normalizeReferralCode(rawCode);
      if (code.length < 4 || code.length > 20) return;
      if (myReferralCode && code === myReferralCode) return;
      try {
        const codeSnap = await getDoc(doc(db, 'referralCodes', code));
        if (!codeSnap.exists()) return;
        const referrerId = String(codeSnap.data().ownerId ?? '');
        if (!referrerId || referrerId === user.uid) return;

        const clickEventId = sanitizeId(`click_${code}_${user.uid}`);
        const clickRef = doc(db, 'referralActivity', clickEventId);
        const existingClick = await getDoc(clickRef);
        if (existingClick.exists()) return;

        const visitorName = (
          user.displayName ||
          user.email?.split('@')[0] ||
          'A friend'
        )
          .trim()
          .slice(0, 80);

        await setDoc(clickRef, {
          referrerId,
          referralCode: code,
          status: 'link_clicked',
          title: `${visitorName} opened your invite link`,
          detail: `Link Clicked via ${code} · Viewing Waterholic storefront.`,
          actorId: user.uid,
          actorName: visitorName,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking activity log
      }
    },
    [user, myReferralCode]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin,
        authLoading,
        authError,
        inventoryMap,
        cloudCreations,
        cloudOrders,
        cloudChatHistory,
        cloudSubscriptions,
        cloudAlerts,
        myReferralCode,
        cloudReferrals,
        cloudReferralActivity,
        claimedReferralCode,
        claimedReferrerName,
        claimReferralCodeInCloud,
        recordReferralShareEventInCloud,
        recordReferralClickInCloud,
        signInWithGoogle,
        signOutUser,
        loadCloudUserBundle,
        syncProfileToCloud,
        savePincodeToCloud,
        syncHydrationToCloud,
        saveOrderToCloud,
        updateOrderLifecycleInCloud,
        updateOrderDeliveryNotesInCloud,
        subscribeProductQuestions,
        submitProductQuestionToCloud,
        upvoteProductQuestionInCloud,
        subscribeProductAnswers,
        submitProductAnswerToCloud,
        upvoteProductAnswerInCloud,
        subscribePurchasePatterns,
        recordPurchasePatternsInCloud,
        saveCreationToCloud,
        deleteCreationFromCloud,
        saveChatTurnToCloud,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
