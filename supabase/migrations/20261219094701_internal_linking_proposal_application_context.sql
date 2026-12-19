
BEGIN;

CREATE OR REPLACE FUNCTION public.get_internal_link_proposal_application_context(
    p_proposal_id UUID
)
RETURNS TABLE (
    id UUID,
    source_article_id UUID,
    target_article_id UUID,
    source_block_id TEXT,
    anchor_text TEXT,
    anchor_start INTEGER,
    anchor_end INTEGER,
    source_block_hash TEXT,
    target_href TEXT,
    source_content_hash TEXT,
    status TEXT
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

    IF p_proposal_id IS NULL THEN
        RAISE EXCEPTION 'A proposal ID is required.';
    END IF;

    -- -----------------------------------------------------
    -- Return only proposals eligible for application
    -- or rollback.
    -- -----------------------------------------------------

    RETURN QUERY
    SELECT
        p.id,
        p.source_article_id,
        p.target_article_id,
        p.source_block_id,
        p.anchor_text,
        p.anchor_start,
        p.anchor_end,
        p.source_block_hash,
        p.target_href,
        p.source_content_hash,
        p.status
    FROM private.internal_link_proposals AS p
    WHERE p.id = p_proposal_id
      AND p.status IN ('approved', 'applied');

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The proposal does not exist or is not eligible for application or rollback.';
    END IF;
END;
$function$;

ALTER FUNCTION public.get_internal_link_proposal_application_context(UUID)
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.get_internal_link_proposal_application_context(UUID)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.get_internal_link_proposal_application_context(UUID)
TO service_role;

COMMIT;
