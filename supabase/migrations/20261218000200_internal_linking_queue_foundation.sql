
BEGIN;

-- =========================================================
-- 1. PRIVATE SCHEMA AND ACCESS CONTROL
-- =========================================================

CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private
FROM PUBLIC, anon, authenticated, service_role;


-- =========================================================
-- 2. INTERNAL LINK JOB QUEUE
-- =========================================================

CREATE TABLE private.internal_link_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

        job_type text NOT NULL
        CHECK (job_type IN ('publication', 'incoming', 'backfill')),

    article_id uuid NOT NULL
        REFERENCES public.articles(id)
        ON DELETE CASCADE,

    target_article_id uuid
        REFERENCES public.articles(id)
        ON DELETE CASCADE,

    publication_event_id uuid,

    status text NOT NULL DEFAULT 'queued'
        CHECK (
            status IN (
                'queued',
                'running',
                'completed',
                'failed',
                'cancelled'
            )
        ),

    max_attempts integer NOT NULL DEFAULT 5
        CHECK (max_attempts BETWEEN 1 AND 20),

    attempts integer NOT NULL DEFAULT 0
        CHECK (attempts >= 0),

    run_after timestamptz NOT NULL DEFAULT now(),

    locked_at timestamptz,
    locked_by text,
    lock_token uuid,
    lease_expires_at timestamptz,

    error_message text,

    metadata jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(metadata) = 'object'),

    idempotency_key text NOT NULL UNIQUE,

    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    started_at timestamptz,

    CONSTRAINT internal_link_jobs_attempt_limit
        CHECK (attempts <= max_attempts),

    CONSTRAINT internal_link_jobs_completion_consistency
        CHECK (
            (
                status = 'completed'
                AND completed_at IS NOT NULL
                AND locked_at IS NULL
                AND locked_by IS NULL
                AND lock_token IS NULL
                AND lease_expires_at IS NULL
            )
            OR
            (
                status <> 'completed'
                AND completed_at IS NULL
            )
        ),

        CONSTRAINT internal_link_jobs_event_consistency
        CHECK (
            (
                job_type = 'publication'
                AND publication_event_id IS NOT NULL
                AND target_article_id IS NULL
            )
            OR
            (
                job_type = 'incoming'
                AND publication_event_id IS NOT NULL
                AND target_article_id IS NOT NULL
                AND article_id <> target_article_id
            )
            OR
            (
                job_type = 'backfill'
                AND publication_event_id IS NULL
                AND target_article_id IS NULL
            )
        ),

    
    CONSTRAINT internal_link_jobs_lock_consistency
        CHECK (
            (
                status = 'running'
                AND locked_at IS NOT NULL
                AND locked_by IS NOT NULL
                AND lock_token IS NOT NULL
                AND lease_expires_at IS NOT NULL
                AND lease_expires_at > locked_at
            )
            OR
            (
                status <> 'running'
                AND locked_at IS NULL
                AND locked_by IS NULL
                AND lock_token IS NULL
                AND lease_expires_at IS NULL
            )
        ),

    CONSTRAINT internal_link_jobs_running_consistency
        CHECK (
            status <> 'running'
            OR started_at IS NOT NULL
        )
);

CREATE INDEX internal_link_jobs_ready_idx
ON private.internal_link_jobs (run_after, created_at)
WHERE status = 'queued';

CREATE INDEX internal_link_jobs_article_idx
ON private.internal_link_jobs (article_id, created_at DESC);

CREATE INDEX internal_link_jobs_target_article_idx
ON private.internal_link_jobs (target_article_id, created_at DESC)
WHERE target_article_id IS NOT NULL;

CREATE UNIQUE INDEX internal_link_jobs_publication_event_idx
ON private.internal_link_jobs (publication_event_id, job_type, article_id)
WHERE publication_event_id IS NOT NULL;

