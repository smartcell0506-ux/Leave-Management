-- =============================================================================
-- Migration: Scale Cooldown Locks & Legacy Auth RPC Lockout
-- =============================================================================
-- 1. Add 2-minute transaction advisory-lock cooldown to client invocations of
--    expire_unactioned_leaves() and flag_overstay_leaves() so high-concurrency
--    page loads do not contend on full-table FOR UPDATE scans.
--    Cron / service_role / postgres invocations always run immediately.
-- 2. Revoke unauthenticated anon/authenticated EXECUTE on legacy login lookup
--    RPCs (get_login_by_identifier, get_login_email_by_pno) now handled via
--    POST /api/auth/login.
-- =============================================================================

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
BEGIN
  IF current_user NOT IN ('postgres', 'service_role') THEN
    IF public.get_my_role() NOT IN ('SUPER_ADMIN', 'AUTHORITY', 'MUNSHI', 'APPLICANT') THEN
      RAISE EXCEPTION 'Forbidden';
    END IF;

    -- Skip immediately if another session is currently running expiry or ran within 2 minutes
    IF NOT pg_try_advisory_xact_lock(9041201) THEN
      RETURN 0;
    END IF;

    SELECT updated_at
    INTO v_last_sync
    FROM public.system_settings
    WHERE key = '_last_expire_sync_at';

    IF v_last_sync IS NOT NULL AND now() - v_last_sync < interval '2 minutes' THEN
      RETURN 0;
    END IF;
  END IF;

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

  PERFORM set_config('app.bypass_leave_update_guard', 'true', true);

  FOR v_app IN
    SELECT *
    FROM public.leave_applications
    WHERE (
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

    -- Skip immediately if another session is currently running overstay check or ran within 2 minutes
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

-- Revoke unauthenticated anon access to legacy login lookup RPCs
REVOKE ALL ON FUNCTION public.get_login_by_identifier(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_login_by_identifier(text) TO service_role;

REVOKE ALL ON FUNCTION public.get_login_email_by_pno(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_login_email_by_pno(text) TO service_role;

NOTIFY pgrst, 'reload schema';
