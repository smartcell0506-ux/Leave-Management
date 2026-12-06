import type { AuthorityLevel, UserRole } from '@/types/database';
import type { Translations } from '@/lib/i18n/translations';

export type NavIconKey =
  | 'layout-dashboard'
  | 'building-2'
  | 'shield-check'
  | 'git-branch'
  | 'scale'
  | 'users'
  | 'clipboard-check'
  | 'history'
  | 'activity'
  | 'book-open-check'
  | 'calendar-check'
  | 'file-plus-2'
  | 'clock';

export interface NavItem {
  id: string;
  href: string;
  labelKey: keyof Translations['nav'];
  icon: NavIconKey;
  roles: UserRole[];
  authorityLevels?: AuthorityLevel[];
}

export const NAV_ITEMS: NavItem[] = [
  // SUPER_ADMIN & Level 4 SSP
  {
    id: 'admin-dashboard',
    href: '/admin/dashboard',
    labelKey: 'dashboard',
    icon: 'layout-dashboard',
    roles: ['SUPER_ADMIN'],
    authorityLevels: [4],
  },
  {
    id: 'admin-units',
    href: '/admin/units',
    labelKey: 'units',
    icon: 'building-2',
    roles: ['SUPER_ADMIN'],
  },
  {
    id: 'admin-seats',
    href: '/admin/seats',
    labelKey: 'seats',
    icon: 'shield-check',
    roles: ['SUPER_ADMIN'],
  },
  {
    id: 'admin-routing',
    href: '/admin/routing',
    labelKey: 'routing',
    icon: 'git-branch',
    roles: ['SUPER_ADMIN'],
  },
  {
    id: 'admin-rules',
    href: '/admin/leave-rules',
    labelKey: 'rules',
    icon: 'scale',
    roles: ['SUPER_ADMIN'],
  },
  {
    id: 'admin-users',
    href: '/admin/users',
    labelKey: 'users',
    icon: 'users',
    roles: ['SUPER_ADMIN'],
  },
  // AUTHORITY
  {
    id: 'authority-pending',
    href: '/authority/pending',
    labelKey: 'pendingApprovals',
    icon: 'clipboard-check',
    roles: ['AUTHORITY'],
  },
  {
    id: 'authority-history',
    href: '/authority/history',
    labelKey: 'actionHistory',
    icon: 'history',
    roles: ['AUTHORITY'],
  },
  {
    id: 'authority-unit-status',
    href: '/authority/unit-status',
    labelKey: 'unitLeaveStatus',
    icon: 'activity',
    roles: ['AUTHORITY'],
  },
  // MUNSHI
  {
    id: 'munshi-desk',
    href: '/munshi/gd-desk',
    labelKey: 'gdDesk',
    icon: 'book-open-check',
    roles: ['MUNSHI'],
  },
  {
    id: 'munshi-active-leaves',
    href: '/munshi/active-leaves',
    labelKey: 'activeLeaves',
    icon: 'calendar-check',
    roles: ['MUNSHI'],
  },
  // APPLICANT
  {
    id: 'applicant-apply',
    href: '/applicant/apply',
    labelKey: 'applyLeave',
    icon: 'file-plus-2',
    roles: ['APPLICANT'],
  },
  {
    id: 'applicant-history',
    href: '/applicant/history',
    labelKey: 'myLeaveHistory',
    icon: 'clock',
    roles: ['APPLICANT'],
  },
];

export const ROLE_DEFAULT_ROUTES: Record<UserRole, string> = {
  SUPER_ADMIN: '/admin/dashboard',
  AUTHORITY: '/authority/pending',
  MUNSHI: '/munshi/gd-desk',
  APPLICANT: '/applicant/apply',
};

export function getNavItemsForRole(role: UserRole): NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

export function getNavItemsForProfile(
  role: UserRole,
  authorityLevel?: AuthorityLevel | null
): NavItem[] {
  return NAV_ITEMS.filter(
    (item) =>
      item.roles.includes(role) ||
      (role === 'AUTHORITY' &&
        Boolean(authorityLevel) &&
        Boolean(item.authorityLevels?.includes(authorityLevel as AuthorityLevel)))
  );
}

export function isRouteAllowedForRole(pathname: string, role: UserRole): boolean {
  const matched = NAV_ITEMS.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
  );
  if (!matched) return true;
  return matched.roles.includes(role);
}

export function isRouteAllowedForProfile(
  pathname: string,
  role: UserRole,
  authorityLevel?: AuthorityLevel | null
): boolean {
  const matched = NAV_ITEMS.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
  );
  if (!matched) return true;
  if (matched.roles.includes(role)) return true;
  if (
    role === 'AUTHORITY' &&
    authorityLevel &&
    matched.authorityLevels?.includes(authorityLevel)
  ) {
    return true;
  }
  return false;
}