CREATE UNIQUE INDEX internal_link_jobs_backfill_article_idx
ON private.internal_link_jobs (article_id)
WHERE job_type = 'backfill'
  AND status IN ('queued', 'running');

CREATE INDEX internal_link_jobs_expired_lease_idx
ON private.internal_link_jobs (lease_expires_at)
WHERE status = 'running';


-- =========================================================
-- 3. INTERNAL LINK PROPOSALS
-- =========================================================

CREATE TABLE private.internal_link_proposals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    job_id uuid
        REFERENCES private.internal_link_jobs(id)
        ON DELETE SET NULL,

    source_article_id uuid NOT NULL
        REFERENCES public.articles(id)
        ON DELETE CASCADE,

    target_article_id uuid NOT NULL
        REFERENCES public.articles(id)
        ON DELETE CASCADE,

    source_block_id text NOT NULL
        CHECK (length(source_block_id) BETWEEN 1 AND 100),

    anchor_text text NOT NULL
        CHECK (length(anchor_text) BETWEEN 1 AND 500),

    anchor_start integer NOT NULL
        CHECK (anchor_start >= 0),

    anchor_end integer NOT NULL
        CHECK (anchor_end > anchor_start),

    source_block_hash text NOT NULL,

    applied_block_hash text,

    applied_original_block jsonb,

    applied_anchor_start integer
        CHECK (
            applied_anchor_start IS NULL
            OR applied_anchor_start >= 0
        ),

    applied_anchor_end integer
        CHECK (
            applied_anchor_end IS NULL
            OR applied_anchor_end > applied_anchor_start
        ),

    target_href text NOT NULL
        CHECK (
            target_href LIKE '/articles/%'
            AND target_href NOT LIKE '//%'
            AND position('?' IN target_href) = 0
            AND position('#' IN target_href) = 0
        ),

    rationale text NOT NULL
        CHECK (length(rationale) BETWEEN 1 AND 2000),

    confidence numeric(5,4) NOT NULL
        CHECK (confidence BETWEEN 0 AND 1),

    source_content_hash text NOT NULL,

    status text NOT NULL DEFAULT 'proposed'
        CHECK (
            status IN (
                'proposed',
                'approved',
                'applied',
                'rejected',
                'skipped',
                'rolled_back'
            )
        ),

    applied_at timestamptz,
    rolled_back_at timestamptz,

    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT internal_link_proposals_no_self_link
        CHECK (source_article_id <> target_article_id),

    CONSTRAINT internal_link_proposals_anchor_consistency
        CHECK (
            anchor_start >= 0
            AND anchor_end > anchor_start
        ),

        CONSTRAINT internal_link_proposals_application_consistency
        CHECK (
            (
                status IN ('applied', 'rolled_back')
                AND applied_at IS NOT NULL
                AND applied_block_hash IS NOT NULL
                AND applied_original_block IS NOT NULL
                AND jsonb_typeof(applied_original_block) = 'object'
                AND applied_anchor_start IS NOT NULL
                AND applied_anchor_end IS NOT NULL
                AND (
                    (
                        status = 'applied'
                        AND rolled_back_at IS NULL
                    )
                    OR
                    (
                        status = 'rolled_back'
                        AND rolled_back_at IS NOT NULL
                    )
                )
            )
            OR
            (
                status NOT IN ('applied', 'rolled_back')
                AND applied_at IS NULL
                AND applied_block_hash IS NULL
                AND applied_original_block IS NULL
                AND applied_anchor_start IS NULL
                AND applied_anchor_end IS NULL
                AND rolled_back_at IS NULL
            )
        )
);

CREATE UNIQUE INDEX internal_link_proposals_active_pair_idx
ON private.internal_link_proposals (
    source_article_id,
    target_article_id
)
WHERE status IN ('proposed', 'approved', 'applied');

CREATE INDEX internal_link_proposals_review_idx
ON private.internal_link_proposals (created_at DESC)
WHERE status IN ('proposed', 'approved');

