BEGIN;

CREATE OR REPLACE FUNCTION public.retry_failed_internal_link_publication_job(
    p_job_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_job private.internal_link_jobs%ROWTYPE;
    v_now TIMESTAMPTZ := pg_catalog.clock_timestamp();
BEGIN
    -----------------------------------------------------
    -- Authorization
    -----------------------------------------------------

    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    IF p_job_id IS NULL THEN
        RAISE EXCEPTION 'A job ID is required.';
    END IF;

    -----------------------------------------------------
    -- Lock and validate the failed publication job
    -----------------------------------------------------

    SELECT j.*
    INTO v_job
    FROM private.internal_link_jobs AS j
    WHERE j.id = p_job_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The internal-link job does not exist.';
    END IF;

    IF v_job.job_type <> 'publication' THEN
        RAISE EXCEPTION 'Only publication jobs can be retried by this function.';
    END IF;

    IF v_job.status <> 'failed' THEN
        RAISE EXCEPTION 'Only failed jobs can be retried.';
    END IF;

    IF v_job.attempts >= v_job.max_attempts THEN
        RAISE EXCEPTION 'The job has exhausted its maximum attempts.';
    END IF;

    -----------------------------------------------------
    -- Confirm the source article is still eligible
    -----------------------------------------------------

    IF NOT EXISTS (
        SELECT 1
        FROM public.articles AS a
        WHERE a.id = v_job.article_id
          AND a.status = 'published'
          AND a.no_index IS FALSE
          AND a.published_at IS NOT NULL
          AND a.published_at <= v_now
    ) THEN
        RAISE EXCEPTION
            'The source article does not exist or is not eligible for internal linking.';
    END IF;

    -----------------------------------------------------
    -- Requeue the existing job
    -----------------------------------------------------

    UPDATE private.internal_link_jobs
    SET
        status = 'queued',
        run_after = v_now,
        locked_at = NULL,
        locked_by = NULL,
        lock_token = NULL,
        lease_expires_at = NULL,
        error_message = NULL,
        completed_at = NULL,
        updated_at = v_now
    WHERE id = v_job.id;

    -----------------------------------------------------
    -- Record the administrative retry
    -----------------------------------------------------

    INSERT INTO private.internal_link_events (
        job_id,
        event_type,
        details
    )
    VALUES (
        v_job.id,
        'job_retried',
        pg_catalog.jsonb_build_object(
            'source', 'manual_recovery',
            'previous_status', v_job.status,
            'previous_attempts', v_job.attempts,
            'max_attempts', v_job.max_attempts,
            'previous_error_message', v_job.error_message,
            'reason', 'Retry after Gemini proposal schema validation fix'
        )
    );

    RETURN pg_catalog.jsonb_build_object(
        'success', TRUE,
        'job_id', v_job.id,
        'job_type', v_job.job_type,
        'status', 'queued',
        'attempts', v_job.attempts,
        'max_attempts', v_job.max_attempts,
        'run_after', v_now
    );
END;
$function$;

ALTER FUNCTION public.retry_failed_internal_link_publication_job(UUID)
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.retry_failed_internal_link_publication_job(UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.retry_failed_internal_link_publication_job(UUID)
TO service_role;

COMMIT;