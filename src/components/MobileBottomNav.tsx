import { Home, Package, QrCode, ShoppingBag, Store, User } from 'lucide-react';

export type MobileNavDestination =
  | 'home'
  | 'shop'
  | 'scan'
  | 'bag'
  | 'orders'
  | 'profile';

interface MobileBottomNavProps {
  activeDestination: MobileNavDestination;
  bagCount: number;
  hidden?: boolean;
  onSelect: (dest: MobileNavDestination) => void;
}

export function MobileBottomNav({
  activeDestination,
  bagCount,
  hidden = false,
  onSelect,
}: MobileBottomNavProps) {
  if (hidden) return null;

  const items: Array<{
    id: MobileNavDestination;
    label: string;
    ariaLabel?: string;
    icon: typeof Home;
    badge?: number;
    isAction?: boolean;
  }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'shop', label: 'Shop', icon: Store },
    {
      id: 'scan',
      label: 'Scan',
      ariaLabel: 'Scan physical product QR code',
      icon: QrCode,
      isAction: true,
    },
    { id: 'bag', label: 'Bag', icon: ShoppingBag, badge: bagCount },
    { id: 'orders', label: 'Orders', icon: Package },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  return (
    <nav
      className="mobile-bottom-nav"
      aria-label="Mobile quick navigation"
      data-testid="mobile-bottom-nav"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeDestination === item.id;
        return (
          <button
            key={item.id}
            type="button"
            data-testid={`mobile-nav-${item.id}-btn`}
            className={`mobile-bottom-nav-btn${item.isAction ? ' mobile-bottom-nav-btn--scan' : ''}${isActive ? ' is-active' : ''}`}
            aria-label={item.ariaLabel}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelect(item.id)}
          >
            <span
              className={`mobile-bottom-nav-icon-wrap${item.isAction ? ' mobile-bottom-nav-icon-wrap--scan' : ''}`}
            >
              <Icon size={item.isAction ? 19 : 20} strokeWidth={isActive || item.isAction ? 2.2 : 1.8} aria-hidden="true" />
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="mobile-bottom-nav-badge tabular-nums">
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              )}
            </span>
            <span className="mobile-bottom-nav-label">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
