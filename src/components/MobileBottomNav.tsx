import { Home, Package, ShoppingBag, Store, User } from 'lucide-react';

export type MobileNavDestination =
  | 'home'
  | 'shop'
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
    icon: typeof Home;
    badge?: number;
  }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'shop', label: 'Shop', icon: Store },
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
            className={`mobile-bottom-nav-btn${isActive ? ' is-active' : ''}`}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelect(item.id)}
          >
            <span className="mobile-bottom-nav-icon-wrap">
              <Icon size={20} strokeWidth={isActive ? 2.2 : 1.8} aria-hidden="true" />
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
