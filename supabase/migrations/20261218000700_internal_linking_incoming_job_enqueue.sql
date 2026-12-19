
BEGIN;

CREATE OR REPLACE FUNCTION public.enqueue_internal_link_incoming_jobs(
    p_publication_job_id UUID,
    p_lock_token UUID,
    p_worker_id TEXT,
    p_source_article_ids UUID[]
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_publication_job private.internal_link_jobs%ROWTYPE;
    v_target public.articles%ROWTYPE;
    v_source_count INTEGER;
    v_inserted_count INTEGER := 0;
BEGIN
    -- 1. Service-role authorization.
    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    -- 2. Validate arguments.
    IF p_publication_job_id IS NULL
       OR p_lock_token IS NULL THEN
        RAISE EXCEPTION 'Publication job identifiers are required.';
    END IF;

    IF p_worker_id IS NULL
       OR btrim(p_worker_id) = ''
       OR length(btrim(p_worker_id)) > 100 THEN
        RAISE EXCEPTION 'A valid worker ID is required.';
    END IF;

    IF p_source_article_ids IS NULL
       OR cardinality(p_source_article_ids) > 50 THEN
        RAISE EXCEPTION
            'A source list containing between zero and 50 articles is required.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM unnest(p_source_article_ids) AS item(article_id)
        WHERE item.article_id IS NULL
    ) THEN
        RAISE EXCEPTION 'Source article IDs cannot contain NULL values.';
    END IF;

    IF (
        SELECT count(DISTINCT item.article_id)
        FROM unnest(p_source_article_ids) AS item(article_id)
    ) <> cardinality(p_source_article_ids) THEN
        RAISE EXCEPTION 'Duplicate source article IDs are not allowed.';
    END IF;

    -- 3. Lock and validate the publication job.
    SELECT *
    INTO v_publication_job
    FROM private.internal_link_jobs
    WHERE id = p_publication_job_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_publication_job.job_type <> 'publication'
       OR v_publication_job.status <> 'running'
       OR v_publication_job.lock_token IS DISTINCT FROM p_lock_token
       OR v_publication_job.locked_by IS DISTINCT FROM btrim(p_worker_id)
       OR v_publication_job.lease_expires_at <= clock_timestamp()
       OR v_publication_job.lease_expires_at IS NULL
       OR v_publication_job.publication_event_id IS NULL THEN
        RAISE EXCEPTION
            'The publication job lease is invalid or expired.';
    END IF;

    -- 4. Validate the newly published destination article.
    SELECT *
        INTO v_target
        FROM public.articles
        WHERE id = v_publication_job.article_id
        AND status = 'published'
        AND no_index IS FALSE
        AND published_at IS NOT NULL
        AND published_at <= clock_timestamp()
        FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The publication target is no longer eligible.';
    END IF;

    -- 5. Validate and lock every shortlisted existing source.

    WITH eligible_sources AS (
        SELECT article.id
        FROM public.articles AS article
        WHERE article.id = ANY(p_source_article_ids)
          AND article.id <> v_target.id
          AND article.status = 'published'
          AND article.no_index IS FALSE
          AND article.published_at IS NOT NULL
          AND article.published_at <= clock_timestamp()
        FOR SHARE
    )
    SELECT count(*)::INTEGER
    INTO v_source_count
    FROM eligible_sources;

    IF v_source_count <> cardinality(p_source_article_ids) THEN
        RAISE EXCEPTION
            'One or more incoming source articles are missing or ineligible.';
    END IF;

    -- 6. Enqueue using the original publication event ID.
    WITH inserted_jobs AS (
        INSERT INTO private.internal_link_jobs (
            job_type,
            article_id,
            target_article_id,
            publication_event_id,
            idempotency_key,
            run_after,
            metadata
        )
        SELECT
            'incoming',
            source.article_id,
            v_target.id,
            v_publication_job.publication_event_id,
            'incoming:'
                || v_publication_job.publication_event_id::text
                || ':'
                || source.article_id::text,
            clock_timestamp(),
            jsonb_build_object(
                'trigger', 'publication_worker',
                'target_article_id', v_target.id,
                'target_article_slug', v_target.slug,
                'publication_job_id', p_publication_job_id
            )
        FROM unnest(p_source_article_ids) AS source(article_id)
        ON CONFLICT (
            publication_event_id,
            job_type,
            article_id
        )
        WHERE publication_event_id IS NOT NULL
        DO NOTHING
        RETURNING id, article_id
    ),
    inserted_events AS (
        INSERT INTO private.internal_link_events (
            job_id,
            event_type,
            details
        )
        SELECT
            inserted_jobs.id,
            'job_created',
            jsonb_build_object(
                'job_type', 'incoming',
                'source_article_id', inserted_jobs.article_id,
                'target_article_id', v_target.id,
                'publication_event_id',
                    v_publication_job.publication_event_id
            )
        FROM inserted_jobs
        RETURNING job_id
    )
    SELECT count(*)::INTEGER
    INTO v_inserted_count
    FROM inserted_events;

    RETURN v_inserted_count;
END;
$function$;

ALTER FUNCTION public.enqueue_internal_link_incoming_jobs(
    UUID,
    UUID,
    TEXT,
    UUID[]
)
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.enqueue_internal_link_incoming_jobs(
    UUID,
    UUID,
    TEXT,
    UUID[]
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.enqueue_internal_link_incoming_jobs(
    UUID,
    UUID,
    TEXT,
    UUID[]
)
TO service_role;

COMMIT;
