
BEGIN;

-- =========================================================
-- 1. ATOMIC JOB CLAIMING
-- =========================================================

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

    -- Expired jobs that have exhausted their attempts
    -- must become permanently failed.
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
        INSERT INTO private.internal_link_events (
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
        RETURNING id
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
        INSERT INTO private.internal_link_events (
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
        RETURNING job_id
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


-- =========================================================
-- 2. COMPLETE A CLAIMED JOB
-- =========================================================

CREATE OR REPLACE FUNCTION public.complete_internal_link_job(
    p_job_id UUID,
    p_lock_token UUID,
    p_worker_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_job_id UUID;
    v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    IF p_job_id IS NULL
       OR p_lock_token IS NULL
       OR p_worker_id IS NULL
       OR length(btrim(p_worker_id)) > 100
       OR btrim(p_worker_id) = '' THEN
        RAISE EXCEPTION 'Job ID, lock token and worker ID are required.';
    END IF;

    UPDATE private.internal_link_jobs AS j
    SET
        status = 'completed',
        completed_at = v_now,
        locked_at = NULL,
        locked_by = NULL,
        lock_token = NULL,
        lease_expires_at = NULL,
        error_message = NULL,
        updated_at = v_now
    WHERE j.id = p_job_id
      AND j.status = 'running'
      AND j.lock_token = p_lock_token
      AND j.locked_by = btrim(p_worker_id)
      AND j.lease_expires_at > v_now
    RETURNING j.id INTO v_job_id;

    IF v_job_id IS NULL THEN
        RAISE EXCEPTION
            'Job lease is invalid, expired, or no longer owned by this worker.';
    END IF;

    INSERT INTO private.internal_link_events (
        job_id,
        event_type,
        details
    )
    VALUES (
        v_job_id,
        'job_completed',
        jsonb_build_object('worker_id', btrim(p_worker_id))
    );

    RETURN TRUE;
END;
$function$;


-- =========================================================
-- 3. RETRY A CLAIMED JOB WITH BOUNDED BACKOFF
-- =========================================================

CREATE OR REPLACE FUNCTION public.retry_internal_link_job(
    p_job_id UUID,
    p_lock_token UUID,
    p_worker_id TEXT,
    p_error_message TEXT
)
RETURNS TABLE (
    job_status TEXT,
    next_run_after TIMESTAMPTZ,
    attempt_count INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_status TEXT;
    v_run_after TIMESTAMPTZ;
    v_attempts INTEGER;
    v_max_attempts INTEGER;
    v_error TEXT;
BEGIN
    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    IF p_job_id IS NULL
       OR p_lock_token IS NULL
       OR p_worker_id IS NULL
      OR length(btrim(p_worker_id)) > 100
       OR btrim(p_worker_id) = '' THEN
        RAISE EXCEPTION 'Job ID, lock token and worker ID are required.';
    END IF;

    v_error := left(
        COALESCE(NULLIF(btrim(p_error_message), ''), 'Unspecified worker error.'),
        2000
    );

    UPDATE private.internal_link_jobs AS j
    SET
        status = CASE
            WHEN j.attempts >= j.max_attempts THEN 'failed'
            ELSE 'queued'
        END,
        run_after = CASE
            WHEN j.attempts >= j.max_attempts THEN j.run_after
            ELSE v_now + make_interval(
                secs => LEAST(
                    3600,
                    (15 * power(2::numeric, GREATEST(j.attempts - 1, 0)))::integer
                )
            )
        END,
        error_message = v_error,
        completed_at = NULL,
        locked_at = NULL,
        locked_by = NULL,
        lock_token = NULL,
        lease_expires_at = NULL,
        updated_at = v_now
    WHERE j.id = p_job_id
      AND j.status = 'running'
      AND j.lock_token = p_lock_token
      AND j.locked_by = btrim(p_worker_id)
      AND j.lease_expires_at > v_now
    RETURNING
        j.status,
        j.run_after,
        j.attempts,
        j.max_attempts
    INTO
        v_status,
        v_run_after,
        v_attempts,
        v_max_attempts;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Job lease is invalid, expired, or no longer owned by this worker.';
    END IF;

    INSERT INTO private.internal_link_events (
        job_id,
        event_type,
        details
    )
    VALUES (
        p_job_id,
        CASE WHEN v_status = 'failed'
            THEN 'job_failed'
            ELSE 'job_retried'
        END,
        jsonb_build_object(
            'worker_id', btrim(p_worker_id),
            'attempt', v_attempts,
            'max_attempts', v_max_attempts,
            'error', v_error,
            'next_run_after', CASE
                WHEN v_status = 'queued' THEN v_run_after
                ELSE NULL
            END
        )
    );

    RETURN QUERY
    SELECT v_status, v_run_after, v_attempts;
END;
$function$;


-- =========================================================
-- 4. PERMANENTLY FAIL A CLAIMED JOB
-- =========================================================

CREATE OR REPLACE FUNCTION public.fail_internal_link_job(
    p_job_id UUID,
    p_lock_token UUID,
    p_worker_id TEXT,
    p_error_message TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_job_id UUID;
    v_attempts INTEGER;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_error TEXT;
BEGIN
    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    IF p_job_id IS NULL
       OR p_lock_token IS NULL
       OR p_worker_id IS NULL
       OR length(btrim(p_worker_id)) > 100
       OR btrim(p_worker_id) = '' THEN
        RAISE EXCEPTION 'Job ID, lock token and worker ID are required.';
    END IF;

    v_error := left(
        COALESCE(NULLIF(btrim(p_error_message), ''), 'Permanent worker failure.'),
        2000
    );

    UPDATE private.internal_link_jobs AS j
    SET
        status = 'failed',
        error_message = v_error,
        completed_at = NULL,
        locked_at = NULL,
        locked_by = NULL,
        lock_token = NULL,
        lease_expires_at = NULL,
        updated_at = v_now
    WHERE j.id = p_job_id
      AND j.status = 'running'
      AND j.lock_token = p_lock_token
      AND j.locked_by = btrim(p_worker_id)
      AND j.lease_expires_at > v_now
    RETURNING j.id, j.attempts
    INTO v_job_id, v_attempts;

    IF v_job_id IS NULL THEN
        RAISE EXCEPTION
            'Job lease is invalid, expired, or no longer owned by this worker.';
    END IF;

    INSERT INTO private.internal_link_events (
        job_id,
        event_type,
        details
    )
    VALUES (
        v_job_id,
        'job_failed',
        jsonb_build_object(
            'worker_id', btrim(p_worker_id),
            'attempt', v_attempts,
            'error', v_error,
            'permanent', TRUE
        )
    );

    RETURN TRUE;
END;
$function$;


-- =========================================================
-- 5. RENEW A CLAIMED JOB LEASE
-- =========================================================

CREATE OR REPLACE FUNCTION public.renew_internal_link_job_lease(
    p_job_id UUID,
    p_lock_token UUID,
    p_worker_id TEXT,
    p_lease_seconds INTEGER DEFAULT 300
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_lease_expires_at TIMESTAMPTZ;
BEGIN
    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    IF p_job_id IS NULL
       OR p_lock_token IS NULL
       OR p_worker_id IS NULL
       OR btrim(p_worker_id) = ''
       OR length(btrim(p_worker_id)) > 100 THEN
        RAISE EXCEPTION 'Job ID, lock token and valid worker ID are required.';
    END IF;

    IF p_lease_seconds IS NULL
       OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
        RAISE EXCEPTION 'Lease duration must be between 30 and 900 seconds.';
    END IF;

    UPDATE private.internal_link_jobs AS j
    SET
        lease_expires_at =
            v_now + make_interval(secs => p_lease_seconds),
        updated_at = v_now
    WHERE j.id = p_job_id
      AND j.status = 'running'
      AND j.lock_token = p_lock_token
      AND j.locked_by = btrim(p_worker_id)
      AND j.lease_expires_at > v_now
    RETURNING j.lease_expires_at
    INTO v_lease_expires_at;

    IF v_lease_expires_at IS NULL THEN
        RAISE EXCEPTION
            'Job lease is invalid, expired, or no longer owned by this worker.';
    END IF;

    INSERT INTO private.internal_link_events (
        job_id,
        event_type,
        details
    )
    VALUES (
        p_job_id,
        'job_lease_renewed',
        jsonb_build_object(
            'worker_id', btrim(p_worker_id),
            'lease_expires_at', v_lease_expires_at
        )
    );

    RETURN v_lease_expires_at;
END;
$function$;


-- =========================================================
-- 5. FUNCTION OWNERSHIP AND EXECUTION PRIVILEGES
-- =========================================================

ALTER FUNCTION public.claim_internal_link_jobs(TEXT, INTEGER, INTEGER)
OWNER TO postgres;

ALTER FUNCTION public.renew_internal_link_job_lease(UUID, UUID, TEXT, INTEGER)
OWNER TO postgres;

ALTER FUNCTION public.complete_internal_link_job(UUID, UUID, TEXT)
OWNER TO postgres;

ALTER FUNCTION public.retry_internal_link_job(UUID, UUID, TEXT, TEXT)
OWNER TO postgres;

ALTER FUNCTION public.fail_internal_link_job(UUID, UUID, TEXT, TEXT)
OWNER TO postgres;


REVOKE ALL ON FUNCTION
    public.claim_internal_link_jobs(TEXT, INTEGER, INTEGER),
    public.complete_internal_link_job(UUID, UUID, TEXT),
    public.retry_internal_link_job(UUID, UUID, TEXT, TEXT),
    public.fail_internal_link_job(UUID, UUID, TEXT, TEXT),
    public.renew_internal_link_job_lease(UUID, UUID, TEXT, INTEGER)
FROM PUBLIC, anon, authenticated, service_role;


GRANT EXECUTE ON FUNCTION
    public.claim_internal_link_jobs(TEXT, INTEGER, INTEGER),
    public.complete_internal_link_job(UUID, UUID, TEXT),
    public.retry_internal_link_job(UUID, UUID, TEXT, TEXT),
    public.fail_internal_link_job(UUID, UUID, TEXT, TEXT),
    public.renew_internal_link_job_lease(UUID, UUID, TEXT, INTEGER)
TO service_role;

COMMIT;
