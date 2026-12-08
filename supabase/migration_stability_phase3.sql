-- =============================================================================
-- Migration: Stability & Performance Phase 3
-- =============================================================================
-- 1. Self-expiry inside 2-min cooldown so midnight applicants are never blocked
--    from submitting a fresh leave immediately after midnight IST.
-- 2. Non-blocking SKIP LOCKED overstay flagging.
-- 3. Hide internal _last_* cooldown keys from non-admin system_settings reads.
-- 4. Drop redundant indexes & add targeted partial/composite indexes.
-- 5. Wrap direct auth.uid() calls in RLS policies with (SELECT auth.uid())
--    for PostgreSQL InitPlan evaluation.
-- =============================================================================

-- 1. expire_unactioned_leaves: fast per-caller cleanup even inside global 2m cooldown
CREATE OR REPLACE FUNCTION public.expire_unactioned_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app public.leave_applications%ROWTYPE;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_count integer := 0;
  v_last_sync timestamptz;
  v_caller_id uuid := (SELECT auth.uid());
  v_self_only boolean := false;
BEGIN
  IF current_user NOT IN ('postgres', 'service_role') THEN
    IF public.get_my_role() NOT IN ('SUPER_ADMIN', 'AUTHORITY', 'MUNSHI', 'APPLICANT') THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT updated_at
    INTO v_last_sync
    FROM public.system_settings
    WHERE key = '_last_expire_sync_at';

    IF (v_last_sync IS NOT NULL AND now() - v_last_sync < interval '2 minutes')
       OR NOT pg_try_advisory_xact_lock(9041201) THEN
      v_self_only := true;
    END IF;
  END IF;

  IF NOT v_self_only THEN
    INSERT INTO public.system_settings (key, value, description, updated_at)
    VALUES (
      '_last_expire_sync_at',
      now()::text,
      'Internal cooldown timestamp for expire_unactioned_leaves',
      now()
    )
    ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value,
          updated_at = now();
  ELSIF v_caller_id IS NULL THEN
    RETURN 0;
  END IF;

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  FOR v_app IN
    SELECT *
    FROM public.leave_applications
    WHERE (NOT v_self_only OR applicant_id = v_caller_id)
      AND (
        (
          status = 'PENDING'
          AND (
            (leave_type <> 'MEDICAL' AND start_date < v_today_ist)
            OR (
              leave_type = 'MEDICAL'
              AND end_date < v_today_ist
              AND (created_at AT TIME ZONE 'Asia/Kolkata')::date <= (v_today_ist - 3)
            )
          )
        ) OR (
          status = 'APPROVED'
          AND departed_at IS NULL
          AND (
            (leave_type <> 'MEDICAL' AND end_date < v_today_ist)
            OR (
              leave_type = 'MEDICAL'
              AND GREATEST(
                end_date,
                COALESCE((approved_at AT TIME ZONE 'Asia/Kolkata')::date, end_date)
              ) < v_today_ist
            )
          )
        )
      )
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.leave_applications
    SET status = 'EXPIRED'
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
      'System Auto-Expiry',
      'AUTO_EXPIRE',
      v_app.current_recommended_days,
      CASE
        WHEN v_app.status = 'PENDING'
          THEN 'प्रारंभ तिथि निकल जाने तक स्वीकृति न होने के कारण स्वतः निरस्त (Auto-expired after start date passed)'
        ELSE 'स्वीकृत अवधि समाप्त होने तक रवानगी न होने के कारण स्वतः निरस्त (Auto-expired after leave period passed without departure)'
      END
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_unactioned_leaves() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.expire_unactioned_leaves() TO authenticated, service_role;

-- 2. flag_overstay_leaves: non-blocking SKIP LOCKED
CREATE OR REPLACE FUNCTION public.flag_overstay_leaves()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
  v_last_sync timestamptz;
BEGIN
  IF current_user NOT IN ('postgres', 'service_role') THEN
    IF public.get_my_role() NOT IN ('SUPER_ADMIN', 'AUTHORITY', 'MUNSHI') THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;

    IF NOT pg_try_advisory_xact_lock(9041202) THEN
      RETURN 0;
    END IF;

    SELECT updated_at
    INTO v_last_sync
    FROM public.system_settings
    WHERE key = '_last_overstay_sync_at';

    IF v_last_sync IS NOT NULL AND now() - v_last_sync < interval '2 minutes' THEN
      RETURN 0;
    END IF;
  END IF;

  INSERT INTO public.system_settings (key, value, description, updated_at)
  VALUES (
    '_last_overstay_sync_at',
    now()::text,
    'Internal cooldown timestamp for flag_overstay_leaves',
    now()
  )
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  WITH locked_targets AS (
    SELECT id
    FROM public.leave_applications
    WHERE status = 'DEPARTED'
      AND return_deadline_at IS NOT NULL
      AND now() > return_deadline_at
    FOR UPDATE SKIP LOCKED
  ),
  updated AS (
    UPDATE public.leave_applications la
    SET status = 'OVERSTAY'
    FROM locked_targets lt
    WHERE la.id = lt.id
    RETURNING la.id
  )
  SELECT count(*)::integer INTO v_count FROM updated;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.flag_overstay_leaves() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flag_overstay_leaves() TO authenticated, service_role;

