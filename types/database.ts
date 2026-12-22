export type UnitType = 'THANA' | 'POLICE_LINE' | 'WING' | 'PESHI' | 'OFFICE';

export type DutyPostScope =
  | 'ALL'
  | 'THANA'
  | 'POLICE_LINE'
  | 'THANA_LINE'
  | 'WING'
  | 'PESHI'
  | 'OFFICE';

export type AuthorityLevel = 1 | 2 | 3 | 4;

export type LeaveType = 'CL' | 'EL' | 'CCL' | 'MEDICAL';

export type UserRole = 'SUPER_ADMIN' | 'AUTHORITY' | 'MUNSHI' | 'APPLICANT';

export type ApplicationStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'DEPARTED'
  | 'RETURNED'
  | 'OVERSTAY'
  | 'EXPIRED'
  | 'CANCELLED';

export type ApprovalAction =
  | 'RECOMMEND'
  | 'NOT_RECOMMEND'
  | 'NOT_RECOMMENDED'
  | 'APPROVE'
  | 'REJECT'
  | 'AUTO_ESCALATE'
  | 'AUTO_EXPIRE'
  | 'REMINDER_SENT'
  | 'CANCEL'
  | 'RECALL';

export interface Rank {
  id: string;
  name_en: string;
  name_hi: string;
  code: string;
  is_gazetted: boolean;
  is_ministerial: boolean;
  is_active: boolean;
  created_at: string;
}

