-- =============================================================================
-- Ayodhya Police Leave Management System (leave.ayodhyapolice.in)
-- Step 1: Core PostgreSQL Schema, Constraints, Indexes, Triggers & RLS
-- =============================================================================

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =============================================================================
-- 1. TABLES
-- =============================================================================

-- 1.1 Ranks
CREATE TABLE IF NOT EXISTS public.ranks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_en text NOT NULL,
  name_hi text NOT NULL,
  code text NOT NULL UNIQUE,
  is_gazetted boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 1.2 Units (Thanas, Police Line, Wings, Peshi, Offices)
CREATE TABLE IF NOT EXISTS public.units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_en text NOT NULL,
  name_hi text NOT NULL,
  unit_type text NOT NULL CHECK (unit_type IN ('THANA', 'POLICE_LINE', 'WING', 'PESHI', 'OFFICE')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 1.3 Designation-Based Authority Seats (NOT person-based)
CREATE TABLE IF NOT EXISTS public.seats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seat_code text NOT NULL UNIQUE,
  title_en text NOT NULL,
  title_hi text NOT NULL,
  authority_level smallint NOT NULL CHECK (authority_level IN (1, 2, 3, 4)),
  -- 1 = SHO / Incharge, 2 = CO, 3 = Addl_SP, 4 = SSP
  current_officer_name text,
  current_officer_mobile text,
  cug_number text,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 1.4 Routing Matrix (Unit -> Level 1..4 Seats; nullable levels allow skipping)
CREATE TABLE IF NOT EXISTS public.routing_matrix (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL UNIQUE REFERENCES public.units(id) ON DELETE CASCADE,
  level_1_seat_id uuid REFERENCES public.seats(id) ON DELETE SET NULL,
  level_2_seat_id uuid REFERENCES public.seats(id) ON DELETE SET NULL,
  level_3_seat_id uuid REFERENCES public.seats(id) ON DELETE SET NULL,
  level_4_seat_id uuid NOT NULL REFERENCES public.seats(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 1.5 Leave Rules (Per Rank & Leave Type, with CL hard cap of 14 days)
CREATE TABLE IF NOT EXISTS public.leave_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rank_id uuid NOT NULL REFERENCES public.ranks(id) ON DELETE CASCADE,
  leave_type text NOT NULL CHECK (leave_type IN ('CL', 'EL', 'CCL', 'MEDICAL')),
  max_days_per_application integer NOT NULL CHECK (
    max_days_per_application >= 1
    AND (leave_type <> 'CL' OR max_days_per_application <= 14)
  ),
  level_1_max_days integer NOT NULL DEFAULT 0 CHECK (level_1_max_days >= 0),
  level_2_max_days integer NOT NULL DEFAULT 0 CHECK (level_2_max_days >= 0),
  level_3_max_days integer NOT NULL DEFAULT 0 CHECK (level_3_max_days >= 0),
  level_4_max_days integer NOT NULL DEFAULT 0 CHECK (level_4_max_days >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rank_id, leave_type)
);

-- 1.6 User Profiles (Linked 1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  pno_number text UNIQUE,
  full_name text NOT NULL,
  rank_id uuid REFERENCES public.ranks(id) ON DELETE RESTRICT,
  unit_id uuid REFERENCES public.units(id) ON DELETE RESTRICT,
  role text NOT NULL DEFAULT 'APPLICANT' CHECK (
    role IN ('SUPER_ADMIN', 'AUTHORITY', 'MUNSHI', 'APPLICANT')
  ),
  seat_id uuid REFERENCES public.seats(id) ON DELETE SET NULL,
  mobile text,
  cug_number text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 1.7 Leave Applications
CREATE TABLE IF NOT EXISTS public.leave_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  leave_type text NOT NULL CHECK (leave_type IN ('CL', 'EL', 'CCL', 'MEDICAL')),
  applied_days integer NOT NULL CHECK (
    applied_days >= 1
    AND (leave_type <> 'CL' OR applied_days <= 14)
  ),
  current_recommended_days integer NOT NULL CHECK (
    current_recommended_days >= 1
    AND current_recommended_days <= applied_days
  ),
  start_date date NOT NULL,
  end_date date NOT NULL CHECK (end_date >= start_date),
  departure_eligible_at timestamptz,
  return_deadline_at timestamptz,
  reason text NOT NULL,
  leave_address text,
  contact_mobile text,
  current_stage smallint NOT NULL DEFAULT 1 CHECK (current_stage IN (1, 2, 3, 4)),
  current_seat_id uuid REFERENCES public.seats(id) ON DELETE RESTRICT,
  stage_received_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'APPROVED', 'REJECTED', 'DEPARTED', 'RETURNED', 'OVERSTAY', 'EXPIRED', 'CANCELLED')
  ),
  gd_departure_no text,
  gd_return_no text,
  departed_at timestamptz,
  returned_at timestamptz,
  gd_remarks text,
  approved_by_seat_title text,
  approved_by_officer_name text,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 1.8 Approval Logs (Immutable Audit Trail)
CREATE TABLE IF NOT EXISTS public.approval_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.leave_applications(id) ON DELETE CASCADE,
  actor_seat_id uuid REFERENCES public.seats(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  action text NOT NULL CHECK (
    action IN ('RECOMMEND', 'NOT_RECOMMEND', 'APPROVE', 'REJECT', 'AUTO_ESCALATE', 'AUTO_EXPIRE', 'REMINDER_SENT', 'CANCEL', 'RECALL')
  ),
  days_recommended integer CHECK (days_recommended IS NULL OR days_recommended >= 1),
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- 2. INDEXES
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_ranks_active ON public.ranks(is_active);
CREATE INDEX IF NOT EXISTS idx_units_type_active ON public.units(unit_type, is_active);
CREATE INDEX IF NOT EXISTS idx_seats_user_id ON public.seats(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_seats_cug_unique ON public.seats(cug_number) WHERE cug_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_seats_level ON public.seats(authority_level);
CREATE INDEX IF NOT EXISTS idx_routing_matrix_seats ON public.routing_matrix(
  level_1_seat_id, level_2_seat_id, level_3_seat_id, level_4_seat_id
);
CREATE INDEX IF NOT EXISTS idx_leave_rules_rank_type ON public.leave_rules(rank_id, leave_type);
CREATE INDEX IF NOT EXISTS idx_profiles_pno ON public.profiles(pno_number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_mobile_unique ON public.profiles(mobile) WHERE mobile IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_cug_unique ON public.profiles(cug_number) WHERE cug_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_unit_role ON public.profiles(unit_id, role);
CREATE INDEX IF NOT EXISTS idx_profiles_seat_id ON public.profiles(seat_id);
CREATE INDEX IF NOT EXISTS idx_leave_apps_applicant ON public.leave_applications(applicant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leave_apps_unit_status ON public.leave_applications(unit_id, status);
CREATE INDEX IF NOT EXISTS idx_leave_apps_seat_status ON public.leave_applications(current_seat_id, status);
CREATE INDEX IF NOT EXISTS idx_leave_apps_escalation ON public.leave_applications(status, stage_received_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leave_apps_one_active_per_applicant ON public.leave_applications(applicant_id) WHERE status IN ('PENDING', 'APPROVED', 'DEPARTED', 'OVERSTAY');
CREATE INDEX IF NOT EXISTS idx_approval_logs_app_created ON public.approval_logs(application_id, created_at);

-- =============================================================================
-- 3. TRIGGERS & HELPER FUNCTIONS
-- =============================================================================

-- Auto-update updated_at timestamp
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seats_updated_at ON public.seats;
CREATE TRIGGER trg_seats_updated_at
  BEFORE UPDATE ON public.seats
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_routing_matrix_updated_at ON public.routing_matrix;
CREATE TRIGGER trg_routing_matrix_updated_at
  BEFORE UPDATE ON public.routing_matrix
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_leave_rules_updated_at ON public.leave_rules;
CREATE TRIGGER trg_leave_rules_updated_at
  BEFORE UPDATE ON public.leave_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Protect SUPER_ADMIN accounts from deletion, deactivation, or demotion
CREATE OR REPLACE FUNCTION public.protect_super_admin_profile()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'SUPER_ADMIN' THEN
      RAISE EXCEPTION 'Protected: SUPER_ADMIN account cannot be deleted, deactivated, or demoted.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.role = 'SUPER_ADMIN' AND (
      NEW.is_active IS DISTINCT FROM true
      OR NEW.role IS DISTINCT FROM 'SUPER_ADMIN'
    ) THEN
      RAISE EXCEPTION 'Protected: SUPER_ADMIN account cannot be deleted, deactivated, or demoted.';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_super_admin ON public.profiles;
CREATE TRIGGER trg_protect_super_admin
  BEFORE UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_super_admin_profile();

DROP TRIGGER IF EXISTS trg_leave_applications_updated_at ON public.leave_applications;
CREATE TRIGGER trg_leave_applications_updated_at
  BEFORE UPDATE ON public.leave_applications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Enforce immutability of applied_days and workflow guards on leave_applications
CREATE OR REPLACE FUNCTION public.enforce_immutable_applied_days()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.applied_days IS DISTINCT FROM OLD.applied_days THEN
    RAISE EXCEPTION 'applied_days is immutable once submitted';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leave_apps_immutable_applied_days ON public.leave_applications;
CREATE TRIGGER trg_leave_apps_immutable_applied_days
  BEFORE UPDATE ON public.leave_applications
  FOR EACH ROW EXECUTE FUNCTION public.enforce_immutable_applied_days();

CREATE OR REPLACE FUNCTION public.validate_leave_application_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_applicant public.profiles%ROWTYPE;
  v_rule public.leave_rules%ROWTYPE;
  v_route public.routing_matrix%ROWTYPE;
  v_first_stage smallint;
  v_first_seat uuid;
BEGIN
  IF NEW.leave_type = 'CL' AND NEW.applied_days > 14 THEN
    RAISE EXCEPTION 'CL cannot exceed 14 days per application';
  END IF;

  IF current_user IN ('postgres', 'service_role') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_applicant
  FROM public.profiles
  WHERE id = NEW.applicant_id AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active applicant profile not found';
  END IF;

  IF v_applicant.unit_id IS NULL OR NEW.unit_id IS DISTINCT FROM v_applicant.unit_id THEN
    RAISE EXCEPTION 'Application unit must match applicant assigned unit';
  END IF;

  SELECT * INTO v_rule
  FROM public.leave_rules
  WHERE rank_id = v_applicant.rank_id
    AND leave_type = NEW.leave_type
    AND is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active leave rule configured for applicant rank and leave type %', NEW.leave_type;
  END IF;

  IF NEW.applied_days > v_rule.max_days_per_application THEN
    RAISE EXCEPTION 'Applied days (%) exceed rank limit (% days)', NEW.applied_days, v_rule.max_days_per_application;
  END IF;

  NEW.end_date := NEW.start_date + (NEW.applied_days - 1);

  IF EXISTS (
    SELECT 1 FROM public.leave_applications la
    WHERE la.applicant_id = NEW.applicant_id
      AND la.status IN ('PENDING', 'DEPARTED', 'OVERSTAY')
  ) THEN
    RAISE EXCEPTION 'Cannot submit new leave while an active PENDING, DEPARTED, or OVERSTAY application exists';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.leave_applications la
    WHERE la.applicant_id = NEW.applicant_id
      AND la.status IN ('PENDING', 'APPROVED', 'DEPARTED', 'OVERSTAY')
      AND la.start_date <= NEW.end_date
      AND la.end_date >= NEW.start_date
  ) THEN
    RAISE EXCEPTION 'Selected dates overlap with an existing leave application';
  END IF;

  SELECT * INTO v_route
  FROM public.routing_matrix
  WHERE unit_id = v_applicant.unit_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Routing matrix is not configured for your unit';
  END IF;

  IF v_route.level_1_seat_id IS NOT NULL THEN
    v_first_stage := 1;
    v_first_seat := v_route.level_1_seat_id;
  ELSIF v_route.level_2_seat_id IS NOT NULL THEN
    v_first_stage := 2;
    v_first_seat := v_route.level_2_seat_id;
  ELSIF v_route.level_3_seat_id IS NOT NULL THEN
    v_first_stage := 3;
    v_first_seat := v_route.level_3_seat_id;
  ELSE
    v_first_stage := 4;
    v_first_seat := v_route.level_4_seat_id;
  END IF;

  IF v_first_seat IS NULL THEN
    RAISE EXCEPTION 'No authority seat configured in unit routing matrix';
  END IF;

  NEW.current_recommended_days := NEW.applied_days;
  NEW.status := 'PENDING';
  NEW.current_stage := v_first_stage;
  NEW.current_seat_id := v_first_seat;
  NEW.stage_received_at := now();
  NEW.departure_eligible_at := GREATEST(
    now(),
    (((NEW.start_date - 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata')
  );
  NEW.return_deadline_at := (((NEW.end_date + 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leave_apps_validate_insert ON public.leave_applications;
CREATE TRIGGER trg_leave_apps_validate_insert
  BEFORE INSERT ON public.leave_applications
  FOR EACH ROW EXECUTE FUNCTION public.validate_leave_application_insert();

CREATE OR REPLACE FUNCTION public.guard_leave_application_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR current_setting('app.bypass_leave_update_guard', true) = 'true'
     OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF public.get_my_role() = 'MUNSHI' THEN
    IF OLD.applicant_id = auth.uid() THEN
      RAISE EXCEPTION 'Self-action forbidden: Munshi cannot record GD entry for own leave';
    END IF;

    IF OLD.unit_id IS DISTINCT FROM public.get_my_unit_id() THEN
      RAISE EXCEPTION 'Forbidden: application belongs to another unit';
    END IF;

    IF NEW.applicant_id IS DISTINCT FROM OLD.applicant_id
       OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
       OR NEW.leave_type IS DISTINCT FROM OLD.leave_type
       OR NEW.applied_days IS DISTINCT FROM OLD.applied_days
       OR NEW.current_recommended_days IS DISTINCT FROM OLD.current_recommended_days
       OR NEW.start_date IS DISTINCT FROM OLD.start_date
       OR NEW.end_date IS DISTINCT FROM OLD.end_date
       OR NEW.departure_eligible_at IS DISTINCT FROM OLD.departure_eligible_at
       OR NEW.return_deadline_at IS DISTINCT FROM OLD.return_deadline_at
       OR NEW.reason IS DISTINCT FROM OLD.reason
       OR NEW.leave_address IS DISTINCT FROM OLD.leave_address
       OR NEW.contact_mobile IS DISTINCT FROM OLD.contact_mobile
       OR NEW.current_stage IS DISTINCT FROM OLD.current_stage
       OR NEW.current_seat_id IS DISTINCT FROM OLD.current_seat_id
       OR NEW.stage_received_at IS DISTINCT FROM OLD.stage_received_at THEN
      RAISE EXCEPTION 'Munshi may only update GD departure/return fields';
    END IF;

    IF OLD.status = 'APPROVED' AND NEW.status = 'DEPARTED' THEN
      IF nullif(trim(coalesce(NEW.gd_departure_no, '')), '') IS NULL THEN
        RAISE EXCEPTION 'GD Departure Number is required';
      END IF;
      RETURN NEW;
    ELSIF OLD.status IN ('DEPARTED', 'OVERSTAY') AND NEW.status = 'RETURNED' THEN
      IF nullif(trim(coalesce(NEW.gd_return_no, '')), '') IS NULL THEN
        RAISE EXCEPTION 'GD Return Number is required';
      END IF;
      IF NEW.departed_at IS NOT NULL AND NEW.returned_at IS NOT NULL AND NEW.returned_at < NEW.departed_at THEN
        RAISE EXCEPTION 'Return time cannot be earlier than departure time';
      END IF;
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'Invalid GD status transition from % to %', OLD.status, NEW.status;
    END IF;
  END IF;

  RAISE EXCEPTION 'Direct updates to leave_applications are not permitted; use workflow RPCs';
END;
$$;

DROP TRIGGER IF EXISTS trg_leave_apps_guard_update ON public.leave_applications;
CREATE TRIGGER trg_leave_apps_guard_update
  BEFORE UPDATE ON public.leave_applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_leave_application_update();

-- Helper functions for RLS (SECURITY DEFINER avoids recursive RLS checks on profiles)
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.get_my_unit_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT unit_id FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.get_my_seat_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT seat_id FROM public.profiles WHERE id = auth.uid() AND is_active = true),
    (SELECT id FROM public.seats WHERE user_id = auth.uid() LIMIT 1)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT role = 'SUPER_ADMIN' AND is_active = true FROM public.profiles WHERE id = auth.uid()),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_ssp_authority()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT p.role = 'AUTHORITY' AND p.is_active = true AND s.authority_level = 4
      FROM public.profiles p
      JOIN public.seats s ON s.id = COALESCE(
        p.seat_id,
        (SELECT id FROM public.seats WHERE user_id = auth.uid() LIMIT 1)
      )
      WHERE p.id = auth.uid()
    ),
    false
  );
$$;

-- RLS cross-table helpers (SECURITY DEFINER breaks policy recursion across profiles / leave_applications / approval_logs)
CREATE OR REPLACE FUNCTION public.can_authority_view_profile(
  p_profile_id uuid,
  p_profile_unit_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() = 'AUTHORITY'
    AND (
      p_profile_unit_id = public.get_my_unit_id()
      OR EXISTS (
        SELECT 1 FROM public.routing_matrix rm
        WHERE rm.unit_id = p_profile_unit_id
          AND public.get_my_seat_id() IN (
            rm.level_1_seat_id,
            rm.level_2_seat_id,
            rm.level_3_seat_id,
            rm.level_4_seat_id
          )
      )
      OR EXISTS (
        SELECT 1 FROM public.leave_applications la
        WHERE la.applicant_id = p_profile_id
          AND (
            la.current_seat_id = public.get_my_seat_id()
            OR EXISTS (
              SELECT 1 FROM public.approval_logs al
              WHERE al.application_id = la.id
                AND al.actor_seat_id = public.get_my_seat_id()
            )
          )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_authority_view_leave(
  p_app_id uuid,
  p_app_unit_id uuid,
  p_current_seat_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.get_my_role() = 'AUTHORITY'
    AND (
      p_current_seat_id = public.get_my_seat_id()
      OR p_app_unit_id = public.get_my_unit_id()
      OR EXISTS (
        SELECT 1 FROM public.routing_matrix rm
        WHERE rm.unit_id = p_app_unit_id
          AND public.get_my_seat_id() IN (
            rm.level_1_seat_id,
            rm.level_2_seat_id,
            rm.level_3_seat_id,
            rm.level_4_seat_id
          )
      )
      OR EXISTS (
        SELECT 1 FROM public.approval_logs al
        WHERE al.application_id = p_app_id
          AND al.actor_seat_id = public.get_my_seat_id()
      )
      OR EXISTS (
        SELECT 1
        FROM public.leave_applications la_self
        JOIN public.profiles prof ON prof.id = la_self.applicant_id
        JOIN public.routing_matrix rm_prof ON rm_prof.unit_id = prof.unit_id
        WHERE la_self.id = p_app_id
          AND public.get_my_seat_id() IN (
            rm_prof.level_1_seat_id,
            rm_prof.level_2_seat_id,
            rm_prof.level_3_seat_id,
            rm_prof.level_4_seat_id
          )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_approval_log(
  p_application_id uuid,
  p_actor_seat_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin()
    OR public.is_ssp_authority()
    OR EXISTS (
      SELECT 1 FROM public.leave_applications la
      WHERE la.id = p_application_id
        AND (
          la.applicant_id = auth.uid()
          OR (
            public.get_my_role() = 'MUNSHI'
            AND la.unit_id = public.get_my_unit_id()
          )
          OR (
            public.get_my_role() = 'AUTHORITY'
            AND (
              la.current_seat_id = public.get_my_seat_id()
              OR la.unit_id = public.get_my_unit_id()
              OR p_actor_seat_id = public.get_my_seat_id()
              OR EXISTS (
                SELECT 1 FROM public.routing_matrix rm
                WHERE rm.unit_id = la.unit_id
                  AND public.get_my_seat_id() IN (
                    rm.level_1_seat_id,
                    rm.level_2_seat_id,
                    rm.level_3_seat_id,
                    rm.level_4_seat_id
                  )
              )
            )
          )
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.has_approval_logs(p_application_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.approval_logs al
    WHERE al.application_id = p_application_id
  );
$$;

-- Resolve auth email from PNO number during login (safe lookup for active users)
CREATE OR REPLACE FUNCTION public.get_login_email_by_pno(p_pno text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.email
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE upper(trim(p.pno_number)) = upper(trim(p_pno))
    AND p.is_active = true
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_login_email_by_pno(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_login_email_by_pno(text) TO anon, authenticated;

-- Resolve auth credentials (email/phone) from Seat Code, Mobile/CUG Number, or PNO during login
CREATE OR REPLACE FUNCTION public.get_login_by_identifier(p_identifier text)
RETURNS TABLE(auth_email text, auth_phone text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_clean text := trim(coalesce(p_identifier, ''));
  v_digits text := regexp_replace(v_clean, '[^0-9]', '', 'g');
  v_mobile_10 text := CASE WHEN length(v_digits) >= 10 THEN right(v_digits, 10) ELSE NULL END;
BEGIN
  IF v_clean = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT u.email::text, u.phone::text
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  LEFT JOIN public.seats s
    ON (s.id = p.seat_id OR s.user_id = p.id)
  WHERE p.is_active = true
    AND (
      (p.pno_number IS NOT NULL AND upper(trim(p.pno_number)) = upper(v_clean))
      OR (s.seat_code IS NOT NULL AND upper(trim(s.seat_code)) = upper(v_clean))
      OR (upper(v_clean) = 'SSP' AND upper(trim(coalesce(s.seat_code, ''))) = 'SSP_AYODHYA')
      OR (
        v_mobile_10 IS NOT NULL
        AND (
          right(regexp_replace(coalesce(p.mobile, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(p.cug_number, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(s.cug_number, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(s.current_officer_mobile, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
          OR right(regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10
        )
      )
    )
  ORDER BY
    CASE WHEN v_mobile_10 IS NOT NULL AND right(regexp_replace(coalesce(s.current_officer_mobile, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10 AND s.user_id = p.id THEN 0 ELSE 1 END,
    CASE WHEN v_mobile_10 IS NOT NULL AND right(regexp_replace(coalesce(s.cug_number, ''), '[^0-9]', '', 'g'), 10) = v_mobile_10 AND s.user_id = p.id THEN 0 ELSE 1 END,
    CASE WHEN s.seat_code IS NOT NULL AND upper(trim(s.seat_code)) = upper(v_clean) AND s.user_id = p.id THEN 0 ELSE 1 END,
    CASE WHEN s.user_id = p.id THEN 0 ELSE 1 END,
    p.created_at DESC
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_login_by_identifier(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_login_by_identifier(text) TO anon, authenticated;

-- =============================================================================
-- 4. ROW LEVEL SECURITY (RLS)
-- =============================================================================

ALTER TABLE public.ranks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.routing_matrix ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_logs ENABLE ROW LEVEL SECURITY;

-- Table-level privileges required alongside RLS policies
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.ranks,
  public.units,
  public.seats,
  public.routing_matrix,
  public.leave_rules,
  public.profiles,
  public.leave_applications,
  public.approval_logs
TO authenticated;

-- 4.1 ranks: Authenticated users can read; SUPER_ADMIN can write
CREATE POLICY ranks_select_authenticated ON public.ranks
  FOR SELECT TO authenticated USING (true);
CREATE POLICY ranks_admin_all ON public.ranks
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 4.2 units: Authenticated users can read; SUPER_ADMIN can write
CREATE POLICY units_select_authenticated ON public.units
  FOR SELECT TO authenticated USING (true);
CREATE POLICY units_admin_all ON public.units
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 4.3 seats: Authenticated users can read; SUPER_ADMIN can write
CREATE POLICY seats_select_authenticated ON public.seats
  FOR SELECT TO authenticated USING (true);
CREATE POLICY seats_admin_all ON public.seats
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 4.4 routing_matrix: Authenticated users can read; SUPER_ADMIN can write
CREATE POLICY routing_matrix_select_authenticated ON public.routing_matrix
  FOR SELECT TO authenticated USING (true);
CREATE POLICY routing_matrix_admin_all ON public.routing_matrix
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 4.5 leave_rules: Authenticated users can read; SUPER_ADMIN can write
CREATE POLICY leave_rules_select_authenticated ON public.leave_rules
  FOR SELECT TO authenticated USING (true);
CREATE POLICY leave_rules_admin_all ON public.leave_rules
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 4.6 profiles
CREATE POLICY profiles_select_self ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid());

CREATE POLICY profiles_select_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (public.is_super_admin() OR public.is_ssp_authority());

CREATE POLICY profiles_select_unit_staff ON public.profiles
  FOR SELECT TO authenticated
  USING (
    (
      public.get_my_role() = 'MUNSHI'
      AND unit_id = public.get_my_unit_id()
    )
    OR public.can_authority_view_profile(id, unit_id)
  );

CREATE POLICY profiles_admin_write ON public.profiles
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 4.7 leave_applications
CREATE POLICY leave_apps_select_applicant ON public.leave_applications
  FOR SELECT TO authenticated
  USING (applicant_id = auth.uid());

CREATE POLICY leave_apps_select_admin ON public.leave_applications
  FOR SELECT TO authenticated
  USING (public.is_super_admin() OR public.is_ssp_authority());

CREATE POLICY leave_apps_select_authority ON public.leave_applications
  FOR SELECT TO authenticated
  USING (public.can_authority_view_leave(id, unit_id, current_seat_id));

CREATE POLICY leave_apps_select_munshi ON public.leave_applications
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() = 'MUNSHI'
    AND unit_id = public.get_my_unit_id()
  );

CREATE POLICY leave_apps_insert_applicant ON public.leave_applications
  FOR INSERT TO authenticated
  WITH CHECK (applicant_id = auth.uid() AND status = 'PENDING');

CREATE POLICY leave_apps_delete_applicant_pending ON public.leave_applications
  FOR DELETE TO authenticated
  USING (
    applicant_id = auth.uid()
    AND status = 'PENDING'
    AND NOT public.has_approval_logs(id)
  );

CREATE POLICY leave_apps_update_admin ON public.leave_applications
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE POLICY leave_apps_update_authority ON public.leave_applications
  FOR UPDATE TO authenticated
  USING (
    public.get_my_role() = 'AUTHORITY'
    AND current_seat_id = public.get_my_seat_id()
  )
  WITH CHECK (public.get_my_role() = 'AUTHORITY');

CREATE POLICY leave_apps_update_munshi ON public.leave_applications
  FOR UPDATE TO authenticated
  USING (
    public.get_my_role() = 'MUNSHI'
    AND unit_id = public.get_my_unit_id()
    AND status IN ('APPROVED', 'DEPARTED', 'OVERSTAY')
  )
  WITH CHECK (
    public.get_my_role() = 'MUNSHI'
    AND unit_id = public.get_my_unit_id()
  );

-- 4.8 approval_logs
CREATE POLICY approval_logs_select_authorized ON public.approval_logs
  FOR SELECT TO authenticated
  USING (public.can_access_approval_log(application_id, actor_seat_id));

CREATE POLICY approval_logs_insert_authority_or_admin ON public.approval_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_super_admin()
    OR (
      public.get_my_role() = 'AUTHORITY'
      AND actor_seat_id = public.get_my_seat_id()
    )
  );

-- =============================================================================
-- 4.9 AUTHORITY APPROVAL & 24-HOUR AUTO-ESCALATION RPC FUNCTIONS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.process_leave_action(
  p_application_id uuid,
  p_action text,
  p_days integer,
  p_remarks text DEFAULT NULL
)
RETURNS public.leave_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_seat public.seats%ROWTYPE;
  v_app public.leave_applications%ROWTYPE;
  v_applicant public.profiles%ROWTYPE;
  v_rule public.leave_rules%ROWTYPE;
  v_route public.routing_matrix%ROWTYPE;
  v_max_days integer := 0;
  v_next_stage smallint := NULL;
  v_next_seat uuid := NULL;
  v_new_end_date date;
  v_new_return_deadline timestamptz;
  v_trimmed_remarks text := nullif(trim(coalesce(p_remarks, '')), '');
  v_actor_name text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_action NOT IN ('APPROVE', 'RECOMMEND', 'NOT_RECOMMEND', 'REJECT') THEN
    RAISE EXCEPTION 'Invalid action: %', p_action;
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_user_id AND is_active = true;

  IF NOT FOUND OR v_profile.role <> 'AUTHORITY' THEN
    RAISE EXCEPTION 'Only active Authority officers can act on leave applications';
  END IF;

  SELECT * INTO v_seat
  FROM public.seats
  WHERE id = COALESCE(
    v_profile.seat_id,
    (SELECT id FROM public.seats WHERE user_id = v_user_id LIMIT 1)
  );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No authority seat is assigned to your profile';
  END IF;

  SELECT * INTO v_app
  FROM public.leave_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Leave application not found';
  END IF;

  IF v_app.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Application is no longer pending (current status: %)', v_app.status;
  END IF;

  IF v_app.current_seat_id IS DISTINCT FROM v_seat.id THEN
    RAISE EXCEPTION 'This application is not currently assigned to your seat';
  END IF;

  IF p_days IS NULL OR p_days < 1 OR p_days > v_app.applied_days THEN
    RAISE EXCEPTION 'Recommended days must be between 1 and %', v_app.applied_days;
  END IF;

  IF p_action IN ('NOT_RECOMMEND', 'REJECT') AND v_trimmed_remarks IS NULL THEN
    RAISE EXCEPTION 'Remarks are mandatory for % action', p_action;
  END IF;

  v_actor_name := COALESCE(nullif(trim(v_profile.full_name), ''), v_seat.title_en);

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  IF p_action = 'APPROVE' THEN
    IF v_seat.authority_level < 4 THEN
      SELECT * INTO v_applicant
      FROM public.profiles
      WHERE id = v_app.applicant_id;

      SELECT * INTO v_rule
      FROM public.leave_rules
      WHERE rank_id = v_applicant.rank_id
        AND leave_type = v_app.leave_type
        AND is_active = true
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'No active leave rule found for applicant rank and leave type %', v_app.leave_type;
      END IF;

      v_max_days := CASE v_seat.authority_level
        WHEN 1 THEN v_rule.level_1_max_days
        WHEN 2 THEN v_rule.level_2_max_days
        WHEN 3 THEN v_rule.level_3_max_days
        ELSE v_rule.level_4_max_days
      END;

      IF p_days > v_max_days THEN
        RAISE EXCEPTION 'Limit exceeded (Max % days). Please Recommend & Forward to senior authority.', v_max_days;
      END IF;
    END IF;

    v_new_end_date := v_app.start_date + (p_days - 1);
    v_new_return_deadline := (((v_new_end_date + 1)::text || ' 12:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');

    UPDATE public.leave_applications
    SET
      status = 'APPROVED',
      current_recommended_days = p_days,
      end_date = v_new_end_date,
      return_deadline_at = v_new_return_deadline
    WHERE id = v_app.id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (
      application_id, actor_seat_id, actor_name, action, days_recommended, remarks
    ) VALUES (
      v_app.id, v_seat.id, v_actor_name, 'APPROVE', p_days, v_trimmed_remarks
    );

    RETURN v_app;
  END IF;

  IF p_action = 'REJECT' THEN
    UPDATE public.leave_applications
    SET status = 'REJECTED'
    WHERE id = v_app.id
    RETURNING * INTO v_app;

    INSERT INTO public.approval_logs (
      application_id, actor_seat_id, actor_name, action, days_recommended, remarks
    ) VALUES (
      v_app.id, v_seat.id, v_actor_name, 'REJECT', p_days, v_trimmed_remarks
    );

    RETURN v_app;
  END IF;

  -- RECOMMEND or NOT_RECOMMEND -> Forward to next non-null seat
  IF v_app.current_stage >= 4 THEN
    RAISE EXCEPTION 'Final authority (Level 4) cannot forward further; please Approve or Reject';
  END IF;

  SELECT * INTO v_route
  FROM public.routing_matrix
  WHERE unit_id = v_app.unit_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Routing matrix not configured for unit';
  END IF;

  IF v_app.current_stage < 2 AND v_route.level_2_seat_id IS NOT NULL THEN
    v_next_stage := 2;
    v_next_seat := v_route.level_2_seat_id;
  ELSIF v_app.current_stage < 3 AND v_route.level_3_seat_id IS NOT NULL THEN
    v_next_stage := 3;
    v_next_seat := v_route.level_3_seat_id;
  ELSIF v_app.current_stage < 4 AND v_route.level_4_seat_id IS NOT NULL THEN
    v_next_stage := 4;
    v_next_seat := v_route.level_4_seat_id;
  END IF;

  IF v_next_seat IS NULL THEN
    RAISE EXCEPTION 'No higher authority seat configured in unit routing matrix';
  END IF;

  UPDATE public.leave_applications
  SET
    current_recommended_days = p_days,
    current_stage = v_next_stage,
    current_seat_id = v_next_seat,
    stage_received_at = now()
  WHERE id = v_app.id
  RETURNING * INTO v_app;

  INSERT INTO public.approval_logs (
    application_id, actor_seat_id, actor_name, action, days_recommended, remarks
  ) VALUES (
    v_app.id, v_seat.id, v_actor_name, p_action, p_days, v_trimmed_remarks
  );

  RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.process_leave_action(uuid, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_leave_action(uuid, text, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.escalate_overdue_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app public.leave_applications%ROWTYPE;
  v_route public.routing_matrix%ROWTYPE;
  v_next_stage smallint;
  v_next_seat uuid;
  v_count integer := 0;
BEGIN
  IF current_user NOT IN ('postgres', 'service_role')
     AND NOT public.is_super_admin()
     AND NOT public.is_ssp_authority() THEN
    RAISE EXCEPTION 'Forbidden: only Super Admin, SSP, or system cron may trigger escalation';
  END IF;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  FOR v_app IN
    SELECT *
    FROM public.leave_applications
    WHERE status = 'PENDING'
      AND current_stage < 4
      AND (now() - stage_received_at) > interval '24 hours'
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO v_route
    FROM public.routing_matrix
    WHERE unit_id = v_app.unit_id;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_next_stage := NULL;
    v_next_seat := NULL;

    IF v_app.current_stage < 2 AND v_route.level_2_seat_id IS NOT NULL THEN
      v_next_stage := 2;
      v_next_seat := v_route.level_2_seat_id;
    ELSIF v_app.current_stage < 3 AND v_route.level_3_seat_id IS NOT NULL THEN
      v_next_stage := 3;
      v_next_seat := v_route.level_3_seat_id;
    ELSIF v_app.current_stage < 4 AND v_route.level_4_seat_id IS NOT NULL THEN
      v_next_stage := 4;
      v_next_seat := v_route.level_4_seat_id;
    END IF;

    IF v_next_seat IS NOT NULL THEN
      UPDATE public.leave_applications
      SET
        current_stage = v_next_stage,
        current_seat_id = v_next_seat,
        stage_received_at = now()
      WHERE id = v_app.id;

      INSERT INTO public.approval_logs (
        application_id,
        actor_seat_id,
        actor_name,
        action,
        days_recommended,
        remarks
      ) VALUES (
        v_app.id,
        NULL,
        'System Auto-Escalation',
        'AUTO_ESCALATE',
        v_app.current_recommended_days,
        'Auto-escalated after 24-hour hold limit exceeded'
      );

      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.escalate_overdue_leaves() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.escalate_overdue_leaves() TO authenticated, service_role;

-- =============================================================================
-- 4.10 OVERSTAY DETECTION & PUBLIC QR LEAVE PASS VERIFICATION
-- =============================================================================

CREATE OR REPLACE FUNCTION public.flag_overstay_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
BEGIN
  IF current_user NOT IN ('postgres', 'service_role')
     AND public.get_my_role() NOT IN ('SUPER_ADMIN', 'AUTHORITY', 'MUNSHI') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  WITH updated AS (
    UPDATE public.leave_applications
    SET status = 'OVERSTAY'
    WHERE status = 'DEPARTED'
      AND return_deadline_at IS NOT NULL
      AND now() > return_deadline_at
    RETURNING id
  )
  SELECT count(*)::integer INTO v_count FROM updated;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.flag_overstay_leaves() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flag_overstay_leaves() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_public_leave_pass(p_app_id uuid)
RETURNS TABLE(
  application_id uuid,
  status text,
  leave_type text,
  approved_days integer,
  start_date date,
  end_date date,
  departure_eligible_at timestamptz,
  return_deadline_at timestamptz,
  gd_departure_no text,
  gd_return_no text,
  departed_at timestamptz,
  returned_at timestamptz,
  applicant_name text,
  pno_number text,
  rank_en text,
  rank_hi text,
  rank_code text,
  unit_en text,
  unit_hi text,
  approving_seat_en text,
  approving_seat_hi text,
  approving_seat_code text,
  approving_officer_name text,
  approved_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    la.id AS application_id,
    CASE
      WHEN la.status = 'DEPARTED'
        AND la.return_deadline_at IS NOT NULL
        AND now() > la.return_deadline_at
      THEN 'OVERSTAY'
      ELSE la.status
    END AS status,
    la.leave_type,
    la.current_recommended_days AS approved_days,
    la.start_date,
    la.end_date,
    la.departure_eligible_at,
    la.return_deadline_at,
    la.gd_departure_no,
    la.gd_return_no,
    la.departed_at,
    la.returned_at,
    p.full_name AS applicant_name,
    p.pno_number,
    r.name_en AS rank_en,
    r.name_hi AS rank_hi,
    r.code AS rank_code,
    u.name_en AS unit_en,
    u.name_hi AS unit_hi,
    COALESCE(app_seat.title_en, cur_seat.title_en) AS approving_seat_en,
    COALESCE(app_seat.title_hi, cur_seat.title_hi) AS approving_seat_hi,
    COALESCE(app_seat.seat_code, cur_seat.seat_code) AS approving_seat_code,
    app_log.actor_name AS approving_officer_name,
    app_log.created_at AS approved_at
  FROM public.leave_applications la
  JOIN public.profiles p ON p.id = la.applicant_id
  LEFT JOIN public.ranks r ON r.id = p.rank_id
  JOIN public.units u ON u.id = la.unit_id
  LEFT JOIN LATERAL (
    SELECT al.actor_seat_id, al.actor_name, al.created_at
    FROM public.approval_logs al
    WHERE al.application_id = la.id
      AND al.action = 'APPROVE'
    ORDER BY al.created_at DESC
    LIMIT 1
  ) app_log ON true
  LEFT JOIN public.seats app_seat ON app_seat.id = app_log.actor_seat_id
  LEFT JOIN public.seats cur_seat ON cur_seat.id = la.current_seat_id
  WHERE la.id = p_app_id
    AND la.status IN ('APPROVED', 'DEPARTED', 'RETURNED', 'OVERSTAY')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_leave_pass(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_leave_pass(uuid) TO anon, authenticated;

-- =============================================================================
-- 5. SEED DATA (STANDARD RANKS ONLY)
-- =============================================================================

INSERT INTO public.ranks (name_en, name_hi, code, is_gazetted, is_active)
VALUES
  ('Constable', 'आरक्षी', 'CONST', false, true),
  ('Head Constable', 'मुख्य आरक्षी', 'HC', false, true),
  ('Sub-Inspector', 'उप-निरीक्षक', 'SI', false, true),
  ('Inspector', 'निरीक्षक', 'INSP', false, true),
  ('Computer Operator Grade A', 'कम्प्यूटर ऑपरेटर ग्रेड ए', 'CO_GRADE_A', false, true),
  ('Computer Operator Grade B', 'कम्प्यूटर ऑपरेटर ग्रेड बी', 'CO_GRADE_B', false, true),
  ('DSP', 'पुलिस उपाधीक्षक', 'DSP', true, false)
ON CONFLICT (code) DO NOTHING;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
