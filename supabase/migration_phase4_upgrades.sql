-- =============================================================================
-- Ayodhya Police Leave Management System
-- Phase 4 Operational Upgrades Migration:
--   1. Two-Sided Transfer Joining (unit_transfer_requests joining columns + confirm_unit_transfer_joining RPC)
--   2. HQ Circulars & Orders Notice Board (public.hq_notices + 'hq-notices' storage bucket)
--   3. Admin Security & Activity Audit Logs (public.admin_audit_logs + automated triggers)
--   4. Login Forgot Password Reset Requests (public.password_reset_requests)
-- Idempotent: safe to run multiple times.
-- =============================================================================

-- 1. Two-Sided Transfer Joining Columns on unit_transfer_requests
ALTER TABLE public.unit_transfer_requests
  ADD COLUMN IF NOT EXISTS joining_gd_no text,
  ADD COLUMN IF NOT EXISTS joining_date date,
  ADD COLUMN IF NOT EXISTS joined_recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS joined_at timestamptz;

DROP POLICY IF EXISTS unit_transfer_requests_select_dest_munshi ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_select_dest_munshi ON public.unit_transfer_requests
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() = 'MUNSHI'
    AND to_unit_id = public.get_my_unit_id()
    AND status = 'APPROVED'
  );

CREATE OR REPLACE FUNCTION public.confirm_unit_transfer_joining(
  p_request_id uuid,
  p_joining_gd_no text,
  p_joining_date date
)
RETURNS public.unit_transfer_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.unit_transfer_requests%ROWTYPE;
  v_updated public.unit_transfer_requests%ROWTYPE;
BEGIN
  IF public.get_my_role() <> 'MUNSHI' THEN
    RAISE EXCEPTION 'Only Unit Munshi can record transfer joining Aamad.';
  END IF;

  IF p_joining_gd_no IS NULL OR btrim(p_joining_gd_no) = '' THEN
    RAISE EXCEPTION 'Joining GD Number is required.';
  END IF;

  IF p_joining_date IS NULL THEN
    RAISE EXCEPTION 'Joining date is required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.unit_transfer_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer request not found.';
  END IF;

  IF v_req.to_unit_id IS DISTINCT FROM public.get_my_unit_id() THEN
    RAISE EXCEPTION 'You can only record joining for transfers incoming to your own unit.';
  END IF;

  IF v_req.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Transfer must be approved by Smart Cell before recording joining Aamad.';
  END IF;

  IF v_req.joined_at IS NOT NULL THEN
    RAISE EXCEPTION 'Transfer joining Aamad has already been recorded.';
  END IF;

  UPDATE public.unit_transfer_requests
  SET joining_gd_no = btrim(p_joining_gd_no),
      joining_date = p_joining_date,
      joined_recorded_by = auth.uid(),
      joined_at = now()
  WHERE id = v_req.id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_unit_transfer_joining(uuid, text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirm_unit_transfer_joining(uuid, text, date) TO authenticated;

-- 2. HQ Circulars & Orders Notice Board
CREATE TABLE IF NOT EXISTS public.hq_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_en text NOT NULL,
  title_hi text NOT NULL,
  body text NOT NULL,
  target_audience text NOT NULL DEFAULT 'ALL'
    CHECK (target_audience IN ('ALL', 'AUTHORITY', 'MUNSHI', 'APPLICANT')),
  is_pinned boolean NOT NULL DEFAULT false,
  is_urgent boolean NOT NULL DEFAULT false,
  attachment_path text,
  attachment_name text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hq_notices_active_pinned
  ON public.hq_notices(is_active, is_pinned DESC, created_at DESC);

DROP TRIGGER IF EXISTS trg_hq_notices_updated_at ON public.hq_notices;
CREATE TRIGGER trg_hq_notices_updated_at
  BEFORE UPDATE ON public.hq_notices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.hq_notices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS hq_notices_select_authenticated ON public.hq_notices;
CREATE POLICY hq_notices_select_authenticated ON public.hq_notices
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (
      is_active = true
      AND (
        target_audience = 'ALL'
        OR target_audience = public.get_my_role()
      )
    )
  );

