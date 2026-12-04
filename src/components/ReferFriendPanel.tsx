import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  Award,
  Check,
  Clock,
  Copy,
  Crown,
  Gift,
  Link2,
  Lock,
  LogIn,
  MousePointerClick,
  Mountain,
  Share2,
  ShoppingBag,
  Snowflake,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type {
  GlacierEliteTierId,
  ReferralActivityEvent,
  ReferralActivityStatus,
  ReferralLeaderboardEntry,
} from '../types/profile';
import { subscribeReferralLeaderboard } from '../services/firestoreCommerceSuite';
import {
  buildReferralShareUrl,
  evaluateGlacierEliteStatus,
  GLACIER_ELITE_TIERS,
  normalizeReferralCode,
  readPendingReferralCode,
} from '../utils/referrals';

interface ReferFriendPanelProps {
  pendingReferralCode?: string | null;
  onShowToast?: (message: string) => void;
}

type ActivityFilter = 'all' | ReferralActivityStatus;

const ACTIVITY_STATUS_META: Record<
  ReferralActivityStatus,
  { label: string; tone: 'clicked' | 'pending' | 'unlocked' | 'shared' }
> = {
  link_clicked: { label: 'Link Clicked', tone: 'clicked' },
  pending_purchase: { label: 'Pending Purchase', tone: 'pending' },
  badge_unlocked: { label: 'Badge Unlocked', tone: 'unlocked' },
  link_shared: { label: 'Link Shared', tone: 'shared' },
};

function ActivityStatusIcon({
  status,
  size = 14,
}: {
  status: ReferralActivityStatus;
  size?: number;
}) {
  switch (status) {
    case 'link_clicked':
      return <MousePointerClick size={size} aria-hidden="true" />;
    case 'pending_purchase':
      return <ShoppingBag size={size} aria-hidden="true" />;
    case 'badge_unlocked':
      return <Snowflake size={size} aria-hidden="true" />;
    default:
      return <Share2 size={size} aria-hidden="true" />;
  }
}

function TierCrestIcon({
  tierId,
  size = 18,
}: {
  tierId: GlacierEliteTierId;
  size?: number;
}) {
  switch (tierId) {
    case 'frost':
      return <Snowflake size={size} aria-hidden="true" />;
    case 'permafrost':
      return <Sparkles size={size} aria-hidden="true" />;
    case 'summit':
      return <Mountain size={size} aria-hidden="true" />;
    case 'sovereign':
      return <Crown size={size} aria-hidden="true" />;
    default:
      return <Award size={size} aria-hidden="true" />;
  }
}

function AnimatedSuccessCheck({ size = 15 }: { size?: number }) {
  return (
    <span className="referral-copy-check-wrap" aria-hidden="true">
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className="referral-copy-check-svg"
      >
        <circle
          cx="12"
          cy="12"
          r="9.5"
          stroke="currentColor"
          strokeWidth="2"
          className="referral-copy-check-ring"
        />
        <path
          d="M7.8 12.3L10.7 15.2L16.5 9.2"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="referral-copy-check-path"
        />
      </svg>
    </span>
  );
}