CREATE INDEX internal_link_proposals_job_idx
ON private.internal_link_proposals (job_id);

CREATE INDEX internal_link_proposals_source_idx
ON private.internal_link_proposals (source_article_id, status);

CREATE INDEX internal_link_proposals_target_idx
ON private.internal_link_proposals (target_article_id, status);


-- =========================================================
-- 4. INTERNAL LINK AUDIT EVENTS
-- =========================================================

CREATE TABLE private.internal_link_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    job_id uuid
        REFERENCES private.internal_link_jobs(id)
        ON DELETE SET NULL,

    proposal_id uuid
        REFERENCES private.internal_link_proposals(id)
        ON DELETE SET NULL,

    event_type text NOT NULL
        CHECK (
            event_type IN (
                'job_created',
                'job_started',
                'job_retried',
                'job_completed',
                'job_failed',
                'job_lease_renewed',
                'proposal_created',
                'proposal_approved',
                'proposal_rejected',
                'link_applied',
                'link_skipped',
                'link_rolled_back'
            )
        ),

    details jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(details) = 'object'),

    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX internal_link_events_job_idx
ON private.internal_link_events (job_id, created_at DESC);

CREATE INDEX internal_link_events_proposal_idx
ON private.internal_link_events (proposal_id, created_at DESC);


-- =========================================================
-- 5. RESTRICT DIRECT TABLE ACCESS
-- =========================================================

REVOKE ALL ON TABLE
    private.internal_link_jobs,
    private.internal_link_proposals,
    private.internal_link_events
FROM PUBLIC, anon, authenticated, service_role;


-- =========================================================
-- 6. PUBLICATION EVENT ENQUEUE FUNCTION
-- =========================================================

CREATE OR REPLACE FUNCTION public.enqueue_internal_link_job()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    event_key text;
    inserted_job_id uuid;
    publication_event uuid;
BEGIN
    IF NEW.status IS DISTINCT FROM 'published'
       OR NEW.published_at IS NULL
       OR NEW.no_index IS TRUE THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        publication_event := gen_random_uuid();

    ELSIF OLD.status IS DISTINCT FROM 'published'
       OR (
           OLD.no_index IS TRUE
           AND NEW.no_index IS DISTINCT FROM TRUE
       ) THEN
        publication_event := gen_random_uuid();

    ELSE
        RETURN NEW;
    END IF;

    event_key :=
        'publication:' || NEW.id::text || ':' ||
        publication_event::text;

    INSERT INTO private.internal_link_jobs (
        job_type,
        article_id,
        publication_event_id,
        idempotency_key,
        run_after,
        metadata
    )
    VALUES (
        'publication',
        NEW.id,
        publication_event,
        event_key,
        GREATEST(NOW(), NEW.published_at),
        jsonb_build_object(
            'trigger', TG_NAME,
            'article_slug', NEW.slug
        )
    )
    ON CONFLICT (idempotency_key)
    DO NOTHING
    RETURNING id INTO inserted_job_id;

    IF inserted_job_id IS NOT NULL THEN
        INSERT INTO private.internal_link_events (
            job_id,
            event_type,
            details
        )
        VALUES (
            inserted_job_id,
            'job_created',
            jsonb_build_object(
                'article_id', NEW.id,
                'article_slug', NEW.slug,
                'publication_event_id', publication_event
            )
        );
    END IF;

    RETURN NEW;
END;
$function$;

ALTER FUNCTION public.enqueue_internal_link_job()
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.enqueue_internal_link_job()
FROM PUBLIC, anon, authenticated, service_role;


-- =========================================================
-- 7. ARTICLE PUBLICATION TRIGGER
-- =========================================================

DROP TRIGGER IF EXISTS articles_enqueue_internal_link_job
ON public.articles;

CREATE TRIGGER articles_enqueue_internal_link_job
AFTER INSERT OR UPDATE OF status, no_index
ON public.articles
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_internal_link_job();

COMMIT;
