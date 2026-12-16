import type { AuthorityLevel, UserRole } from '@/types/database';
import type { Translations } from '@/lib/i18n/translations';

export type NavIconKey =
  | 'layout-dashboard'
  | 'list-checks'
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
  | 'file-spreadsheet'
  | 'clock'
  | 'arrow-left-right'
  | 'users-round'
  | 'user-check'
  | 'megaphone'
  | 'scroll-text'
  | 'tv';

export type NavSection = 'admin' | 'authority' | 'personal' | 'munshi';

export interface NavItem {
  id: string;
  href: string;
  labelKey: keyof Translations['nav'];
  icon: NavIconKey;
  roles: UserRole[];
  authorityLevels?: AuthorityLevel[];
  requiredAuthorityLevels?: AuthorityLevel[];
  seatCodes?: string[];
  section?: NavSection;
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
    section: 'admin',
  },
  {
    id: 'admin-tv-board',
    href: '/admin/tv-board',
    labelKey: 'tvBoard',
    icon: 'tv',
    roles: ['SUPER_ADMIN'],
    authorityLevels: [4],
    section: 'admin',
  },
  {
    id: 'admin-force-strength',
    href: '/admin/force-strength',
    labelKey: 'forceStrength',
    icon: 'users-round',
    roles: ['SUPER_ADMIN'],
    authorityLevels: [4],
    section: 'admin',
  },
  {
    id: 'admin-master-leaves',
    href: '/admin/master-leaves',
    labelKey: 'masterLeaves',
    icon: 'list-checks',
    roles: ['SUPER_ADMIN'],
    section: 'admin',
  },
  {
    id: 'admin-transfer-requests',
    href: '/admin/transfer-requests',
    labelKey: 'transferRequests',
    icon: 'arrow-left-right',
    roles: ['SUPER_ADMIN'],
    section: 'admin',
  },
  {
    id: 'admin-notices',
    href: '/admin/notices',
    labelKey: 'notices',
    icon: 'megaphone',
    roles: ['SUPER_ADMIN'],
    section: 'admin',
  },
  {
    id: 'admin-audit-logs',
    href: '/admin/audit-logs',
    labelKey: 'auditLogs',
    icon: 'scroll-text',
    roles: ['SUPER_ADMIN'],
    section: 'admin',
  },
  {
    id: 'admin-hob-register',
    href: '/admin/hob-register',
    labelKey: 'hobRegister',
    icon: 'file-spreadsheet',
    roles: ['SUPER_ADMIN'],
    authorityLevels: [4],
    seatCodes: ['HEAD_CLERK'],
    section: 'admin',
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
    section: 'authority',
  },
  {
    id: 'authority-history',
    href: '/authority/history',
    labelKey: 'actionHistory',
    icon: 'history',
    roles: ['AUTHORITY'],
    section: 'authority',
  },
  {
    id: 'authority-unit-status',
    href: '/authority/unit-status',
    labelKey: 'unitLeaveStatus',
    icon: 'activity',
    roles: ['AUTHORITY'],
    section: 'authority',
  },
  {
    id: 'authority-unit-force',
    href: '/authority/unit-force',
    labelKey: 'unitForce',
    icon: 'users-round',
    roles: ['AUTHORITY'],
    requiredAuthorityLevels: [1],
    section: 'authority',
  },
  // MUNSHI
  {
    id: 'munshi-desk',
    href: '/munshi/gd-desk',
    labelKey: 'gdDesk',
    icon: 'book-open-check',
    roles: ['MUNSHI'],
    section: 'munshi',
  },
  {
    id: 'munshi-active-leaves',
    href: '/munshi/active-leaves',
    labelKey: 'activeLeaves',
    icon: 'calendar-check',
    roles: ['MUNSHI'],
    section: 'munshi',
  },
  // APPLICANT & DUAL-MODE AUTHORITY / MUNSHI PERSONAL LEAVE
  {
    id: 'applicant-dashboard',
    href: '/applicant/dashboard',
    labelKey: 'dashboard',
    icon: 'layout-dashboard',
    roles: ['APPLICANT', 'AUTHORITY', 'MUNSHI'],
    section: 'personal',
  },
  {
    id: 'applicant-apply',
    href: '/applicant/apply',
    labelKey: 'applyLeave',
    icon: 'file-plus-2',
    roles: ['APPLICANT', 'AUTHORITY', 'MUNSHI'],
    section: 'personal',
  },
  {
    id: 'applicant-history',
    href: '/applicant/history',
    labelKey: 'myLeaveHistory',
    icon: 'clock',
    roles: ['APPLICANT', 'AUTHORITY', 'MUNSHI'],
    section: 'personal',
  },
  {
    id: 'applicant-profile',
    href: '/applicant/profile',
    labelKey: 'myProfile',
    icon: 'user-check',
    roles: ['APPLICANT', 'AUTHORITY', 'MUNSHI'],
    section: 'personal',
  },
];

export const ROLE_DEFAULT_ROUTES: Record<UserRole, string> = {
  SUPER_ADMIN: '/admin/dashboard',
  AUTHORITY: '/authority/pending',
  MUNSHI: '/munshi/gd-desk',
  APPLICANT: '/applicant/dashboard',
};

type HeldSeatRef = {
  authority_level?: AuthorityLevel | null;
  seat_code?: string | null;
};

function isNavItemAllowed(
  item: NavItem,
  role: UserRole,
  authorityLevel?: AuthorityLevel | null,
  seatCode?: string | null,
  heldSeats?: HeldSeatRef[]
): boolean {
  const candidates: HeldSeatRef[] = [
    ...(heldSeats ?? []),
    ...(authorityLevel || seatCode
      ? [{ authority_level: authorityLevel ?? null, seat_code: seatCode ?? null }]
      : []),
  ];

  const hasMatchingAuthorityLevel =
    role === 'AUTHORITY' &&
    Boolean(item.authorityLevels?.length) &&
    candidates.some((s) =>
      Boolean(
        s.authority_level && item.authorityLevels?.includes(s.authority_level)
      )
    );

  const hasMatchingSeatCode =
    role === 'AUTHORITY' &&
    Boolean(item.seatCodes?.length) &&
    candidates.some((s) => {
      const upper = s.seat_code?.toUpperCase() ?? '';
      return Boolean(upper && item.seatCodes?.includes(upper));
    });

  const baseMatch =
    item.roles.includes(role) || hasMatchingAuthorityLevel || hasMatchingSeatCode;

  if (!baseMatch) return false;

  if (
    item.requiredAuthorityLevels &&
    item.requiredAuthorityLevels.length > 0 &&
    role === 'AUTHORITY'
  ) {
    return candidates.some((s) =>
      Boolean(
        s.authority_level &&
          item.requiredAuthorityLevels?.includes(s.authority_level)
      )
    );
  }

  return true;
}

export function getNavItemsForProfile(
  role: UserRole,
  authorityLevel?: AuthorityLevel | null,
  seatCode?: string | null,
  heldSeats?: HeldSeatRef[]
): NavItem[] {
  return NAV_ITEMS.filter((item) =>
    isNavItemAllowed(item, role, authorityLevel, seatCode, heldSeats)
  );
}

export function isRouteAllowedForProfile(
  pathname: string,
  role: UserRole,
  authorityLevel?: AuthorityLevel | null,
  seatCode?: string | null,
  heldSeats?: HeldSeatRef[]
): boolean {
  const matched = NAV_ITEMS.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
  );
  if (!matched) return true;
  return isNavItemAllowed(matched, role, authorityLevel, seatCode, heldSeats);
}