DROP POLICY IF EXISTS hq_notices_admin_all ON public.hq_notices;
CREATE POLICY hq_notices_admin_all ON public.hq_notices
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.hq_notices TO authenticated;
GRANT ALL PRIVILEGES ON public.hq_notices TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'hq-notices',
  'hq-notices',
  false,
  5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS hq_notices_storage_insert_admin ON storage.objects;
CREATE POLICY hq_notices_storage_insert_admin ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'hq-notices' AND public.is_super_admin());

DROP POLICY IF EXISTS hq_notices_storage_delete_admin ON storage.objects;
CREATE POLICY hq_notices_storage_delete_admin ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'hq-notices' AND public.is_super_admin());

DROP POLICY IF EXISTS hq_notices_storage_select_authenticated ON storage.objects;
CREATE POLICY hq_notices_storage_select_authenticated ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'hq-notices');

-- 3. Password Reset Requests (from /login Forgot Password modal)
CREATE TABLE IF NOT EXISTS public.password_reset_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pno_number text NOT NULL,
  mobile text NOT NULL,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  remarks text,
  status text NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'RESOLVED', 'REJECTED')),
  resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_requests_status
  ON public.password_reset_requests(status, created_at DESC);

ALTER TABLE public.password_reset_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS password_reset_requests_admin_select ON public.password_reset_requests;
CREATE POLICY password_reset_requests_admin_select ON public.password_reset_requests
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS password_reset_requests_admin_update ON public.password_reset_requests;
CREATE POLICY password_reset_requests_admin_update ON public.password_reset_requests
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

GRANT SELECT, UPDATE ON public.password_reset_requests TO authenticated;
GRANT ALL PRIVILEGES ON public.password_reset_requests TO service_role;

-- 4. Super Admin Security & Activity Audit Logs + Automated Triggers
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  action_type text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  target_label text,
  details text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created
  ON public.admin_audit_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_entity
  ON public.admin_audit_logs(entity_type, action_type, created_at DESC);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_audit_logs_select_admin ON public.admin_audit_logs;
CREATE POLICY admin_audit_logs_select_admin ON public.admin_audit_logs
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

GRANT SELECT ON public.admin_audit_logs TO authenticated;
GRANT ALL PRIVILEGES ON public.admin_audit_logs TO service_role;

