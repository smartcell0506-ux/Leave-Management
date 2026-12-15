import React from 'react';
import {
  Activity,
  ArrowLeftRight,
  BookOpenCheck,
  Building2,
  CalendarCheck,
  ClipboardCheck,
  Clock,
  FilePlus2,
  FileSpreadsheet,
  GitBranch,
  History,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  Scale,
  ScrollText,
  ShieldCheck,
  Tv,
  UserCheck,
  Users,
  UsersRound,
} from 'lucide-react';
import type { NavIconKey } from '@/lib/navigation';

interface NavIconProps {
  name: NavIconKey;
  className?: string;
}

export function NavIcon({ name, className = 'h-4 w-4' }: NavIconProps) {
  switch (name) {
    case 'layout-dashboard':
      return <LayoutDashboard className={className} />;
    case 'list-checks':
      return <ListChecks className={className} />;
    case 'building-2':
      return <Building2 className={className} />;
    case 'shield-check':
      return <ShieldCheck className={className} />;
    case 'git-branch':
      return <GitBranch className={className} />;
    case 'scale':
      return <Scale className={className} />;
    case 'users':
      return <Users className={className} />;
    case 'clipboard-check':
      return <ClipboardCheck className={className} />;
    case 'history':
      return <History className={className} />;
    case 'activity':
      return <Activity className={className} />;
    case 'book-open-check':
      return <BookOpenCheck className={className} />;
    case 'calendar-check':
      return <CalendarCheck className={className} />;
    case 'file-plus-2':
      return <FilePlus2 className={className} />;
    case 'file-spreadsheet':
      return <FileSpreadsheet className={className} />;
    case 'clock':
      return <Clock className={className} />;
    case 'arrow-left-right':
      return <ArrowLeftRight className={className} />;
    case 'users-round':
      return <UsersRound className={className} />;
    case 'user-check':
      return <UserCheck className={className} />;
    case 'megaphone':
      return <Megaphone className={className} />;
    case 'scroll-text':
      return <ScrollText className={className} />;
    case 'tv':
      return <Tv className={className} />;
  }
}