-- 3. Hide internal _last_* cooldown timestamps from non-admin reads
DROP POLICY IF EXISTS system_settings_select_authenticated ON public.system_settings;
CREATE POLICY system_settings_select_authenticated ON public.system_settings
  FOR SELECT TO authenticated
  USING (key NOT LIKE '\_%' ESCAPE '\' OR public.is_super_admin());

-- 4. Drop redundant indexes & add targeted partial/composite indexes
DROP INDEX IF EXISTS public.idx_leave_rules_rank_type;
DROP INDEX IF EXISTS public.idx_profiles_pno;
DROP INDEX IF EXISTS public.idx_leave_apps_unit_status;

CREATE INDEX IF NOT EXISTS idx_leave_apps_attachment_path
  ON public.leave_applications(attachment_path)
  WHERE attachment_path IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_leave_apps_departed_deadline
  ON public.leave_applications(return_deadline_at)
  WHERE status = 'DEPARTED' AND return_deadline_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_leave_apps_seat_pending_received
  ON public.leave_applications(current_seat_id, stage_received_at)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_leave_apps_applicant_updated
  ON public.leave_applications(applicant_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_approval_logs_actor_action_created
  ON public.approval_logs(actor_seat_id, action, created_at DESC)
  WHERE actor_seat_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_unit_transfer_req_to_status
  ON public.unit_transfer_requests(to_unit_id, status);

CREATE INDEX IF NOT EXISTS idx_pwd_reset_profile_status_created
  ON public.password_reset_requests(profile_id, status, created_at DESC);

-- 5. RLS InitPlan optimization: wrap auth.uid() in (SELECT auth.uid())
DROP POLICY IF EXISTS profiles_select_self ON public.profiles;
CREATE POLICY profiles_select_self ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS leave_apps_select_applicant ON public.leave_applications;
CREATE POLICY leave_apps_select_applicant ON public.leave_applications
  FOR SELECT TO authenticated
  USING (
    applicant_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid()) AND p.is_active = true
    )
  );

DROP POLICY IF EXISTS leave_apps_insert_applicant ON public.leave_applications;
CREATE POLICY leave_apps_insert_applicant ON public.leave_applications
  FOR INSERT TO authenticated
  WITH CHECK (applicant_id = (SELECT auth.uid()) AND status = 'PENDING');

DROP POLICY IF EXISTS leave_apps_delete_applicant_pending ON public.leave_applications;
CREATE POLICY leave_apps_delete_applicant_pending ON public.leave_applications
  FOR DELETE TO authenticated
  USING (
    applicant_id = (SELECT auth.uid())
    AND status = 'PENDING'
    AND NOT public.has_approval_logs(id)
  );

DROP POLICY IF EXISTS unit_transfer_requests_insert_munshi ON public.unit_transfer_requests;
CREATE POLICY unit_transfer_requests_insert_munshi ON public.unit_transfer_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_munshi_unit(from_unit_id)
    AND to_unit_id <> from_unit_id
    AND requested_by = (SELECT auth.uid())
    AND status = 'PENDING'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = personnel_id
        AND p.unit_id = from_unit_id
        AND p.is_active = true
        AND p.role <> 'SUPER_ADMIN'
    )
  );

DROP POLICY IF EXISTS force_discrepancy_reports_insert_authority ON public.force_discrepancy_reports;
CREATE POLICY force_discrepancy_reports_insert_authority ON public.force_discrepancy_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    public.can_authority_report_unit_force(unit_id)
    AND reported_by = (SELECT auth.uid())
    AND status = 'OPEN'
    AND resolved_by IS NULL
    AND resolved_at IS NULL
  );

DROP POLICY IF EXISTS force_discrepancy_reports_insert_self_correction ON public.force_discrepancy_reports;
CREATE POLICY force_discrepancy_reports_insert_self_correction ON public.force_discrepancy_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    reported_by = (SELECT auth.uid())
    AND unit_id = public.get_my_unit_id()
    AND status = 'OPEN'
    AND resolved_by IS NULL
    AND resolved_at IS NULL
  );

DROP POLICY IF EXISTS leave_attachments_insert_own ON storage.objects;
CREATE POLICY leave_attachments_insert_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'leave-attachments'
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
  );

DROP POLICY IF EXISTS leave_attachments_delete_own_or_admin ON storage.objects;
CREATE POLICY leave_attachments_delete_own_or_admin ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'leave-attachments'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid()::text)
      OR public.is_super_admin()
    )
  );

DROP POLICY IF EXISTS leave_attachments_select_authorized ON storage.objects;
CREATE POLICY leave_attachments_select_authorized ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'leave-attachments'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid()::text)
      OR public.is_super_admin()
      OR public.is_ssp_authority()
      OR EXISTS (
        SELECT 1
        FROM public.leave_applications la
        WHERE la.attachment_path = name
          AND (
            public.can_authority_view_leave(la.id, la.unit_id, la.current_seat_id)
            OR public.is_my_munshi_unit(la.unit_id)
          )
      )
    )
  );

NOTIFY pgrst, 'reload schema';
