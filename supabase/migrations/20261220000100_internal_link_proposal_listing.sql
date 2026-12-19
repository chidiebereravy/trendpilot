
BEGIN;

CREATE OR REPLACE FUNCTION public.list_internal_link_proposals(
    p_status TEXT DEFAULT NULL,
    p_page INTEGER DEFAULT 1,
    p_page_size INTEGER DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_actor_id UUID := auth.uid();
    v_actor_role TEXT;
    v_total BIGINT;
    v_items JSONB;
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
            'Only editors and administrators may list proposals.';
    END IF;

    -- -----------------------------------------------------
    -- Input validation
    -- -----------------------------------------------------

    IF p_page IS NULL OR p_page < 1 THEN
        RAISE EXCEPTION 'The page number must be at least 1.';
    END IF;

    IF p_page_size IS NULL OR p_page_size < 1 OR p_page_size > 50 THEN
        RAISE EXCEPTION 'The page size must be between 1 and 50.';
    END IF;

    IF p_status IS NOT NULL
       AND p_status NOT IN (
           'proposed',
           'approved',
           'applied',
           'rejected',
           'skipped',
           'rolled_back'
       )
    THEN
        RAISE EXCEPTION 'The proposal status is invalid.';
    END IF;

    -- -----------------------------------------------------
    -- Total matching records
    -- -----------------------------------------------------

    SELECT COUNT(*)
    INTO v_total
    FROM private.internal_link_proposals AS proposal
    INNER JOIN public.articles AS source_article
        ON source_article.id = proposal.source_article_id
    INNER JOIN public.articles AS target_article
        ON target_article.id = proposal.target_article_id
    WHERE p_status IS NULL OR proposal.status = p_status;

    -- -----------------------------------------------------
    -- Paginated, dashboard-safe proposal data
    -- -----------------------------------------------------

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', proposal.id,
                'sourceArticleId', source_article.id,
                'sourceArticleTitle', source_article.title,
                'sourceArticleSlug', source_article.slug,
                'targetArticleId', target_article.id,
                'targetArticleTitle', target_article.title,
                'targetArticleSlug', target_article.slug,
                'anchorText', proposal.anchor_text,
                'targetHref', proposal.target_href,
                'rationale', proposal.rationale,
                'confidence', proposal.confidence,
                'status', proposal.status,
                'createdAt', proposal.created_at,
                'updatedAt', proposal.updated_at,
                'appliedAt', proposal.applied_at,
                'rolledBackAt', proposal.rolled_back_at
            )
            ORDER BY proposal.created_at DESC, proposal.id DESC
        ),
        '[]'::JSONB
    )
    INTO v_items
    FROM (
        SELECT proposal.*
        FROM private.internal_link_proposals AS proposal
        WHERE p_status IS NULL OR proposal.status = p_status
        ORDER BY proposal.created_at DESC, proposal.id DESC
        LIMIT p_page_size
        OFFSET ((p_page::BIGINT - 1) * p_page_size::BIGINT)
    ) AS proposal
    INNER JOIN public.articles AS source_article
        ON source_article.id = proposal.source_article_id
    INNER JOIN public.articles AS target_article
        ON target_article.id = proposal.target_article_id;

    RETURN jsonb_build_object(
        'items', v_items,
        'total', v_total
    );
END;
$function$;

-- Only authenticated callers may execute this function.
-- The function independently verifies the application role.
REVOKE ALL ON FUNCTION public.list_internal_link_proposals(
    TEXT,
    INTEGER,
    INTEGER
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.list_internal_link_proposals(
    TEXT,
    INTEGER,
    INTEGER
)
TO authenticated;

COMMIT;
