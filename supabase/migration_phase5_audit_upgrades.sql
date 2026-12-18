-- =============================================================================
-- Migration: Phase 5 Audit Log Enhancements (Ayodhya Police Leave Management)
-- Safe & Idempotent: Run anytime in Supabase SQL Editor.
-- Upgrades profile & seat triggers to log exact Old -> New Unit / Seat / Rank
-- names instead of generic "Unit changed" / "Role: APPLICANT -> APPLICANT".
-- =============================================================================

CREATE OR REPLACE FUNCTION public.trg_audit_profiles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parts text[] := ARRAY[]::text[];
  v_old_unit text;
  v_new_unit text;
  v_old_seat text;
  v_new_seat text;
  v_old_rank text;
  v_new_rank text;
  v_target text;
BEGIN
  v_target := COALESCE(NEW.full_name, 'Personnel') ||
    CASE WHEN COALESCE(trim(NEW.pno_number), '') <> '' THEN ' (' || NEW.pno_number || ')' ELSE '' END;

  IF TG_OP = 'INSERT' THEN
    SELECT name_en INTO v_new_unit FROM public.units WHERE id = NEW.unit_id;
    SELECT COALESCE(code, name_en) INTO v_new_rank FROM public.ranks WHERE id = NEW.rank_id;

    v_parts := array_append(v_parts, 'Role: ' || NEW.role);
    IF v_new_rank IS NOT NULL THEN
      v_parts := array_append(v_parts, 'Rank: ' || v_new_rank);
    END IF;
    IF v_new_unit IS NOT NULL THEN
      v_parts := array_append(v_parts, 'Unit: ' || v_new_unit);
    END IF;

    PERFORM public.write_admin_audit_log(
      'USER_CREATED',
      'PROFILE',
      NEW.id::text,
      v_target,
      array_to_string(v_parts, ' | ')
    );
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      PERFORM public.write_admin_audit_log(
        CASE WHEN NEW.is_active THEN 'USER_REACTIVATED' ELSE 'USER_DEACTIVATED' END,
        'PROFILE',
        NEW.id::text,
        v_target,
        'Account status: ' ||
        CASE WHEN OLD.is_active THEN 'Active' ELSE 'Inactive' END || ' -> ' ||
        CASE WHEN NEW.is_active THEN 'Active' ELSE 'Inactive' END
      );
    ELSIF NEW.unit_id IS DISTINCT FROM OLD.unit_id
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.seat_id IS DISTINCT FROM OLD.seat_id
       OR NEW.rank_id IS DISTINCT FROM OLD.rank_id THEN

      IF NEW.role IS DISTINCT FROM OLD.role THEN
        v_parts := array_append(v_parts, 'Role: ' || OLD.role || ' -> ' || NEW.role);
      END IF;

      IF NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN
        SELECT name_en INTO v_old_unit FROM public.units WHERE id = OLD.unit_id;
        SELECT name_en INTO v_new_unit FROM public.units WHERE id = NEW.unit_id;
        v_parts := array_append(
          v_parts,
          'Unit: ' || COALESCE(v_old_unit, 'Unassigned') || ' -> ' || COALESCE(v_new_unit, 'Unassigned')
        );
      END IF;

      IF NEW.seat_id IS DISTINCT FROM OLD.seat_id THEN
        SELECT title_en INTO v_old_seat FROM public.seats WHERE id = OLD.seat_id;
        SELECT title_en INTO v_new_seat FROM public.seats WHERE id = NEW.seat_id;
        v_parts := array_append(
          v_parts,
          'Seat: ' || COALESCE(v_old_seat, 'None') || ' -> ' || COALESCE(v_new_seat, 'None')
        );
      END IF;

      IF NEW.rank_id IS DISTINCT FROM OLD.rank_id THEN
        SELECT COALESCE(code, name_en) INTO v_old_rank FROM public.ranks WHERE id = OLD.rank_id;
        SELECT COALESCE(code, name_en) INTO v_new_rank FROM public.ranks WHERE id = NEW.rank_id;
        v_parts := array_append(
          v_parts,
          'Rank: ' || COALESCE(v_old_rank, 'None') || ' -> ' || COALESCE(v_new_rank, 'None')
        );
      END IF;

      PERFORM public.write_admin_audit_log(
        'USER_UPDATED',
        'PROFILE',
        NEW.id::text,
        v_target,
        array_to_string(v_parts, ' | ')
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_audit_seats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parts text[] := ARRAY[]::text[];
  v_acting_name text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.write_admin_audit_log(
      'SEAT_CREATED',
      'SEAT',
      NEW.id::text,
      NEW.title_en || ' (' || NEW.seat_code || ')',
      'Level ' || NEW.authority_level ||
      CASE WHEN COALESCE(trim(NEW.current_officer_name), '') <> ''
        THEN ' | Officer: ' || NEW.current_officer_name
        ELSE ''
      END
    );
  ELSIF TG_OP = 'UPDATE' AND (
    NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.acting_user_id IS DISTINCT FROM OLD.acting_user_id
    OR NEW.current_officer_name IS DISTINCT FROM OLD.current_officer_name
    OR NEW.current_officer_mobile IS DISTINCT FROM OLD.current_officer_mobile
    OR NEW.cug_number IS DISTINCT FROM OLD.cug_number
  ) THEN
    IF NEW.current_officer_name IS DISTINCT FROM OLD.current_officer_name
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      v_parts := array_append(
        v_parts,
        'Officer: ' || COALESCE(NULLIF(trim(OLD.current_officer_name), ''), 'Vacant') ||
        ' -> ' || COALESCE(NULLIF(trim(NEW.current_officer_name), ''), 'Vacant')
      );
    END IF;

    IF NEW.acting_user_id IS DISTINCT FROM OLD.acting_user_id THEN
      IF NEW.acting_user_id IS NULL THEN
        v_parts := array_append(v_parts, 'Additional Charge cleared');
      ELSE
        SELECT full_name INTO v_acting_name FROM public.profiles WHERE id = NEW.acting_user_id;
        v_parts := array_append(
          v_parts,
          'Additional Charge: ' || COALESCE(v_acting_name, 'Assigned')
        );
      END IF;
    END IF;

    IF NEW.cug_number IS DISTINCT FROM OLD.cug_number THEN
      v_parts := array_append(
        v_parts,
        'CUG: ' || COALESCE(OLD.cug_number, 'None') || ' -> ' || COALESCE(NEW.cug_number, 'None')
      );
    END IF;

    IF NEW.current_officer_mobile IS DISTINCT FROM OLD.current_officer_mobile THEN
      v_parts := array_append(
        v_parts,
        'Mobile updated'
      );
    END IF;

    PERFORM public.write_admin_audit_log(
      'SEAT_UPDATED',
      'SEAT',
      NEW.id::text,
      NEW.title_en || ' (' || NEW.seat_code || ')',
      array_to_string(v_parts, ' | ')
    );
  END IF;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
