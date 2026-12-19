BEGIN;

CREATE OR REPLACE FUNCTION public.claim_internal_link_jobs(
    p_worker_id TEXT,
    p_limit INTEGER DEFAULT 5,
    p_lease_seconds INTEGER DEFAULT 300
)
RETURNS TABLE (
    job_id UUID,
    job_type TEXT,
    article_id UUID,
    target_article_id UUID,
    publication_event_id UUID,
    attempt_count INTEGER,
    max_attempts INTEGER,
    metadata JSONB,
    lock_token UUID,
    lease_expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_failed_count INTEGER := 0;
BEGIN
    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    IF p_worker_id IS NULL
       OR btrim(p_worker_id) = ''
       OR length(btrim(p_worker_id)) > 100 THEN
        RAISE EXCEPTION 'A valid worker ID is required.';
    END IF;

    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN
        RAISE EXCEPTION 'Claim limit must be between 1 and 20.';
    END IF;

    IF p_lease_seconds IS NULL
       OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
        RAISE EXCEPTION 'Lease duration must be between 30 and 900 seconds.';
    END IF;

    -- Mark expired jobs that have exhausted their attempts as failed.
    WITH expired AS (
        SELECT j.id
        FROM private.internal_link_jobs AS j
        WHERE j.status = 'running'
          AND j.lease_expires_at <= v_now
          AND j.attempts >= j.max_attempts
        ORDER BY j.lease_expires_at
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    ),
    failed AS (
        UPDATE private.internal_link_jobs AS j
        SET
            status = 'failed',
            error_message = 'Worker lease expired after maximum attempts.',
            locked_at = NULL,
            locked_by = NULL,
            lock_token = NULL,
            lease_expires_at = NULL,
            updated_at = v_now
        FROM expired AS e
        WHERE j.id = e.id
        RETURNING j.id, j.attempts
    ),
    logged AS (
        INSERT INTO private.internal_link_events AS inserted_event (
            job_id,
            event_type,
            details
        )
        SELECT
            f.id,
            'job_failed',
            jsonb_build_object(
                'reason', 'lease_expired_max_attempts',
                'attempts', f.attempts
            )
        FROM failed AS f
        RETURNING inserted_event.id
    )
    SELECT count(*)
    INTO v_failed_count
    FROM logged;

    -- Claim due jobs and expired jobs that can still retry.
    RETURN QUERY
    WITH candidates AS MATERIALIZED (
        SELECT j.id
        FROM private.internal_link_jobs AS j
        WHERE (
            j.status = 'queued'
            AND j.run_after <= v_now
            AND j.attempts < j.max_attempts
        )
        OR (
            j.status = 'running'
            AND j.lease_expires_at <= v_now
            AND j.attempts < j.max_attempts
        )
        ORDER BY
            CASE WHEN j.status = 'queued' THEN 0 ELSE 1 END,
            j.run_after,
            j.created_at
        FOR UPDATE SKIP LOCKED
        LIMIT p_limit
    ),
    claimed AS (
        UPDATE private.internal_link_jobs AS j
        SET
            status = 'running',
            attempts = j.attempts + 1,
            locked_at = v_now,
            locked_by = btrim(p_worker_id),
            lock_token = gen_random_uuid(),
            lease_expires_at =
                v_now + make_interval(secs => p_lease_seconds),
            started_at = COALESCE(j.started_at, v_now),
            error_message = NULL,
            updated_at = v_now
        FROM candidates AS c
        WHERE j.id = c.id
        RETURNING
            j.id,
            j.job_type,
            j.article_id,
            j.target_article_id,
            j.publication_event_id,
            j.attempts,
            j.max_attempts,
            j.metadata,
            j.lock_token,
            j.lease_expires_at,
            j.locked_by
    ),
    logged AS (
        INSERT INTO private.internal_link_events AS inserted_event (
            job_id,
            event_type,
            details
        )
        SELECT
            c.id,
            'job_started',
            jsonb_build_object(
                'worker_id', c.locked_by,
                'attempt', c.attempts,
                'lease_expires_at', c.lease_expires_at
            )
        FROM claimed AS c
        RETURNING inserted_event.job_id
    )
    SELECT
        c.id,
        c.job_type,
        c.article_id,
        c.target_article_id,
        c.publication_event_id,
        c.attempts,
        c.max_attempts,
        c.metadata,
        c.lock_token,
        c.lease_expires_at
    FROM claimed AS c
    INNER JOIN logged AS l ON l.job_id = c.id;

END;
$function$;

ALTER FUNCTION public.claim_internal_link_jobs(TEXT, INTEGER, INTEGER)
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    public.claim_internal_link_jobs(TEXT, INTEGER, INTEGER)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.claim_internal_link_jobs(TEXT, INTEGER, INTEGER)
TO service_role;

COMMIT;