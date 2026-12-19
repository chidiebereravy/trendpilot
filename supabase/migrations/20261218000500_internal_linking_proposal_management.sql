
BEGIN;

-- =========================================================
-- 1. CREATE A PROPOSAL USING AN ACTIVE WORKER LEASE
-- =========================================================


CREATE OR REPLACE FUNCTION public.create_internal_link_proposal(
    p_job_id UUID,
    p_lock_token UUID,
    p_worker_id TEXT,
    p_source_article_id UUID,
    p_target_article_id UUID,
    p_source_block_id TEXT,
    p_anchor_text TEXT,
    p_rationale TEXT,
    p_confidence NUMERIC,
    p_source_content_hash TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_job private.internal_link_jobs%ROWTYPE;
    v_source public.articles%ROWTYPE;
    v_target public.articles%ROWTYPE;
    v_existing_proposal private.internal_link_proposals%ROWTYPE;

    v_block JSONB;
    v_paragraph_text TEXT := '';

    v_anchor_position INTEGER;
    v_anchor_start INTEGER;
    v_anchor_end INTEGER;

    v_node RECORD;
    v_node_text TEXT;
    v_node_start INTEGER;
    v_node_end INTEGER;
    v_text_cursor INTEGER := 0;

    v_source_hash TEXT;
    v_block_hash TEXT;
    v_target_href TEXT;

    v_link_count BIGINT;
    v_anchor_link_count BIGINT;
    v_proposal_id UUID;
BEGIN
    -- -----------------------------------------------------
    -- 1. Authorization
    -- -----------------------------------------------------

    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    -- -----------------------------------------------------
    -- 2. Validate input
    -- -----------------------------------------------------

    IF p_job_id IS NULL
       OR p_lock_token IS NULL
       OR p_source_article_id IS NULL
       OR p_target_article_id IS NULL THEN
        RAISE EXCEPTION 'Required proposal identifiers are missing.';
    END IF;

    IF p_worker_id IS NULL
       OR btrim(p_worker_id) = ''
       OR length(btrim(p_worker_id)) > 100 THEN
        RAISE EXCEPTION 'A valid worker ID is required.';
    END IF;

    IF p_source_article_id = p_target_article_id THEN
        RAISE EXCEPTION 'An article cannot link to itself.';
    END IF;

    IF p_source_block_id IS NULL
       OR p_source_block_id !~*
          '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'A valid UUID source paragraph ID is required.';
    END IF;

    IF p_anchor_text IS NULL
       OR length(p_anchor_text) NOT BETWEEN 1 AND 500
       OR btrim(p_anchor_text) = '' THEN
        RAISE EXCEPTION 'A valid anchor phrase is required.';
    END IF;

    IF p_rationale IS NULL
       OR btrim(p_rationale) = ''
       OR length(btrim(p_rationale)) > 2000 THEN
        RAISE EXCEPTION 'A valid proposal rationale is required.';
    END IF;

    IF p_confidence IS NULL
       OR p_confidence NOT BETWEEN 0 AND 1 THEN
        RAISE EXCEPTION 'Proposal confidence must be between 0 and 1.';
    END IF;

    IF p_source_content_hash IS NULL
       OR p_source_content_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'A valid source content hash is required.';
    END IF;

    -- -----------------------------------------------------
    -- 3. Verify and lock the active worker lease
    -- -----------------------------------------------------

    SELECT *
    INTO v_job
    FROM private.internal_link_jobs AS j
    WHERE j.id = p_job_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Internal-link job was not found.';
    END IF;

    IF v_job.status <> 'running'
       OR v_job.lock_token IS DISTINCT FROM p_lock_token
       OR v_job.locked_by IS DISTINCT FROM btrim(p_worker_id)
       OR v_job.lease_expires_at IS NULL
       OR v_job.lease_expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'The worker lease is invalid or expired.';
    END IF;

    -- -----------------------------------------------------
    -- 4. Verify proposal direction against the job
    -- -----------------------------------------------------

    IF v_job.article_id IS DISTINCT FROM p_source_article_id THEN
        RAISE EXCEPTION
            'The proposal source does not match the job article.';
    END IF;

    IF v_job.job_type = 'incoming' THEN
        IF v_job.target_article_id IS DISTINCT FROM p_target_article_id THEN
            RAISE EXCEPTION
                'The proposal target does not match the incoming publication target.';
        END IF;

    ELSIF v_job.job_type IN ('publication', 'backfill') THEN
        IF v_job.target_article_id IS NOT NULL THEN
            RAISE EXCEPTION
                'This job type cannot specify an incoming target article.';
        END IF;

    ELSE
        RAISE EXCEPTION 'Unsupported internal-link job type.';
    END IF;

    -- -----------------------------------------------------
    -- 5. Look up an existing active proposal FIRST.
    --
    -- Lock order: job -> proposal -> source -> target.
    -- This matches the proposal-first order used by
    -- approval and application operations.
    -- -----------------------------------------------------

    SELECT *
    INTO v_existing_proposal
    FROM private.internal_link_proposals AS p
    WHERE p.source_article_id = p_source_article_id
      AND p.target_article_id = p_target_article_id
      AND p.status IN ('proposed', 'approved', 'applied')
    FOR UPDATE;

    -- -----------------------------------------------------
    -- 6. Lock and validate source article
    -- -----------------------------------------------------

    SELECT *
    INTO v_source
    FROM public.articles AS a
    WHERE a.id = p_source_article_id
    FOR SHARE;

    IF NOT FOUND
       OR v_source.status <> 'published'
       OR v_source.no_index IS TRUE
       OR v_source.published_at IS NULL
       OR v_source.published_at > clock_timestamp() THEN
        RAISE EXCEPTION 'The source article is not eligible for linking.';
    END IF;

    -- -----------------------------------------------------
    -- 7. Lock and validate target article
    -- -----------------------------------------------------

    SELECT *
    INTO v_target
    FROM public.articles AS a
    WHERE a.id = p_target_article_id
    FOR SHARE;

    IF NOT FOUND
       OR v_target.status <> 'published'
       OR v_target.no_index IS TRUE
       OR v_target.published_at IS NULL
       OR v_target.published_at > clock_timestamp() THEN
        RAISE EXCEPTION 'The target article is not eligible for linking.';
    END IF;

    -- -----------------------------------------------------
    -- 8. Validate target slug and construct destination
    -- -----------------------------------------------------

    IF v_target.slug IS NULL
       OR btrim(v_target.slug) = ''
       OR v_target.slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN
        RAISE EXCEPTION 'The target article slug is invalid.';
    END IF;

    v_target_href := '/articles/' || v_target.slug;

    IF v_target_href NOT LIKE '/articles/%'
       OR v_target_href LIKE '//%'
       OR position('?' IN v_target_href) > 0
       OR position('#' IN v_target_href) > 0 THEN
        RAISE EXCEPTION 'The target article URL is invalid.';
    END IF;

    -- -----------------------------------------------------
    -- 9. Locate the requested paragraph
    -- -----------------------------------------------------

    WITH RECURSIVE blocks AS (
        SELECT node.value AS block
        FROM jsonb_array_elements(
            CASE
                WHEN jsonb_typeof(v_source.content -> 'content') = 'array'
                THEN v_source.content -> 'content'
                ELSE '[]'::jsonb
            END
        ) AS node(value)

        UNION ALL

        SELECT child.value
        FROM blocks AS b
        CROSS JOIN LATERAL jsonb_array_elements(
            CASE
                WHEN jsonb_typeof(b.block -> 'content') = 'array'
                THEN b.block -> 'content'
                ELSE '[]'::jsonb
            END
        ) AS child(value)
    )
    SELECT b.block
    INTO v_block
    FROM blocks AS b
    WHERE b.block ->> 'type' = 'paragraph'
      AND b.block -> 'attrs' ->> 'id' = p_source_block_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The source paragraph no longer exists.';
    END IF;

    -- -----------------------------------------------------
    -- 10. Require exactly one paragraph with this ID
    -- -----------------------------------------------------

    IF (
        WITH RECURSIVE blocks AS (
            SELECT node.value AS block
            FROM jsonb_array_elements(
                CASE
                    WHEN jsonb_typeof(v_source.content -> 'content') = 'array'
                    THEN v_source.content -> 'content'
                    ELSE '[]'::jsonb
                END
            ) AS node(value)

            UNION ALL

            SELECT child.value
            FROM blocks AS b
            CROSS JOIN LATERAL jsonb_array_elements(
                CASE
                    WHEN jsonb_typeof(b.block -> 'content') = 'array'
                    THEN b.block -> 'content'
                    ELSE '[]'::jsonb
                END
            ) AS child(value)
        )
        SELECT count(*)
        FROM blocks
        WHERE block ->> 'type' = 'paragraph'
          AND block -> 'attrs' ->> 'id' = p_source_block_id
    ) <> 1 THEN
        RAISE EXCEPTION
            'The source paragraph ID is missing or duplicated.';
    END IF;

    -- -----------------------------------------------------
    -- 11. Exclude affiliate-placement paragraphs
    -- -----------------------------------------------------

    IF EXISTS (
        SELECT 1
        FROM public.affiliate_link_articles AS ala
        WHERE ala.article_id = p_source_article_id
          AND ala.block_id = p_source_block_id::uuid
    ) THEN
        RAISE EXCEPTION
            'Affiliate-placement paragraphs cannot receive automated internal links.';
    END IF;

    -- -----------------------------------------------------
    -- 12. Validate paragraph structure and reconstruct text
    -- -----------------------------------------------------

    IF jsonb_typeof(v_block -> 'content') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION
            'The source paragraph has an invalid structure.';
    END IF;

    SELECT COALESCE(
        string_agg(
            node.value ->> 'text',
            ''
            ORDER BY node.ordinality
        ),
        ''
    )
    INTO v_paragraph_text
    FROM jsonb_array_elements(v_block -> 'content')
         WITH ORDINALITY AS node(value, ordinality)
    WHERE node.value ->> 'type' = 'text';

    -- -----------------------------------------------------
    -- 13. Handle an already-applied proposal.
    --
    -- Do this BEFORE checking the original source hash,
    -- anchor overlap, or existing destination links.
    -- Those checks would incorrectly reject a valid retry.
    -- -----------------------------------------------------

    IF v_existing_proposal.id IS NOT NULL
       AND v_existing_proposal.status = 'applied' THEN

        IF v_existing_proposal.source_block_id IS DISTINCT FROM p_source_block_id
           OR v_existing_proposal.anchor_text IS DISTINCT FROM p_anchor_text
           OR v_existing_proposal.target_href IS DISTINCT FROM v_target_href THEN
            RAISE EXCEPTION
                'The applied proposal does not match the retried proposal identity.';
        END IF;

        IF v_existing_proposal.applied_at IS NULL
           OR v_existing_proposal.applied_block_hash IS NULL
           OR v_existing_proposal.applied_anchor_start IS NULL
           OR v_existing_proposal.applied_anchor_end IS NULL THEN
            RAISE EXCEPTION
                'The applied proposal is missing application integrity metadata.';
        END IF;

        IF v_existing_proposal.applied_anchor_start < 0
           OR v_existing_proposal.applied_anchor_end <=
              v_existing_proposal.applied_anchor_start
           OR v_existing_proposal.applied_anchor_end >
              char_length(v_paragraph_text) THEN
            RAISE EXCEPTION
                'The applied proposal has invalid anchor offsets.';
        END IF;

        -- Verify the current paragraph has not changed
        -- since the proposal was applied.

        v_block_hash := encode(
            extensions.digest(
                convert_to(v_block::text, 'UTF8'),
                'sha256'
            ),
            'hex'
        );

        IF v_block_hash IS DISTINCT FROM
           v_existing_proposal.applied_block_hash THEN
            RAISE EXCEPTION
                'The applied paragraph has changed since the link was inserted.';
        END IF;

        -- Verify the stored offsets still identify the
        -- exact original anchor phrase.

        IF substring(
            v_paragraph_text
            FROM v_existing_proposal.applied_anchor_start + 1
            FOR v_existing_proposal.applied_anchor_end -
                v_existing_proposal.applied_anchor_start
        ) IS DISTINCT FROM v_existing_proposal.anchor_text THEN
            RAISE EXCEPTION
                'The applied anchor no longer matches its stored text.';
        END IF;

        -- Verify that the destination appears exactly once
        -- throughout the complete article document.

        WITH RECURSIVE nodes(node) AS (
            SELECT v_source.content

            UNION ALL

            SELECT child.value
            FROM nodes AS n
            CROSS JOIN LATERAL jsonb_array_elements(
                CASE
                    WHEN jsonb_typeof(n.node -> 'content') = 'array'
                    THEN n.node -> 'content'
                    ELSE '[]'::jsonb
                END
            ) AS child(value)
        )
        SELECT count(*)
        INTO v_link_count
        FROM nodes AS n
        CROSS JOIN LATERAL jsonb_array_elements(
            CASE
                WHEN jsonb_typeof(n.node -> 'marks') = 'array'
                THEN n.node -> 'marks'
                ELSE '[]'::jsonb
            END
        ) AS mark(value)
        WHERE mark.value ->> 'type' = 'link'
          AND mark.value -> 'attrs' ->> 'href' = v_target_href;

        IF v_link_count <> 1 THEN
            RAISE EXCEPTION
                'The applied destination link does not occur exactly once.';
        END IF;

        -- Verify that the target link mark covers the exact
        -- anchor text at the stored paragraph offsets.

        SELECT count(*)
        INTO v_anchor_link_count
        FROM jsonb_array_elements(v_block -> 'content')
            WITH ORDINALITY AS node(value, ordinality)
        WHERE node.value ->> 'type' = 'text'
        AND COALESCE(node.value ->> 'text', '') =
            v_existing_proposal.anchor_text

        AND (
            SELECT COALESCE(
                sum(char_length(previous.value ->> 'text')),
                0
            )
            FROM jsonb_array_elements(v_block -> 'content')
                WITH ORDINALITY AS previous(value, ordinality)
            WHERE previous.ordinality < node.ordinality
                AND previous.value ->> 'type' = 'text'
        ) = v_existing_proposal.applied_anchor_start

        AND (
            SELECT COALESCE(
                sum(char_length(previous.value ->> 'text')),
                0
            )
            FROM jsonb_array_elements(v_block -> 'content')
                WITH ORDINALITY AS previous(value, ordinality)
            WHERE previous.ordinality <= node.ordinality
                AND previous.value ->> 'type' = 'text'
        ) = v_existing_proposal.applied_anchor_end

        AND EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                CASE
                    WHEN jsonb_typeof(node.value -> 'marks') = 'array'
                    THEN node.value -> 'marks'
                    ELSE '[]'::jsonb
                END
            ) AS mark(value)
            WHERE mark.value ->> 'type' = 'link'
                AND mark.value -> 'attrs' ->> 'href' = v_target_href
        );

        IF v_anchor_link_count <> 1 THEN
            RAISE EXCEPTION
                'The applied destination link does not cover the exact stored anchor.';
        END IF;

        RETURN v_existing_proposal.id;
    END IF;

    -- -----------------------------------------------------
    -- 14. Verify the original source content hash.
    --
    -- Applied proposals are deliberately excluded because
    -- their content has already been modified by application.
    -- -----------------------------------------------------

    v_source_hash := encode(
        extensions.digest(
            convert_to(v_source.content::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    IF v_source_hash IS DISTINCT FROM p_source_content_hash THEN
        RAISE EXCEPTION
            'Source article content changed. Reanalyse the proposal.';
    END IF;

    -- -----------------------------------------------------
    -- 15. Validate anchor occurrence and calculate offsets
    -- -----------------------------------------------------

    v_anchor_position := strpos(
        v_paragraph_text,
        p_anchor_text
    );

    IF v_anchor_position = 0 THEN
        RAISE EXCEPTION
            'The proposed anchor does not exist in the paragraph.';
    END IF;

    IF strpos(
        substring(
            v_paragraph_text
            FROM v_anchor_position + char_length(p_anchor_text)
        ),
        p_anchor_text
    ) > 0 THEN
        RAISE EXCEPTION
            'The proposed anchor occurs more than once. Use a unique phrase.';
    END IF;

    v_anchor_start := v_anchor_position - 1;
    v_anchor_end := v_anchor_start + char_length(p_anchor_text);

    -- -----------------------------------------------------
    -- 16. Require the anchor to fit in one text node
    -- -----------------------------------------------------

    IF NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(v_block -> 'content')
             WITH ORDINALITY AS node(value, ordinality)
        WHERE node.value ->> 'type' = 'text'
          AND v_anchor_start >= (
              SELECT COALESCE(
                  sum(char_length(previous.value ->> 'text')),
                  0
              )
              FROM jsonb_array_elements(v_block -> 'content')
                   WITH ORDINALITY AS previous(value, ordinality)
              WHERE previous.ordinality < node.ordinality
                AND previous.value ->> 'type' = 'text'
          )
          AND v_anchor_end <= (
              SELECT COALESCE(
                  sum(char_length(previous.value ->> 'text')),
                  0
              )
              FROM jsonb_array_elements(v_block -> 'content')
                   WITH ORDINALITY AS previous(value, ordinality)
              WHERE previous.ordinality <= node.ordinality
                AND previous.value ->> 'type' = 'text'
          )
    ) THEN
        RAISE EXCEPTION
            'The anchor must be contained within one text node.';
    END IF;

    -- -----------------------------------------------------
    -- 17. Reject anchors overlapping existing hyperlinks
    -- -----------------------------------------------------

    v_text_cursor := 0;

    FOR v_node IN
        SELECT node.value, node.ordinality
        FROM jsonb_array_elements(v_block -> 'content')
             WITH ORDINALITY AS node(value, ordinality)
        ORDER BY node.ordinality
    LOOP
        IF v_node.value ->> 'type' <> 'text' THEN
            CONTINUE;
        END IF;

        v_node_text := COALESCE(
            v_node.value ->> 'text',
            ''
        );

        v_node_start := v_text_cursor;
        v_node_end := v_node_start + char_length(v_node_text);

        IF v_node_start < v_anchor_end
           AND v_node_end > v_anchor_start
           AND COALESCE(v_node.value -> 'marks', '[]'::jsonb)
               @> '[{"type":"link"}]'::jsonb THEN
            RAISE EXCEPTION
                'The proposed anchor overlaps an existing hyperlink.';
        END IF;

        v_text_cursor := v_node_end;
    END LOOP;

    -- -----------------------------------------------------
    -- 18. Calculate the original paragraph hash
    -- -----------------------------------------------------

    v_block_hash := encode(
        extensions.digest(
            convert_to(v_block::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    -- -----------------------------------------------------
    -- 19. Validate an existing proposed/approved proposal
    -- -----------------------------------------------------

    IF v_existing_proposal.id IS NOT NULL THEN

        IF v_existing_proposal.status NOT IN ('proposed', 'approved') THEN
            RAISE EXCEPTION
                'The existing proposal is not eligible for reuse.';
        END IF;

        IF v_existing_proposal.source_block_id
               IS DISTINCT FROM p_source_block_id
           OR v_existing_proposal.anchor_text
               IS DISTINCT FROM p_anchor_text
           OR v_existing_proposal.anchor_start
               IS DISTINCT FROM v_anchor_start
           OR v_existing_proposal.anchor_end
               IS DISTINCT FROM v_anchor_end
           OR v_existing_proposal.source_block_hash
               IS DISTINCT FROM v_block_hash
           OR v_existing_proposal.source_content_hash
               IS DISTINCT FROM v_source_hash
           OR v_existing_proposal.target_href
               IS DISTINCT FROM v_target_href THEN
            RAISE EXCEPTION
                'A conflicting active proposal already exists for this source and destination.';
        END IF;

        RETURN v_existing_proposal.id;
    END IF;

    -- -----------------------------------------------------
    -- 20. Reject a destination already linked elsewhere
    -- -----------------------------------------------------

    IF EXISTS (
        WITH RECURSIVE nodes(node) AS (
            SELECT v_source.content

            UNION ALL

            SELECT child.value
            FROM nodes AS n
            CROSS JOIN LATERAL jsonb_array_elements(
                CASE
                    WHEN jsonb_typeof(n.node -> 'content') = 'array'
                    THEN n.node -> 'content'
                    ELSE '[]'::jsonb
                END
            ) AS child(value)
        )
        SELECT 1
        FROM nodes AS n
        CROSS JOIN LATERAL jsonb_array_elements(
            CASE
                WHEN jsonb_typeof(n.node -> 'marks') = 'array'
                THEN n.node -> 'marks'
                ELSE '[]'::jsonb
            END
        ) AS mark(value)
        WHERE mark.value ->> 'type' = 'link'
          AND mark.value -> 'attrs' ->> 'href' = v_target_href
    ) THEN
        RAISE EXCEPTION
            'The source article already links to this destination.';
    END IF;

    -- -----------------------------------------------------
    -- 21. Insert a new proposal
    -- -----------------------------------------------------

    INSERT INTO private.internal_link_proposals (
        job_id,
        source_article_id,
        target_article_id,
        source_block_id,
        anchor_text,
        anchor_start,
        anchor_end,
        source_block_hash,
        target_href,
        rationale,
        confidence,
        source_content_hash,
        status
    )
    VALUES (
        p_job_id,
        p_source_article_id,
        p_target_article_id,
        p_source_block_id,
        p_anchor_text,
        v_anchor_start,
        v_anchor_end,
        v_block_hash,
        v_target_href,
        btrim(p_rationale),
        p_confidence,
        v_source_hash,
        'proposed'
    )
    ON CONFLICT (source_article_id, target_article_id)
    WHERE status IN ('proposed', 'approved', 'applied')
    DO NOTHING
    RETURNING id INTO v_proposal_id;

    -- -----------------------------------------------------
    -- 22. Handle a concurrent insert safely
    --
    -- Do not FOR UPDATE the winning proposal here. This
    -- transaction already holds the source article FOR SHARE.
    -- A concurrent application needs an exclusive source
    -- article lock, so taking another proposal lock here
    -- could introduce a lock-order inversion.
    -- -----------------------------------------------------

    IF v_proposal_id IS NULL THEN

        SELECT *
        INTO v_existing_proposal
        FROM private.internal_link_proposals AS p
        WHERE p.source_article_id = p_source_article_id
          AND p.target_article_id = p_target_article_id
          AND p.status IN ('proposed', 'approved', 'applied');

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Proposal conflict occurred but the existing proposal could not be retrieved.';
        END IF;

        IF v_existing_proposal.status NOT IN ('proposed', 'approved') THEN
            RAISE EXCEPTION
                'The concurrently created proposal is not eligible for reuse.';
        END IF;

        IF v_existing_proposal.source_block_id
               IS DISTINCT FROM p_source_block_id
           OR v_existing_proposal.anchor_text
               IS DISTINCT FROM p_anchor_text
           OR v_existing_proposal.anchor_start
               IS DISTINCT FROM v_anchor_start
           OR v_existing_proposal.anchor_end
               IS DISTINCT FROM v_anchor_end
           OR v_existing_proposal.source_block_hash
               IS DISTINCT FROM v_block_hash
           OR v_existing_proposal.source_content_hash
               IS DISTINCT FROM v_source_hash
           OR v_existing_proposal.target_href
               IS DISTINCT FROM v_target_href THEN
            RAISE EXCEPTION
                'A conflicting concurrent proposal exists for this source and destination.';
        END IF;

        RETURN v_existing_proposal.id;
    END IF;

    -- -----------------------------------------------------
    -- 23. Record creation only for a newly inserted proposal
    -- -----------------------------------------------------

    INSERT INTO private.internal_link_events (
        job_id,
        proposal_id,
        event_type,
        details
    )
    VALUES (
        p_job_id,
        v_proposal_id,
        'proposal_created',
        jsonb_build_object(
            'worker_id', btrim(p_worker_id),
            'source_article_id', p_source_article_id,
            'target_article_id', p_target_article_id,
            'source_block_id', p_source_block_id,
            'anchor_text', p_anchor_text,
            'confidence', p_confidence
        )
    );

    RETURN v_proposal_id;
END;
$function$;


ALTER FUNCTION public.create_internal_link_proposal(
    UUID, UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.create_internal_link_proposal(
    UUID, UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.create_internal_link_proposal(
    UUID, UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT
) TO service_role;


-- =========================================================
-- 2. APPROVE AN INTERNAL-LINK PROPOSAL
-- =========================================================

CREATE OR REPLACE FUNCTION public.approve_internal_link_proposal(
    p_proposal_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_actor_id UUID := auth.uid();
    v_actor_role TEXT;

    v_proposal private.internal_link_proposals%ROWTYPE;
    v_source public.articles%ROWTYPE;
    v_target public.articles%ROWTYPE;

    v_current_hash TEXT;
BEGIN
    -- -----------------------------------------------------
    -- Authorization
    -- -----------------------------------------------------

    IF v_actor_id IS NULL THEN
        RAISE EXCEPTION 'An authenticated user is required.';
    END IF;

    SELECT p.role
    INTO v_actor_role
    FROM public.profiles AS p
    WHERE p.id = v_actor_id;

    IF v_actor_role IS NULL THEN
        RAISE EXCEPTION 'A valid application profile is required.';
    END IF;

    IF v_actor_role NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION
            'Only editors and administrators may approve proposals.';
    END IF;

    IF p_proposal_id IS NULL THEN
        RAISE EXCEPTION 'A proposal ID is required.';
    END IF;

    -- -----------------------------------------------------
    -- Lock and validate proposal
    -- -----------------------------------------------------

    SELECT *
    INTO v_proposal
    FROM private.internal_link_proposals AS p
    WHERE p.id = p_proposal_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Internal-link proposal was not found.';
    END IF;

    IF v_proposal.status <> 'proposed' THEN
        RAISE EXCEPTION 'Only proposed links can be approved.';
    END IF;

    -- -----------------------------------------------------
    -- Lock and validate source article
    -- -----------------------------------------------------

    SELECT *
    INTO v_source
    FROM public.articles AS a
    WHERE a.id = v_proposal.source_article_id
    FOR SHARE;

    IF NOT FOUND
       OR v_source.status <> 'published'
       OR v_source.no_index IS TRUE
       OR v_source.published_at > clock_timestamp()
       OR v_source.published_at IS NULL THEN
        RAISE EXCEPTION 'The source article is no longer eligible.';
    END IF;

    -- -----------------------------------------------------
    -- Recheck affiliate-placement exclusion
    -- -----------------------------------------------------

    IF EXISTS (
        SELECT 1
        FROM public.affiliate_link_articles AS ala
        WHERE ala.article_id = v_proposal.source_article_id
          AND ala.block_id = v_proposal.source_block_id::uuid
    ) THEN
        RAISE EXCEPTION
            'This paragraph is now an affiliate placement and cannot receive an internal link.';
    END IF;

    -- -----------------------------------------------------
    -- Lock and validate target article
    -- -----------------------------------------------------

    SELECT *
    INTO v_target
    FROM public.articles AS a
    WHERE a.id = v_proposal.target_article_id
    FOR SHARE;

    IF NOT FOUND
       OR v_target.status <> 'published'
       OR v_target.no_index IS TRUE
       OR v_target.published_at > clock_timestamp()
       OR v_target.published_at IS NULL THEN
        RAISE EXCEPTION 'The target article is no longer eligible.';
    END IF;


    IF v_target.slug IS NULL
        OR btrim(v_target.slug) = ''
        OR v_target.slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN
            RAISE EXCEPTION 'The target article slug is invalid.';
    END IF;

    -- -----------------------------------------------------
    -- Verify source content has not changed
    -- -----------------------------------------------------

    v_current_hash := encode(
        extensions.digest(
            convert_to(v_source.content::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    IF v_current_hash IS DISTINCT FROM v_proposal.source_content_hash THEN
        RAISE EXCEPTION
            'The source article changed. This proposal must be regenerated.';
    END IF;

    -- -----------------------------------------------------
    -- Verify destination still matches the target slug
    -- -----------------------------------------------------

    IF v_proposal.target_href IS DISTINCT FROM
       '/articles/' || v_target.slug THEN
        RAISE EXCEPTION
            'The proposal destination no longer matches the target article.';
    END IF;

    -- -----------------------------------------------------
    -- Approve proposal
    -- -----------------------------------------------------

    UPDATE private.internal_link_proposals
    SET
        status = 'approved',
        updated_at = clock_timestamp()
    WHERE id = p_proposal_id;

    -- -----------------------------------------------------
    -- Record approval
    -- -----------------------------------------------------

    INSERT INTO private.internal_link_events (
        proposal_id,
        event_type,
        details
    )
    VALUES (
        p_proposal_id,
        'proposal_approved',
        jsonb_build_object(
            'actor_id', v_actor_id,
            'actor_role', v_actor_role
        )
    );

    RETURN p_proposal_id;
END;
$function$;

ALTER FUNCTION public.approve_internal_link_proposal(UUID)
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.approve_internal_link_proposal(UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.approve_internal_link_proposal(UUID)
TO authenticated;


-- =========================================================
-- 3. REJECT AN INTERNAL-LINK PROPOSAL
-- =========================================================

CREATE OR REPLACE FUNCTION public.reject_internal_link_proposal(
    p_proposal_id UUID,
    p_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_actor_id UUID := auth.uid();
    v_actor_role TEXT;

    v_proposal private.internal_link_proposals%ROWTYPE;
BEGIN
    -- -----------------------------------------------------
    -- Authorization
    -- -----------------------------------------------------

    IF v_actor_id IS NULL THEN
        RAISE EXCEPTION 'An authenticated user is required.';
    END IF;

    SELECT p.role
    INTO v_actor_role
    FROM public.profiles AS p
    WHERE p.id = v_actor_id;

    IF v_actor_role IS NULL THEN
        RAISE EXCEPTION 'A valid application profile is required.';
    END IF;

    IF v_actor_role NOT IN ('editor', 'admin') THEN
        RAISE EXCEPTION
            'Only editors and administrators may reject proposals.';
    END IF;

    -- -----------------------------------------------------
    -- Validate input
    -- -----------------------------------------------------

    IF p_proposal_id IS NULL THEN
        RAISE EXCEPTION 'A proposal ID is required.';
    END IF;

    IF p_reason IS NULL
       OR length(btrim(p_reason)) NOT BETWEEN 1 AND 2000 THEN
        RAISE EXCEPTION
            'A rejection reason between 1 and 2000 characters is required.';
    END IF;

    -- -----------------------------------------------------
    -- Lock and validate proposal
    -- -----------------------------------------------------

    SELECT *
    INTO v_proposal
    FROM private.internal_link_proposals AS p
    WHERE p.id = p_proposal_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Internal-link proposal was not found.';
    END IF;

    IF v_proposal.status <> 'proposed' THEN
        RAISE EXCEPTION 'Only proposed links can be rejected.';
    END IF;

    -- -----------------------------------------------------
    -- Reject proposal
    -- -----------------------------------------------------

    UPDATE private.internal_link_proposals
    SET
        status = 'rejected',
        updated_at = clock_timestamp()
    WHERE id = p_proposal_id;

    -- -----------------------------------------------------
    -- Record rejection
    -- -----------------------------------------------------

    INSERT INTO private.internal_link_events (
        proposal_id,
        event_type,
        details
    )
    VALUES (
        p_proposal_id,
        'proposal_rejected',
        jsonb_build_object(
            'actor_id', v_actor_id,
            'actor_role', v_actor_role,
            'reason', btrim(p_reason)
        )
    );

    RETURN p_proposal_id;
END;
$function$;

ALTER FUNCTION public.reject_internal_link_proposal(UUID, TEXT)
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.reject_internal_link_proposal(UUID, TEXT)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.reject_internal_link_proposal(UUID, TEXT)
TO authenticated;



-- =========================================================
-- 4. GET A CONSISTENT ARTICLE SNAPSHOT FOR THE WORKER
-- =========================================================

CREATE OR REPLACE FUNCTION public.get_internal_link_article_snapshot(
    p_article_id UUID
)
RETURNS TABLE (
    id UUID,
    title TEXT,
    slug TEXT,
    excerpt TEXT,
    content JSONB,
    category_id UUID,
    focus_keyword TEXT,
    published_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ,
    content_hash TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    -- -----------------------------------------------------
    -- Authorization
    -- -----------------------------------------------------

    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    IF p_article_id IS NULL THEN
        RAISE EXCEPTION 'An article ID is required.';
    END IF;

    -- -----------------------------------------------------
    -- Return one consistent published article snapshot
    -- -----------------------------------------------------
    RETURN QUERY
    SELECT
        a.id,
        a.title,
        a.slug,
        a.excerpt,
        a.content,
        a.category_id,
        a.focus_keyword,
        a.published_at,
        a.updated_at,
        encode(
            extensions.digest(
                convert_to(a.content::text, 'UTF8'),
                'sha256'
            ),
            'hex'
        )
    FROM public.articles AS a
    WHERE a.id = p_article_id
      AND a.status = 'published'
      AND a.no_index IS FALSE
      AND a.published_at IS NOT NULL
      AND a.published_at <= clock_timestamp();

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The article does not exist or is not eligible for internal linking.';
    END IF;
END;
$function$;

ALTER FUNCTION public.get_internal_link_article_snapshot(UUID)
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.get_internal_link_article_snapshot(UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.get_internal_link_article_snapshot(UUID)
TO service_role;


COMMIT;