export interface Unit {
  id: string;
  name_en: string;
  name_hi: string;
  unit_type: UnitType;
  gd_unit_id?: string | null;
  munshi_user_id?: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Seat {
  id: string;
  seat_code: string;
  title_en: string;
  title_hi: string;
  authority_level: AuthorityLevel;
  current_officer_name: string | null;
  current_officer_mobile: string | null;
  cug_number?: string | null;
  user_id: string | null;
  acting_user_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RoutingMatrix {
  id: string;
  unit_id: string;
  level_1_seat_id: string | null;
  level_2_seat_id: string | null;
  level_3_seat_id: string | null;
  level_4_seat_id: string;
  created_at: string;
  updated_at: string;
}

export interface LeaveRule {
  id: string;
  rank_id: string;
  leave_type: LeaveType;
  max_days_per_application: number;
  level_1_max_days: number;
  level_2_max_days: number;
  level_3_max_days: number;
  level_4_max_days: number;
  annual_quota_days?: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Profile {
  id: string;
  pno_number: string | null;
  full_name: string;
  rank_id: string | null;
  unit_id: string | null;
  role: UserRole;
  seat_id: string | null;
  mobile: string | null;
  cug_number?: string | null;
  duty_post_code?: string | null;
  duty_post_note?: string | null;
  duty_post_updated_at?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProfileWithDetails extends Profile {
  rank: Pick<Rank, 'id' | 'name_en' | 'name_hi' | 'code' | 'is_ministerial'> | null;
  unit: Pick<Unit, 'id' | 'name_en' | 'name_hi' | 'unit_type'> | null;
  seat: Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level'> | null;
  duty_post?: Pick<
    DutyPost,
    'code' | 'name_en' | 'name_hi' | 'short_label' | 'is_station_desk'
  > | null;
  held_seats?: Array<
    Pick<Seat, 'id' | 'seat_code' | 'title_en' | 'title_hi' | 'authority_level'>
  >;
}

export interface LeaveApplication {
  id: string;
  applicant_id: string;
  unit_id: string;
  routing_unit_id?: string | null;
  leave_type: LeaveType;
  applied_days: number;
  current_recommended_days: number;
  start_date: string;
  end_date: string;
  departure_eligible_at: string | null;
  return_deadline_at: string | null;
  reason: string;
  leave_address: string | null;
  contact_mobile: string | null;
  current_stage: AuthorityLevel;
  current_seat_id: string | null;
  stage_received_at: string;
  current_level_assigned_at?: string | null;
  status: ApplicationStatus;
  gd_departure_no: string | null;
  gd_return_no: string | null;
  departed_at: string | null;
  returned_at: string | null;
  gd_remarks: string | null;
  attachment_path?: string | null;
  attachment_name?: string | null;
  approved_by_seat_title?: string | null;
  approved_by_officer_name?: string | null;
  approved_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApprovalLog {
  id: string;
  application_id: string;
  actor_seat_id: string | null;
  actor_name: string;
  action: ApprovalAction;
  days_recommended: number | null;
  remarks: string | null;
  created_at: string;
}

export interface PublicLeavePass {
  application_id: string;
  status: ApplicationStatus;
  leave_type: LeaveType;
  approved_days: number;
  start_date: string;
  end_date: string;
  departure_eligible_at: string | null;
  return_deadline_at: string | null;
  gd_departure_no: string | null;
  gd_return_no: string | null;
  departed_at: string | null;
  returned_at: string | null;
  leave_address?: string | null;
  contact_mobile?: string | null;
  applicant_name: string;
  pno_number: string | null;
  rank_en: string | null;
  rank_hi: string | null;
  rank_code: string | null;
  is_ministerial: boolean;
  unit_en: string;
  unit_hi: string;
  approving_seat_en: string | null;
  approving_seat_hi: string | null;
  approving_seat_code: string | null;
  approved_by_seat_title?: string | null;
  approving_officer_name: string | null;
  approved_at: string | null;
}

export type TransferRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface UnitTransferRequest {
  id: string;
  personnel_id: string;
  from_unit_id: string;
  to_unit_id: string;
  transfer_order_no: string;
  ravanagi_gd_no: string;
  ravanagi_date: string;
  remarks: string | null;
  requested_by: string;
  status: TransferRequestStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  joining_gd_no?: string | null;
  joining_date?: string | null;
  joined_recorded_by?: string | null;
  joined_at?: string | null;
  created_at: string;
}

export type DiscrepancyIssueType =
  | 'MISSING_STAFF'
  | 'EXTRA_STAFF'
  | 'WRONG_RANK'
  | 'OTHER';

export type DiscrepancyReportStatus = 'OPEN' | 'RESOLVED';

export interface ForceDiscrepancyReport {
  id: string;
  unit_id: string;
  reported_by: string;
  issue_type: DiscrepancyIssueType;
  pno_or_name: string;
  details: string;
  status: DiscrepancyReportStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface SystemSetting {
  key: string;
  value: string;
  description: string | null;
  updated_at: string;
  updated_by: string | null;
}

export type DutyBadgeTone =
  | 'amber'
  | 'orange'
  | 'rose'
  | 'sky'
  | 'violet'
  | 'indigo'
  | 'emerald'
  | 'slate';

export type ExternalDutyStatus = 'ACTIVE' | 'RETURNED' | 'CANCELLED';

export interface DutyPost {
  code: string;
  name_en: string;
  name_hi: string;
  short_label: string;
  is_station_desk: boolean;
  unit_scope?: DutyPostScope;
  is_system: boolean;
  sort_order: number;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExternalDutyType {
  code: string;
  name_en: string;
  name_hi: string;
  short_label: string;
  badge_tone: DutyBadgeTone;
  show_dedicated_tv_col: boolean;
  routing_unit_id?: string | null;
  is_system: boolean;
  sort_order: number;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExternalDutyDeployment {
  id: string;
  personnel_id: string;
  unit_id: string;
  duty_type_code: string;
  duty_location: string | null;
  ravanagi_gd_no: string;
  started_at: string;
  expected_return_date: string | null;
  status: ExternalDutyStatus;
  return_gd_no: string | null;
  returned_at: string | null;
  return_remarks: string | null;
  marked_by: string | null;
  returned_by: string | null;
  created_at: string;
  updated_at: string;
}

export type BlackoutEnforcementMode = 'BLOCK_NON_MEDICAL' | 'WARN';

export interface BlackoutPeriod {
  id: string;
  title_en: string;
  title_hi: string;
  unit_id: string | null;
  start_date: string;
  end_date: string;
  enforcement_mode: BlackoutEnforcementMode;
  reason: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type NoticeAudience = 'ALL' | 'AUTHORITY' | 'MUNSHI' | 'APPLICANT';

export interface HqNotice {
  id: string;
  title_en: string;
  title_hi: string;
  body: string;
  target_audience: NoticeAudience;
  is_pinned: boolean;
  is_urgent: boolean;
  attachment_path: string | null;
  attachment_name: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminAuditLog {
  id: string;
  actor_id: string | null;
  actor_name: string;
  action_type: string;
  entity_type: string;
  entity_id: string | null;
  target_label: string | null;
  details: string | null;
  created_at: string;
}

export type PasswordResetTicketStatus = 'OPEN' | 'RESOLVED' | 'REJECTED';

export interface PasswordResetRequest {
  id: string;
  pno_number: string;
  mobile: string;
  profile_id: string | null;
  remarks: string | null;
  status: PasswordResetTicketStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export interface SystemSetting {
  key: string;
  value: string;
  description: string | null;
  updated_at: string;
  updated_by: string | null;
}
