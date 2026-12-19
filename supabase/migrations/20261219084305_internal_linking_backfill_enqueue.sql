BEGIN;

CREATE OR REPLACE FUNCTION public.enqueue_internal_link_backfill_jobs(
    p_article_ids UUID[],
    p_batch_id TEXT,
    p_dry_run BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_article_count INTEGER;
    v_eligible_count INTEGER;
    v_existing_count INTEGER;
    v_inserted_count INTEGER := 0;
    v_batch_id TEXT;
BEGIN
    -- 1. Validate request parameters.
    IF p_article_ids IS NULL
       OR cardinality(p_article_ids) < 1
       OR cardinality(p_article_ids) > 100
       OR array_ndims(p_article_ids) <> 1 THEN
        RAISE EXCEPTION
            'Backfill batches must contain between 1 and 100 article IDs.';
    END IF;

    IF array_position(p_article_ids, NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'Article IDs cannot contain NULL values.';
    END IF;

    SELECT count(DISTINCT article_id)::INTEGER
    INTO v_article_count
    FROM unnest(p_article_ids) AS supplied(article_id);

    IF v_article_count <> cardinality(p_article_ids) THEN
        RAISE EXCEPTION 'Duplicate article IDs are not allowed.';
    END IF;

    v_batch_id := btrim(COALESCE(p_batch_id, ''));

    IF v_batch_id = ''
       OR length(v_batch_id) > 100
       OR v_batch_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]*$' THEN
        RAISE EXCEPTION 'Invalid backfill batch ID.';
    END IF;

    IF p_dry_run IS NULL THEN
        RAISE EXCEPTION 'Dry-run flag cannot be NULL.';
    END IF;

    -- 2. Lock the requested articles in deterministic order.
    -- This prevents their publication eligibility changing
    -- while the batch is being validated and enqueued.
    PERFORM a.id
    FROM public.articles AS a
    WHERE a.id = ANY(p_article_ids)
    ORDER BY a.id
    FOR SHARE;

    -- 3. Require every requested article to be eligible.
    SELECT count(*)::INTEGER
    INTO v_eligible_count
    FROM public.articles AS a
    WHERE a.id = ANY(p_article_ids)
      AND a.status = 'published'
      AND a.published_at IS NOT NULL
      AND a.published_at <= clock_timestamp()
      AND a.no_index IS FALSE;

    IF v_eligible_count <> v_article_count THEN
        RAISE EXCEPTION
            'Backfill batch rejected: one or more articles are missing or ineligible. Eligible: %, submitted: %.',
            v_eligible_count,
            v_article_count;
    END IF;

    -- 4. Count jobs already created using permanent per-article keys.
    SELECT count(*)::INTEGER
    INTO v_existing_count
    FROM private.internal_link_jobs AS j
    WHERE j.idempotency_key = ANY(
        ARRAY(
            SELECT 'backfill:' || supplied.article_id::TEXT
            FROM unnest(p_article_ids) AS supplied(article_id)
        )
    );

    -- 5. Dry-run returns the preview without inserting jobs.
    IF p_dry_run THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'dry_run', TRUE,
            'batch_id', v_batch_id,
            'submitted_count', v_article_count,
            'eligible_count', v_eligible_count,
            'already_enqueued_count', v_existing_count,
            'would_enqueue_count', v_article_count - v_existing_count
        );
    END IF;

    -- 6. Insert backfill jobs using permanent idempotency keys.
    WITH inserted_jobs AS (
        INSERT INTO private.internal_link_jobs (
            job_type,
            article_id,
            publication_event_id,
            target_article_id,
            idempotency_key,
            run_after,
            metadata
        )
        SELECT
            'backfill',
            a.id,
            NULL,
            NULL,
            'backfill:' || a.id::TEXT,
            clock_timestamp(),
            jsonb_build_object(
                'trigger', 'controlled_backfill',
                'batch_id', v_batch_id,
                'article_slug', a.slug
            )
        FROM public.articles AS a
        WHERE a.id = ANY(p_article_ids)
        ORDER BY a.id
        ON CONFLICT DO NOTHING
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
                'job_type', 'backfill',
                'article_id', inserted_jobs.article_id,
                'batch_id', v_batch_id
            )
        FROM inserted_jobs
        RETURNING job_id
    )
    SELECT count(*)::INTEGER
    INTO v_inserted_count
    FROM inserted_events;

    -- 7. Return actual insertion results.
    RETURN jsonb_build_object(
        'success', TRUE,
        'dry_run', FALSE,
        'batch_id', v_batch_id,
        'submitted_count', v_article_count,
        'eligible_count', v_eligible_count,
        'previously_enqueued_count', v_existing_count,
        'inserted_count', v_inserted_count,
        'skipped_count', v_article_count - v_inserted_count
    );
END;
$function$;

ALTER FUNCTION public.enqueue_internal_link_backfill_jobs(
    UUID[],
    TEXT,
    BOOLEAN
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.enqueue_internal_link_backfill_jobs(
    UUID[],
    TEXT,
    BOOLEAN
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.enqueue_internal_link_backfill_jobs(
    UUID[],
    TEXT,
    BOOLEAN
) TO service_role;

COMMIT;