export function ReferFriendPanel({
  pendingReferralCode,
  onShowToast,
}: ReferFriendPanelProps) {
  const {
    user,
    authLoading,
    signInWithGoogle,
    myReferralCode,
    cloudReferrals,
    cloudReferralActivity,
    claimedReferralCode,
    claimedReferrerName,
    claimReferralCodeInCloud,
    recordReferralShareEventInCloud,
  } = useAuth();

  const [copiedTarget, setCopiedTarget] = useState<'link' | 'code' | 'perk' | null>(null);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [claimInput, setClaimInput] = useState<string>(() => {
    const initial = pendingReferralCode || readPendingReferralCode() || '';
    return normalizeReferralCode(initial);
  });
  const [claiming, setClaiming] = useState(false);
  const [claimFeedback, setClaimFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [leaderboard, setLeaderboard] = useState<ReferralLeaderboardEntry[]>([]);

  useEffect(() => {
    const unsub = subscribeReferralLeaderboard((entries) => {
      setLeaderboard(entries);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (pendingReferralCode) {
      setClaimInput(normalizeReferralCode(pendingReferralCode));
    }
  }, [pendingReferralCode]);

  const status = useMemo(
    () => evaluateGlacierEliteStatus(cloudReferrals.length),
    [cloudReferrals.length]
  );

  const shareUrl = useMemo(
    () => (myReferralCode ? buildReferralShareUrl(myReferralCode) : ''),
    [myReferralCode]
  );

  const eliteTiers = useMemo(
    () => GLACIER_ELITE_TIERS.filter((tier) => tier.level > 0),
    []
  );

  // Combine persisted Firestore activity events with any unlocked badge milestones not yet echoed
  const activityFeed = useMemo<ReferralActivityEvent[]>(() => {
    const events = [...cloudReferralActivity];
    const hasBadgeTitle = new Set(
      events
        .filter((e) => e.status === 'badge_unlocked')
        .map((e) => e.badgeName || e.title)
    );

    if (user && status.unlockedEliteTiers.length > 0) {
      status.unlockedEliteTiers.forEach((tier) => {
        if (!hasBadgeTitle.has(tier.shortLabel)) {
          events.push({
            id: `derived_badge_${tier.id}`,
            referrerId: user.uid,
            referralCode: myReferralCode || 'WH-ELITE',
            status: 'badge_unlocked',
            title: `${tier.name} Unlocked`,
            detail: `${tier.perkTitle} activated at ${tier.minReferrals} verified ${
              tier.minReferrals === 1 ? 'referral' : 'referrals'
            }.`,
            badgeName: tier.shortLabel,
            createdAt: 'Unlocked',
            createdAtMs: Date.now(),
          });
        }
      });
    }

    return events.sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [cloudReferralActivity, user, status.unlockedEliteTiers, myReferralCode]);

  const activityCounts = useMemo(() => {
    const counts = {
      all: activityFeed.length,
      link_clicked: 0,
      pending_purchase: 0,
      badge_unlocked: 0,
      link_shared: 0,
    };
    activityFeed.forEach((ev) => {
      counts[ev.status] += 1;
    });
    return counts;
  }, [activityFeed]);

  const filteredActivity = useMemo(() => {
    if (activityFilter === 'all') return activityFeed;
    return activityFeed.filter((ev) => ev.status === activityFilter);
  }, [activityFeed, activityFilter]);

  const handleCopy = async (
    value: string,
    target: 'link' | 'code' | 'perk',
    toastMsg: string
  ) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(target);
      onShowToast?.(toastMsg);
      if (target === 'link') {
        void recordReferralShareEventInCloud('copy_link');
      } else if (target === 'code') {
        void recordReferralShareEventInCloud('copy_code');
      }
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev));
      }, 2200);
    } catch {
      onShowToast?.('Unable to access clipboard. Copy the code manually.');
    }
  };

  const handleShareInvite = async () => {
    if (!shareUrl || !myReferralCode) return;
    const shareText = `Join me on Waterholic with my invite code ${myReferralCode} for 15% off (code GLACIER15) and glacier-cold hydration gear.`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Waterholic Glacier Elite Invite',
          text: shareText,
          url: shareUrl,
        });
        void recordReferralShareEventInCloud('web_share');
        onShowToast?.('Referral invite shared!');
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    await handleCopy(
      shareUrl,
      'link',
      'Copied your unique referral link! Share it with a friend.'
    );
  };

  const handleRedeemSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (claiming) return;
    const cleaned = normalizeReferralCode(claimInput);
    if (!cleaned) {
      setClaimFeedback({
        ok: false,
        message: 'Enter a friend’s referral code (for example WH-7K4M9P).',
      });
      return;
    }
    setClaiming(true);
    setClaimFeedback(null);
    try {
      const result = await claimReferralCodeInCloud(cleaned);
      setClaimFeedback({ ok: result.ok, message: result.message });
      if (result.ok) {
        setClaimInput('');
        onShowToast?.(result.message);
      }
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="profile-stack referral-panel" data-testid="refer-friend-panel">
      {/* Glacier Elite Status Banner */}
      <div
        className={`profile-card glacier-status-card${
          status.isGlacierElite ? ' is-elite' : ''
        }`}
      >
        <div className="glacier-status-head">
          <div className="glacier-crest-badge" aria-hidden="true">
            <TierCrestIcon tierId={status.currentTier.id} size={22} />
          </div>
          <div className="glacier-status-copy">
            <span className="glacier-kicker">
              {status.isGlacierElite
                ? `Glacier Elite · Tier ${status.currentTier.level} Unlocked`
                : 'Waterholic Referral Program'}
            </span>
            <h3>{status.currentTier.name}</h3>
            <p className="profile-muted">{status.currentTier.perkDescription}</p>
          </div>
        </div>

        <div className="glacier-progress-block">
          <div className="glacier-progress-meta tabular-nums">
            <span>
              <strong>{status.referralCount}</strong>{' '}
              {status.referralCount === 1
                ? 'successful referral'
                : 'successful referrals'}
            </span>
            <span>
              {status.nextTier
                ? `${status.referralsToNext} more for ${status.nextTier.shortLabel}`
                : 'All Glacier Elite tiers unlocked'}
            </span>
          </div>
          <div
            className="glacier-progress-track"
            role="progressbar"
            aria-valuenow={status.progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progress toward next Glacier Elite badge tier"
          >
            <div
              className="glacier-progress-fill"
              style={{
                width: `${Math.max(status.referralCount > 0 ? 12 : 4, status.progressPct)}%`,
              }}
            />
          </div>
        </div>

        {status.currentTier.rewardCode && (
          <div className="glacier-reward-strip">
            <div className="glacier-reward-info">
              <Gift size={14} aria-hidden="true" />
              <span>
                Active perk code: <strong>{status.currentTier.rewardCode}</strong>
              </span>
            </div>
            <button
              type="button"
              className={`btn-card-ghost glacier-copy-perk-btn referral-copy-btn${
                copiedTarget === 'perk' ? ' is-copied' : ''
              }`}
              onClick={() =>
                void handleCopy(
                  status.currentTier.rewardCode ?? '',
                  'perk',
                  `Copied ${status.currentTier.rewardCode} — apply it in your bag!`
                )
              }
            >
              {copiedTarget === 'perk' ? (
                <>
                  <AnimatedSuccessCheck size={14} />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy size={13} aria-hidden="true" />
                  <span>Copy Code</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Personal Unique Referral Link */}
      <div className="profile-card referral-link-card">
        <div className="profile-card-head">
          <div>
            <h3>Your Unique Invite Link</h3>
            <p className="profile-muted">
              Friends get 15% off with <strong>GLACIER15</strong> and every verified
              sign-up advances your Glacier Elite crest.
            </p>
          </div>
          <span className="referral-link-icon" aria-hidden="true">
            <Link2 size={16} />
          </span>
        </div>

        {user ? (
          <>
            <div className="referral-code-row">
              <div className="referral-code-pill">
                <span className="referral-code-label">Invite Code</span>
                <strong className="tabular-nums" data-testid="user-referral-code">
                  {myReferralCode || 'Generating...'}
                </strong>
              </div>
              <button
                type="button"
                className={`btn-card-secondary referral-inline-btn referral-copy-btn${
                  copiedTarget === 'code' ? ' is-copied' : ''
                }`}
                disabled={!myReferralCode}
                onClick={() =>
                  void handleCopy(
                    myReferralCode,
                    'code',
                    `Copied invite code ${myReferralCode}`
                  )
                }
              >
                {copiedTarget === 'code' ? (
                  <>
                    <AnimatedSuccessCheck size={14} />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={13} aria-hidden="true" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
            </div>

            <div className="referral-url-box">
              <input
                type="text"
                readOnly
                value={shareUrl || 'Syncing your unique link...'}
                aria-label="Your unique referral link"
                className="referral-url-input"
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>

            <div className="referral-share-actions">
              <button
                type="button"
                className={`btn-card-primary referral-copy-link-btn referral-copy-btn${
                  copiedTarget === 'link' ? ' is-copied' : ''
                }`}
                disabled={!shareUrl}
                data-testid="copy-referral-link-btn"
                onClick={() =>
                  void handleCopy(
                    shareUrl,
                    'link',
                    'Copied your unique referral link!'
                  )
                }
              >
                {copiedTarget === 'link' ? (
                  <>
                    <AnimatedSuccessCheck size={16} />
                    <span className="referral-copy-success-label">Link Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} aria-hidden="true" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
              <button
                type="button"
                className="btn-card-secondary"
                disabled={!shareUrl}
                data-testid="share-referral-link-btn"
                onClick={() => void handleShareInvite()}
              >
                <Share2 size={14} aria-hidden="true" />
                Share Invite
              </button>
            </div>
          </>
        ) : (
          <div className="referral-guest-gate">
            <p className="profile-muted">
              Sign in with Google to generate your permanent Waterholic referral link
              and track friends in Firestore.
            </p>
            <button
              type="button"
              className="btn-card-primary"
              disabled={authLoading}
              onClick={() => void signInWithGoogle().catch(() => {})}
            >
              <LogIn size={14} aria-hidden="true" />
              {authLoading ? 'Signing in...' : 'Sign in to Get Your Link'}
            </button>
          </div>
        )}
      </div>

      {/* Live Referral Activity Feed */}
      <div className="profile-card referral-activity-card" data-testid="referral-activity-feed">
        <div className="profile-card-head">
          <div>
            <h3>Activity Feed</h3>
            <p className="profile-muted">
              Live status timeline for your shared referral links &amp; Glacier Elite
              unlocks.
            </p>
          </div>
          <span className="glacier-tier-counter tabular-nums">
            <Activity size={13} aria-hidden="true" /> {activityFeed.length}
          </span>
        </div>

        <div
          className="referral-activity-filters"
          role="tablist"
          aria-label="Filter referral activity by status"
        >
          {(
            [
              { id: 'all', label: `All (${activityCounts.all})` },
              {
                id: 'link_clicked',
                label: `Link Clicked (${activityCounts.link_clicked})`,
              },
              {
                id: 'pending_purchase',
                label: `Pending Purchase (${activityCounts.pending_purchase})`,
              },
              {
                id: 'badge_unlocked',
                label: `Badge Unlocked (${activityCounts.badge_unlocked})`,
              },
            ] as const
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={activityFilter === chip.id}
              className={`referral-activity-filter-btn${
                activityFilter === chip.id ? ' is-active' : ''
              }`}
              data-testid={`activity-filter-${chip.id}`}
              onClick={() => setActivityFilter(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {filteredActivity.length === 0 ? (
          <div className="referral-activity-empty">
            <div className="referral-activity-stages" aria-label="Tracked link statuses">
              <span className="referral-status-pill is-clicked">
                <MousePointerClick size={11} aria-hidden="true" />
                Link Clicked
              </span>
              <span className="referral-status-arrow" aria-hidden="true">
                →
              </span>
              <span className="referral-status-pill is-pending">
                <ShoppingBag size={11} aria-hidden="true" />
                Pending Purchase
              </span>
              <span className="referral-status-arrow" aria-hidden="true">
                →
              </span>
              <span className="referral-status-pill is-unlocked">
                <Snowflake size={11} aria-hidden="true" />
                Badge Unlocked
              </span>
            </div>
            <p className="profile-muted">
              {user
                ? activityFilter === 'all'
                  ? 'Copy or share your invite link above to start tracking Link Clicked, Pending Purchase, and Badge Unlocked events in real time.'
                  : `No "${
                      ACTIVITY_STATUS_META[activityFilter].label
                    }" events recorded yet.`
                : 'Sign in with Google to view live status updates for your shared referral links.'}
            </p>
          </div>
        ) : (
          <ul className="referral-activity-list">
            {filteredActivity.map((event) => {
              const meta = ACTIVITY_STATUS_META[event.status];
              return (
                <li
                  key={event.id}
                  className={`referral-activity-item is-${meta.tone}`}
                >
                  <span
                    className={`referral-activity-dot is-${meta.tone}`}
                    aria-hidden="true"
                  >
                    <ActivityStatusIcon status={event.status} size={14} />
                  </span>
                  <div className="referral-activity-body">
                    <div className="referral-activity-top">
                      <span className={`referral-status-pill is-${meta.tone}`}>
                        {meta.label}
                      </span>
                      <span className="referral-activity-time tabular-nums">
                        <Clock size={11} aria-hidden="true" />
                        {event.createdAt}
                      </span>
                    </div>
                    <strong className="referral-activity-title">
                      {event.title}
                    </strong>
                    <p className="referral-activity-detail">{event.detail}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Glacier Elite Badge Tiers Ladder */}
      <div className="profile-card">
        <div className="profile-card-head">
          <div>
            <h3>Glacier Elite Badge Tiers</h3>
            <p className="profile-muted">
              Unlock exclusive status crests &amp; store perks as friends join via your
              link.
            </p>
          </div>
          <span className="glacier-tier-counter tabular-nums">
            {status.unlockedEliteTiers.length}/{eliteTiers.length} Unlocked
          </span>
        </div>

        <div className="glacier-tier-grid">
          {eliteTiers.map((tier) => {
            const unlocked = status.referralCount >= tier.minReferrals;
            const isCurrent = status.currentTier.id === tier.id;
            return (
              <div
                key={tier.id}
                className={`glacier-tier-card${unlocked ? ' is-unlocked' : ''}${
                  isCurrent ? ' is-current' : ''
                }`}
              >
                <div className="glacier-tier-card-top">
                  <span className="glacier-tier-icon" aria-hidden="true">
                    {unlocked ? (
                      <TierCrestIcon tierId={tier.id} size={16} />
                    ) : (
                      <Lock size={14} />
                    )}
                  </span>
                  <span className="glacier-tier-req tabular-nums">
                    {tier.minReferrals}{' '}
                    {tier.minReferrals === 1 ? 'Friend' : 'Friends'}
                  </span>
                </div>
                <strong className="glacier-tier-name">{tier.shortLabel}</strong>
                <span className="glacier-tier-perk-title">{tier.perkTitle}</span>
                <p className="glacier-tier-desc">{tier.perkDescription}</p>
                <div className="glacier-tier-state">
                  {unlocked ? (
                    <span className="glacier-state-pill is-unlocked">
                      <Check size={11} aria-hidden="true" />
                      {isCurrent ? 'Current Crest' : 'Unlocked'}
                    </span>
                  ) : (
                    <span className="glacier-state-pill tabular-nums">
                      {Math.max(0, tier.minReferrals - status.referralCount)} to go
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Redeem a Friend's Referral Code */}
      <div className="profile-card referral-claim-card">
        <div className="profile-card-head">
          <div>
            <h3>Have a Friend&apos;s Referral Code?</h3>
            <p className="profile-muted">
              Redeem an invite code to credit your friend toward Glacier Elite and
              unlock 15% off.
            </p>
          </div>
        </div>

        {claimedReferralCode ? (
          <div className="referral-claimed-banner" role="status">
            <Check size={16} aria-hidden="true" />
            <div>
              <strong>Invite Code {claimedReferralCode} Redeemed</strong>
              <p className="profile-muted">
                Credited to {claimedReferrerName || 'your friend'} · Use{' '}
                <strong>GLACIER15</strong> in your bag for 15% off.
              </p>
            </div>
          </div>
        ) : (
          <form className="referral-claim-form" onSubmit={handleRedeemSubmit}>
            <div className="referral-claim-row">
              <input
                type="text"
                value={claimInput}
                maxLength={20}
                placeholder="Enter code (e.g. WH-7K4M9P)"
                aria-label="Friend referral code"
                className="referral-claim-input"
                data-testid="referral-claim-input"
                onChange={(e) => {
                  setClaimInput(normalizeReferralCode(e.target.value));
                  if (claimFeedback) setClaimFeedback(null);
                }}
              />
              {user ? (
                <button
                  type="submit"
                  className="btn-card-primary referral-claim-btn"
                  disabled={claiming || claimInput.trim().length < 4}
                  data-testid="referral-claim-submit-btn"
                >
                  {claiming ? 'Verifying...' : 'Redeem'}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-card-primary referral-claim-btn"
                  disabled={authLoading}
                  onClick={() => void signInWithGoogle().catch(() => {})}
                >
                  <LogIn size={13} aria-hidden="true" />
                  Sign In
                </button>
              )}
            </div>
            {claimFeedback && (
              <p
                className={`referral-claim-feedback${
                  claimFeedback.ok ? ' is-success' : ' is-error'
                }`}
                role={claimFeedback.ok ? 'status' : 'alert'}
              >
                {claimFeedback.message}
              </p>
            )}
          </form>
        )}
      </div>

      {/* Live Firestore Successful Referrals Ledger */}
      <div className="profile-card">
        <div className="profile-card-head">
          <div>
            <h3>Successful Referrals</h3>
            <p className="profile-muted">
              Verified friends who joined using your unique Waterholic link.
            </p>
          </div>
          <span className="glacier-tier-counter tabular-nums">
            <Users size={13} aria-hidden="true" /> {cloudReferrals.length}
          </span>
        </div>

        {cloudReferrals.length === 0 ? (
          <div className="referral-empty-ledger">
            <Snowflake size={20} aria-hidden="true" />
            <p className="profile-muted">
              {user
                ? 'No completed referrals yet. Share your link above — your first friend unlocks Glacier Elite · Frost.'
                : 'Sign in with Google to view your real-time Firestore referral ledger.'}
            </p>
          </div>
        ) : (
          <ul className="referral-ledger-list">
            {cloudReferrals.map((ref) => (
              <li key={ref.id} className="referral-ledger-item">
                <div className="referral-ledger-main">
                  <span className="referral-ledger-avatar" aria-hidden="true">
                    {ref.referredName.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <strong>{ref.referredName}</strong>
                    <span className="profile-muted">{ref.createdAt}</span>
                  </div>
                </div>
                <span className="referral-ledger-pill">
                  <Check size={11} aria-hidden="true" />
                  Verified · +1
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Monthly Glacier Elite Ambassador Leaderboard */}
      <div
        className="profile-card glacier-leaderboard-card"
        data-testid="glacier-leaderboard-card"
      >
        <div className="profile-card-head">
          <div>
            <h3>Monthly Ambassador Leaderboard</h3>
            <p className="profile-muted">
              Top Glacier Elite community referrers — Tier 2+ automatically unlocks
              free express shipping &amp; GLACIER15 in your bag.
            </p>
          </div>
          <span className="glacier-tier-counter tabular-nums">
            <Trophy size={13} aria-hidden="true" /> Top {Math.max(leaderboard.length, 3)}
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="referral-empty-ledger">
            <Trophy size={18} aria-hidden="true" />
            <p className="profile-muted">
              Be the first Waterholic member on this month&apos;s Glacier Elite
              leaderboard — share your link to claim #1!
            </p>
          </div>
        ) : (
          <ol className="glacier-leaderboard-list">
            {leaderboard.slice(0, 8).map((entry, idx) => {
              const rank = idx + 1;
              const isMe = Boolean(user && entry.userId === user.uid);
              return (
                <li
                  key={entry.userId}
                  className={`glacier-leaderboard-row${isMe ? ' is-self' : ''}${
                    rank <= 3 ? ` is-rank-${rank}` : ''
                  }`}
                >
                  <span className="glacier-lb-rank tabular-nums">#{rank}</span>
                  <div className="glacier-lb-identity">
                    <strong>
                      {entry.displayName}
                      {isMe ? ' (You)' : ''}
                    </strong>
                    <span className="profile-muted">{entry.tierName}</span>
                  </div>
                  <span className="glacier-lb-count tabular-nums">
                    {entry.referralCount}{' '}
                    {entry.referralCount === 1 ? 'ref' : 'refs'}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