CREATE OR REPLACE FUNCTION public.write_admin_audit_log(
  p_action_type text,
  p_entity_type text,
  p_entity_id text,
  p_target_label text,
  p_details text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_name text := 'System / Service';
BEGIN
  IF v_actor_id IS NOT NULL THEN
    SELECT COALESCE(full_name || ' (' || pno_number || ')', 'Authenticated User')
    INTO v_actor_name
    FROM public.profiles
    WHERE id = v_actor_id;

    v_actor_name := COALESCE(v_actor_name, 'Authenticated User');
  END IF;

  INSERT INTO public.admin_audit_logs (
    actor_id, actor_name, action_type, entity_type, entity_id, target_label, details
  )
  VALUES (
    v_actor_id, v_actor_name, p_action_type, p_entity_type, p_entity_id, p_target_label, p_details
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_audit_profiles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.write_admin_audit_log(
      'USER_CREATED',
      'PROFILE',
      NEW.id::text,
      NEW.full_name || ' (' || NEW.pno_number || ')',
      'Role: ' || NEW.role
    );
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      PERFORM public.write_admin_audit_log(
        CASE WHEN NEW.is_active THEN 'USER_REACTIVATED' ELSE 'USER_DEACTIVATED' END,
        'PROFILE',
        NEW.id::text,
        NEW.full_name || ' (' || NEW.pno_number || ')',
        'is_active changed from ' || OLD.is_active || ' to ' || NEW.is_active
      );
    ELSIF NEW.unit_id IS DISTINCT FROM OLD.unit_id
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.seat_id IS DISTINCT FROM OLD.seat_id
       OR NEW.rank_id IS DISTINCT FROM OLD.rank_id THEN
      PERFORM public.write_admin_audit_log(
        'USER_UPDATED',
        'PROFILE',
        NEW.id::text,
        NEW.full_name || ' (' || NEW.pno_number || ')',
        'Role: ' || OLD.role || ' -> ' || NEW.role ||
        CASE WHEN NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN ' | Unit changed' ELSE '' END ||
        CASE WHEN NEW.seat_id IS DISTINCT FROM OLD.seat_id THEN ' | Seat changed' ELSE '' END ||
        CASE WHEN NEW.rank_id IS DISTINCT FROM OLD.rank_id THEN ' | Rank changed' ELSE '' END
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_profiles_changes ON public.profiles;
CREATE TRIGGER trg_audit_profiles_changes
  AFTER INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_audit_profiles();

CREATE OR REPLACE FUNCTION public.trg_audit_seats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.write_admin_audit_log(
      'SEAT_CREATED',
      'SEAT',
      NEW.id::text,
      NEW.title_en || ' (' || NEW.seat_code || ')',
      'Level ' || NEW.authority_level
    );
  ELSIF TG_OP = 'UPDATE' AND (
    NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.acting_user_id IS DISTINCT FROM OLD.acting_user_id
    OR NEW.current_officer_name IS DISTINCT FROM OLD.current_officer_name
    OR NEW.current_officer_mobile IS DISTINCT FROM OLD.current_officer_mobile
    OR NEW.cug_number IS DISTINCT FROM OLD.cug_number
  ) THEN
    PERFORM public.write_admin_audit_log(
      'SEAT_UPDATED',
      'SEAT',
      NEW.id::text,
      NEW.title_en || ' (' || NEW.seat_code || ')',
      'Officer: ' || COALESCE(NEW.current_officer_name, 'Vacant') ||
      CASE WHEN NEW.acting_user_id IS DISTINCT FROM OLD.acting_user_id THEN ' | Additional Charge updated' ELSE '' END
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_seats_changes ON public.seats;
CREATE TRIGGER trg_audit_seats_changes
  AFTER INSERT OR UPDATE ON public.seats
  FOR EACH ROW EXECUTE FUNCTION public.trg_audit_seats();

CREATE OR REPLACE FUNCTION public.trg_audit_leave_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.write_admin_audit_log(
    CASE WHEN TG_OP = 'INSERT' THEN 'RULE_CREATED' ELSE 'RULE_UPDATED' END,
    'LEAVE_RULE',
    NEW.id::text,
    NEW.leave_type || ' Rule',
    'Max/App: ' || NEW.max_days_per_application || 'd | Quota: ' || COALESCE(NEW.annual_quota_days::text, 'Unlimited') || ' | Active: ' || NEW.is_active
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_leave_rules_changes ON public.leave_rules;
CREATE TRIGGER trg_audit_leave_rules_changes
  AFTER INSERT OR UPDATE ON public.leave_rules
  FOR EACH ROW EXECUTE FUNCTION public.trg_audit_leave_rules();

CREATE OR REPLACE FUNCTION public.trg_audit_blackout_periods()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.write_admin_audit_log(
      'BLACKOUT_DELETED',
      'BLACKOUT',
      OLD.id::text,
      OLD.title_en,
      OLD.start_date::text || ' to ' || OLD.end_date::text
    );
    RETURN OLD;
  END IF;

  PERFORM public.write_admin_audit_log(
    CASE WHEN TG_OP = 'INSERT' THEN 'BLACKOUT_CREATED' ELSE 'BLACKOUT_UPDATED' END,
    'BLACKOUT',
    NEW.id::text,
    NEW.title_en,
    NEW.start_date::text || ' to ' || NEW.end_date::text || ' (' || NEW.enforcement_mode || ', active=' || NEW.is_active || ')'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_blackout_changes ON public.blackout_periods;
CREATE TRIGGER trg_audit_blackout_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.blackout_periods
  FOR EACH ROW EXECUTE FUNCTION public.trg_audit_blackout_periods();

CREATE OR REPLACE FUNCTION public.trg_audit_transfer_and_discrepancy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'unit_transfer_requests' THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      PERFORM public.write_admin_audit_log(
        CASE WHEN NEW.status = 'APPROVED' THEN 'TRANSFER_APPROVED' ELSE 'TRANSFER_REJECTED' END,
        'TRANSFER_REQUEST',
        NEW.id::text,
        'Order: ' || NEW.transfer_order_no || ' (GD: ' || NEW.ravanagi_gd_no || ')',
        COALESCE(NEW.rejection_reason, 'Approved & unit updated')
      );
    ELSIF NEW.joined_at IS NOT NULL AND OLD.joined_at IS NULL THEN
      PERFORM public.write_admin_audit_log(
        'TRANSFER_JOINING_RECORDED',
        'TRANSFER_REQUEST',
        NEW.id::text,
        'Joining GD: ' || COALESCE(NEW.joining_gd_no, ''),
        'Order: ' || NEW.transfer_order_no
      );
    END IF;
  ELSIF TG_TABLE_NAME = 'force_discrepancy_reports' THEN
    IF NEW.status = 'RESOLVED' AND OLD.status <> 'RESOLVED' THEN
      PERFORM public.write_admin_audit_log(
        'DISCREPANCY_RESOLVED',
        'DISCREPANCY_REPORT',
        NEW.id::text,
        NEW.pno_or_name,
        NEW.issue_type || ': ' || left(NEW.details, 120)
      );
    END IF;
  ELSIF TG_TABLE_NAME = 'password_reset_requests' THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      PERFORM public.write_admin_audit_log(
        'PASSWORD_TICKET_' || NEW.status,
        'PASSWORD_RESET',
        NEW.id::text,
        'PNO: ' || NEW.pno_number,
        'Ticket marked ' || NEW.status
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_unit_transfer_changes ON public.unit_transfer_requests;
CREATE TRIGGER trg_audit_unit_transfer_changes
  AFTER UPDATE ON public.unit_transfer_requests
  FOR EACH ROW EXECUTE FUNCTION public.trg_audit_transfer_and_discrepancy();

DROP TRIGGER IF EXISTS trg_audit_force_discrepancy_changes ON public.force_discrepancy_reports;
CREATE TRIGGER trg_audit_force_discrepancy_changes
  AFTER UPDATE ON public.force_discrepancy_reports
  FOR EACH ROW EXECUTE FUNCTION public.trg_audit_transfer_and_discrepancy();

DROP TRIGGER IF EXISTS trg_audit_password_ticket_changes ON public.password_reset_requests;
CREATE TRIGGER trg_audit_password_ticket_changes
  AFTER UPDATE ON public.password_reset_requests
  FOR EACH ROW EXECUTE FUNCTION public.trg_audit_transfer_and_discrepancy();

CREATE OR REPLACE FUNCTION public.trg_audit_hq_notices()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.write_admin_audit_log('NOTICE_DELETED', 'NOTICE', OLD.id::text, OLD.title_en, NULL);
    RETURN OLD;
  END IF;
  PERFORM public.write_admin_audit_log(
    CASE WHEN TG_OP = 'INSERT' THEN 'NOTICE_PUBLISHED' ELSE 'NOTICE_UPDATED' END,
    'NOTICE',
    NEW.id::text,
    NEW.title_en,
    'Audience: ' || NEW.target_audience || ' | Active: ' || NEW.is_active
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_hq_notices_changes ON public.hq_notices;
CREATE TRIGGER trg_audit_hq_notices_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.hq_notices
  FOR EACH ROW EXECUTE FUNCTION public.trg_audit_hq_notices();

NOTIFY pgrst, 'reload schema';
