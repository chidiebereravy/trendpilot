
BEGIN;



-- =========================================================
-- PRIVATE STRUCTURAL-INTEGRITY HELPERS
-- =========================================================

-- Restore the original paragraph inside a proposed document.
-- This lets the application function prove that no other
-- document node or property was changed.

CREATE OR REPLACE FUNCTION private.internal_link_restore_paragraph(
    p_node JSONB,
    p_block_id TEXT,
    p_original_paragraph JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $function$
DECLARE
    v_child JSONB;
    v_children JSONB := '[]'::jsonb;
BEGIN
    IF jsonb_typeof(p_node) IS DISTINCT FROM 'object' THEN
        RETURN p_node;
    END IF;

    IF p_node ->> 'type' = 'paragraph'
       AND p_node -> 'attrs' ->> 'id' = p_block_id THEN
        RETURN p_original_paragraph;
    END IF;

    IF jsonb_typeof(p_node -> 'content') IS DISTINCT FROM 'array' THEN
        RETURN p_node;
    END IF;

    FOR v_child IN
        SELECT element.value
        FROM jsonb_array_elements(p_node -> 'content')
             AS element(value)
    LOOP
        v_children := v_children || jsonb_build_array(
            private.internal_link_restore_paragraph(
                v_child,
                p_block_id,
                p_original_paragraph
            )
        );
    END LOOP;

    RETURN jsonb_set(
        p_node,
        '{content}',
        v_children,
        false
    );
END;
$function$;


-- Independently construct the only permitted paragraph change:
-- split the original text node around the approved anchor and
-- add one internal link mark to that exact anchor.

CREATE OR REPLACE FUNCTION private.internal_link_build_expected_paragraph(
    p_original_paragraph JSONB,
    p_anchor_start INTEGER,
    p_anchor_end INTEGER,
    p_anchor_text TEXT,
    p_target_href TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $function$
DECLARE
    v_node JSONB;
    v_marks JSONB;
    v_new_marks JSONB;

    v_text TEXT;
    v_prefix TEXT;
    v_anchor TEXT;
    v_suffix TEXT;

    v_offset INTEGER := 0;
    v_node_length INTEGER;
    v_local_start INTEGER;
    v_local_end INTEGER;

    v_match_count INTEGER := 0;
    v_new_content JSONB := '[]'::jsonb;
BEGIN
    IF jsonb_typeof(p_original_paragraph -> 'content')
       IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Original paragraph content is invalid.';
    END IF;

    IF p_anchor_start IS NULL
       OR p_anchor_end IS NULL
       OR p_anchor_start < 0
       OR p_anchor_end <= p_anchor_start
       OR p_anchor_text IS NULL
       OR p_anchor_text = ''
       OR p_target_href IS NULL
       OR p_target_href = '' THEN
        RAISE EXCEPTION 'Approved anchor parameters are invalid.';
    END IF;

    FOR v_node IN
        SELECT element.value
        FROM jsonb_array_elements(p_original_paragraph -> 'content')
             WITH ORDINALITY AS element(value, ordinality)
        ORDER BY element.ordinality
    LOOP
        IF v_node ->> 'type' <> 'text' THEN
            v_new_content := v_new_content || jsonb_build_array(v_node);
            CONTINUE;
        END IF;

        v_text := v_node ->> 'text';

        IF v_text IS NULL THEN
            RAISE EXCEPTION 'Original text node is invalid.';
        END IF;

        v_node_length := char_length(v_text);

        IF p_anchor_start >= v_offset
           AND p_anchor_end <= v_offset + v_node_length
           AND p_anchor_start < v_offset + v_node_length THEN

            v_match_count := v_match_count + 1;

            IF v_match_count > 1 THEN
                RAISE EXCEPTION
                    'The approved anchor spans multiple text nodes.';
            END IF;

            v_local_start := p_anchor_start - v_offset;
            v_local_end := p_anchor_end - v_offset;

            v_prefix := substring(
                v_text FROM 1 FOR v_local_start
            );

            v_anchor := substring(
                v_text
                FROM v_local_start + 1
                FOR v_local_end - v_local_start
            );

            v_suffix := substring(
                v_text
                FROM v_local_end + 1
            );

            IF v_anchor IS DISTINCT FROM p_anchor_text THEN
                RAISE EXCEPTION
                    'The anchor does not match its original text node.';
            END IF;

            v_marks := CASE
                WHEN jsonb_typeof(v_node -> 'marks') = 'array'
                THEN v_node -> 'marks'
                ELSE '[]'::jsonb
            END;

            IF EXISTS (
                SELECT 1
                FROM jsonb_array_elements(v_marks) AS mark(value)
                WHERE mark.value ->> 'type' = 'link'
            ) THEN
                RAISE EXCEPTION
                    'An existing linked text node cannot receive another link.';
            END IF;

            IF v_prefix <> '' THEN
                v_new_content := v_new_content || jsonb_build_array(
                    jsonb_set(
                        v_node,
                        '{text}',
                        to_jsonb(v_prefix),
                        false
                    )
                );
            END IF;

            v_new_marks := v_marks || jsonb_build_array(
                jsonb_build_object(
                    'type', 'link',
                    'attrs', jsonb_build_object(
                        'href', p_target_href,
                        'target', '_blank',
                        'rel', 'noopener noreferrer',
                        'class', NULL,
                        'title', NULL
                    )
                )
            );

            v_new_content := v_new_content || jsonb_build_array(
                jsonb_set(
                    jsonb_set(
                        v_node,
                        '{text}',
                        to_jsonb(v_anchor),
                        false
                    ),
                    '{marks}',
                    v_new_marks,
                    true
                )
            );

            IF v_suffix <> '' THEN
                v_new_content := v_new_content || jsonb_build_array(
                    jsonb_set(
                        v_node,
                        '{text}',
                        to_jsonb(v_suffix),
                        false
                    )
                );
            END IF;
        ELSE
            v_new_content := v_new_content || jsonb_build_array(v_node);
        END IF;

        v_offset := v_offset + v_node_length;
    END LOOP;

    IF v_match_count <> 1 THEN
        RAISE EXCEPTION
            'The approved anchor must exist in exactly one original text node.';
    END IF;

    RETURN jsonb_set(
        p_original_paragraph,
        '{content}',
        v_new_content,
        false
    );
END;
$function$;


ALTER FUNCTION private.internal_link_restore_paragraph(
    JSONB, TEXT, JSONB
) OWNER TO postgres;

ALTER FUNCTION private.internal_link_build_expected_paragraph(
    JSONB, INTEGER, INTEGER, TEXT, TEXT
) OWNER TO postgres;

REVOKE ALL ON FUNCTION private.internal_link_restore_paragraph(
    JSONB, TEXT, JSONB
) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION private.internal_link_build_expected_paragraph(
    JSONB, INTEGER, INTEGER, TEXT, TEXT
) FROM PUBLIC, anon, authenticated, service_role;


-- =========================================================
-- APPLY AN APPROVED INTERNAL-LINK PROPOSAL
-- =========================================================

CREATE OR REPLACE FUNCTION public.apply_approved_internal_link_proposal(
    p_proposal_id UUID,
    p_expected_content_hash TEXT,
    p_new_content JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_proposal private.internal_link_proposals%ROWTYPE;
    v_source public.articles%ROWTYPE;
    v_target public.articles%ROWTYPE;

    v_current_hash TEXT;
    v_old_block_hash TEXT;
    v_new_block_hash TEXT;

    v_old_block JSONB;
    v_new_block JSONB;
    v_expected_block JSONB;
    v_restored_content JSONB;

    v_old_paragraph_text TEXT;
    v_new_paragraph_text TEXT;

    v_old_block_count INTEGER;
    v_new_block_count INTEGER;
    v_target_link_count INTEGER;
    v_exact_anchor_link_count INTEGER;

    v_apply_result RECORD;
    
BEGIN
    -- -----------------------------------------------------
    -- 1. SERVICE-ROLE AUTHORIZATION
    -- -----------------------------------------------------

    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    -- -----------------------------------------------------
    -- 2. VALIDATE INPUT
    -- -----------------------------------------------------

    IF p_proposal_id IS NULL THEN
        RAISE EXCEPTION 'A proposal ID is required.';
    END IF;

    IF p_expected_content_hash IS NULL
       OR p_expected_content_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'A valid expected content hash is required.';
    END IF;

    IF p_new_content IS NULL
       OR jsonb_typeof(p_new_content) IS DISTINCT FROM 'object'
       OR p_new_content ->> 'type' IS DISTINCT FROM 'doc'
       OR jsonb_typeof(p_new_content -> 'content') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'The replacement article document is invalid.';
    END IF;

    IF octet_length(convert_to(p_new_content::text, 'UTF8')) > 1048576 THEN
        RAISE EXCEPTION 'The replacement article document exceeds 1 MiB.';
    END IF;

    -- -----------------------------------------------------
    -- 3. LOCK AND VALIDATE THE APPROVED PROPOSAL
    -- -----------------------------------------------------

    SELECT *
    INTO v_proposal
    FROM private.internal_link_proposals AS p
    WHERE p.id = p_proposal_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Internal-link proposal was not found.';
    END IF;

    IF v_proposal.status <> 'approved' THEN
        RAISE EXCEPTION 'Only approved proposals can be applied.';
    END IF;

    IF v_proposal.source_block_id IS NULL
       OR v_proposal.source_block_id !~*
          '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'The proposal contains an invalid source paragraph ID.';
    END IF;

    IF v_proposal.source_article_id = v_proposal.target_article_id THEN
        RAISE EXCEPTION 'An article cannot link to itself.';
    END IF;

    IF p_expected_content_hash IS DISTINCT FROM
       v_proposal.source_content_hash THEN
        RAISE EXCEPTION
            'The supplied content hash does not match the approved proposal.';
    END IF;

    -- -----------------------------------------------------
    -- 4. LOCK SOURCE AND TARGET IN CONSISTENT UUID ORDER
    --
    -- Source requires FOR UPDATE.
    -- Target requires FOR SHARE.
    --
    -- Consistent ordering prevents reciprocal-link
    -- applications from acquiring article locks in
    -- opposite orders.
    -- -----------------------------------------------------

    IF v_proposal.source_article_id < v_proposal.target_article_id THEN

        SELECT *
        INTO v_source
        FROM public.articles AS a
        WHERE a.id = v_proposal.source_article_id
        FOR UPDATE;

        SELECT *
        INTO v_target
        FROM public.articles AS a
        WHERE a.id = v_proposal.target_article_id
        FOR SHARE;

    ELSE

        SELECT *
        INTO v_target
        FROM public.articles AS a
        WHERE a.id = v_proposal.target_article_id
        FOR SHARE;

        SELECT *
        INTO v_source
        FROM public.articles AS a
        WHERE a.id = v_proposal.source_article_id
        FOR UPDATE;

    END IF;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'An article required by the proposal was not found.';
    END IF;

    IF v_source.id IS NULL
       OR v_source.status <> 'published'
       OR v_source.no_index IS TRUE
       OR v_source.published_at IS NULL
       OR v_source.published_at > clock_timestamp() THEN
        RAISE EXCEPTION 'The source article is no longer eligible.';
    END IF;

    IF v_target.id IS NULL
       OR v_target.status <> 'published'
       OR v_target.no_index IS TRUE
       OR v_target.published_at IS NULL
       OR v_target.published_at > clock_timestamp() THEN
        RAISE EXCEPTION 'The target article is no longer eligible.';
    END IF;

    -- -----------------------------------------------------
    -- 6. RECHECK AFFILIATE-PLACEMENT EXCLUSION
    -- -----------------------------------------------------

    IF EXISTS (
        SELECT 1
        FROM public.affiliate_link_articles AS ala
        WHERE ala.article_id = v_proposal.source_article_id
          AND ala.block_id = v_proposal.source_block_id::uuid
    ) THEN
        RAISE EXCEPTION
            'Affiliate-placement paragraphs cannot receive automated internal links.';
    END IF;

    -- -----------------------------------------------------
    -- 7. VERIFY TARGET URL
    -- -----------------------------------------------------

    IF v_target.slug IS NULL
       OR btrim(v_target.slug) = ''
       OR v_target.slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN
        RAISE EXCEPTION 'The target article slug is invalid.';
    END IF;

    IF v_proposal.target_href IS DISTINCT FROM
       '/articles/' || v_target.slug THEN
        RAISE EXCEPTION
            'The proposal destination no longer matches the target article.';
    END IF;

    -- -----------------------------------------------------
    -- 8. VERIFY CURRENT SOURCE CONTENT HASH
    -- -----------------------------------------------------

    v_current_hash := encode(
        extensions.digest(
            convert_to(v_source.content::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    IF v_current_hash IS DISTINCT FROM
       v_proposal.source_content_hash THEN
        RAISE EXCEPTION
            'The source article changed after approval. Regenerate the proposal.';
    END IF;

    IF v_current_hash IS DISTINCT FROM p_expected_content_hash THEN
        RAISE EXCEPTION
            'The source article does not match the expected content version.';
    END IF;

    -- -----------------------------------------------------
    -- 9. PRESERVE ARTICLE IMAGE REFERENCES
    --
    -- Internal linking must not modify article media usage.
    -- -----------------------------------------------------

    IF public.article_content_image_refs(v_source.content)
       IS DISTINCT FROM
       public.article_content_image_refs(p_new_content) THEN
        RAISE EXCEPTION
            'Internal-link application cannot change article image references.';
    END IF;

    -- -----------------------------------------------------
    -- 10. LOCATE ORIGINAL SOURCE PARAGRAPH
    -- -----------------------------------------------------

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
    SELECT count(*)::INTEGER
    INTO v_old_block_count
    FROM nodes AS n
    WHERE n.node ->> 'type' = 'paragraph'
      AND n.node -> 'attrs' ->> 'id' = v_proposal.source_block_id;

    IF v_old_block_count <> 1 THEN
        RAISE EXCEPTION
            'The original source paragraph is missing or duplicated.';
    END IF;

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
    SELECT n.node
    INTO v_old_block
    FROM nodes AS n
    WHERE n.node ->> 'type' = 'paragraph'
      AND n.node -> 'attrs' ->> 'id' = v_proposal.source_block_id;

    IF jsonb_typeof(v_old_block -> 'content') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'The original paragraph has an invalid structure.';
    END IF;

    -- -----------------------------------------------------
    -- 11. VERIFY ORIGINAL PARAGRAPH HASH
    -- -----------------------------------------------------

    v_old_block_hash := encode(
        extensions.digest(
            convert_to(v_old_block::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    IF v_old_block_hash IS DISTINCT FROM
       v_proposal.source_block_hash THEN
        RAISE EXCEPTION
            'The original paragraph changed after proposal creation.';
    END IF;

    -- -----------------------------------------------------
    -- 12. VERIFY ORIGINAL PARAGRAPH TEXT AND ANCHOR OFFSETS
    -- -----------------------------------------------------

    SELECT COALESCE(
        string_agg(
            node.value ->> 'text',
            ''
            ORDER BY node.ordinality
        ),
        ''
    )
    INTO v_old_paragraph_text
    FROM jsonb_array_elements(v_old_block -> 'content')
         WITH ORDINALITY AS node(value, ordinality)
    WHERE node.value ->> 'type' = 'text';

    IF v_proposal.anchor_start IS NULL
       OR v_proposal.anchor_end IS NULL
       OR v_proposal.anchor_start < 0
       OR v_proposal.anchor_end <= v_proposal.anchor_start
       OR v_proposal.anchor_end >
          char_length(v_old_paragraph_text) THEN
        RAISE EXCEPTION 'The approved anchor offsets are invalid.';
    END IF;

    IF substring(
        v_old_paragraph_text
        FROM v_proposal.anchor_start + 1
        FOR v_proposal.anchor_end - v_proposal.anchor_start
    ) IS DISTINCT FROM v_proposal.anchor_text THEN
        RAISE EXCEPTION
            'The approved anchor no longer matches the original paragraph.';
    END IF;

    -- -----------------------------------------------------
    -- 13. LOCATE REPLACEMENT PARAGRAPH
    -- -----------------------------------------------------

    WITH RECURSIVE nodes(node) AS (
        SELECT p_new_content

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
    SELECT count(*)::INTEGER
    INTO v_new_block_count
    FROM nodes AS n
    WHERE n.node ->> 'type' = 'paragraph'
      AND n.node -> 'attrs' ->> 'id' = v_proposal.source_block_id;

    IF v_new_block_count <> 1 THEN
        RAISE EXCEPTION
            'The replacement document must contain exactly one source paragraph.';
    END IF;

    WITH RECURSIVE nodes(node) AS (
        SELECT p_new_content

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
    SELECT n.node
    INTO v_new_block
    FROM nodes AS n
    WHERE n.node ->> 'type' = 'paragraph'
      AND n.node -> 'attrs' ->> 'id' = v_proposal.source_block_id;

    IF jsonb_typeof(v_new_block -> 'content') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION
            'The replacement paragraph has an invalid structure.';
    END IF;

    -- -----------------------------------------------------
    -- 14. ENSURE ORIGINAL PARAGRAPH TEXT IS UNCHANGED
    -- -----------------------------------------------------

    SELECT COALESCE(
        string_agg(
            node.value ->> 'text',
            ''
            ORDER BY node.ordinality
        ),
        ''
    )
    INTO v_new_paragraph_text
    FROM jsonb_array_elements(v_new_block -> 'content')
         WITH ORDINALITY AS node(value, ordinality)
    WHERE node.value ->> 'type' = 'text';

    IF v_new_paragraph_text IS DISTINCT FROM v_old_paragraph_text THEN
        RAISE EXCEPTION
            'Internal-link application must not rewrite paragraph text.';
    END IF;

    -- -----------------------------------------------------
    -- 15. VERIFY EXACT ANCHOR IS LINKED TO THE TARGET
    --
    -- The worker must split the original text node so the
    -- anchor phrase is its own text node, preserving its
    -- existing marks and adding the target link mark.
    -- -----------------------------------------------------

    SELECT count(*)::INTEGER
    INTO v_exact_anchor_link_count
    FROM jsonb_array_elements(v_new_block -> 'content') AS node(value)
    WHERE node.value ->> 'type' = 'text'
      AND node.value ->> 'text' = v_proposal.anchor_text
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
            AND mark.value -> 'attrs' ->> 'href' =
                v_proposal.target_href
      );

    IF v_exact_anchor_link_count <> 1 THEN
        RAISE EXCEPTION
            'The replacement paragraph must link the exact approved anchor once.';
    END IF;


    -- -----------------------------------------------------
    -- 15A. VERIFY THE COMPLETE EXPECTED PARAGRAPH STRUCTURE
    --
    -- The only permitted difference is:
    -- - splitting the original text node around the anchor;
    -- - adding the approved internal-link mark to the anchor.
    --
    -- Every other node, attribute and existing mark must remain
    -- exactly as it was.
    -- -----------------------------------------------------

    v_expected_block :=
        private.internal_link_build_expected_paragraph(
            v_old_block,
            v_proposal.anchor_start,
            v_proposal.anchor_end,
            v_proposal.anchor_text,
            v_proposal.target_href
        );

    IF v_new_block IS DISTINCT FROM v_expected_block THEN
        RAISE EXCEPTION
            'The replacement paragraph contains changes beyond the approved internal link.';
    END IF;




    -- -----------------------------------------------------
    -- 15B. VERIFY THAT NO OTHER ARTICLE CONTENT CHANGED
    --
    -- Restore the original paragraph inside the proposed
    -- document. The resulting document must exactly match the
    -- original article document.
    -- -----------------------------------------------------

    v_restored_content :=
        private.internal_link_restore_paragraph(
            p_new_content,
            v_proposal.source_block_id,
            v_old_block
        );

    IF v_restored_content IS DISTINCT FROM v_source.content THEN
        RAISE EXCEPTION
            'Internal-link application attempted to modify content outside the approved paragraph.';
    END IF;



    -- -----------------------------------------------------
    -- 16. ENSURE TARGET DESTINATION OCCURS ONLY ONCE
    -- -----------------------------------------------------

    WITH RECURSIVE nodes(node) AS (
        SELECT p_new_content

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
    SELECT count(*)::INTEGER
    INTO v_target_link_count
    FROM nodes AS n
    CROSS JOIN LATERAL jsonb_array_elements(
        CASE
            WHEN jsonb_typeof(n.node -> 'marks') = 'array'
            THEN n.node -> 'marks'
            ELSE '[]'::jsonb
        END
    ) AS mark(value)
    WHERE mark.value ->> 'type' = 'link'
      AND mark.value -> 'attrs' ->> 'href' =
          v_proposal.target_href;

    IF v_target_link_count <> 1 THEN
        RAISE EXCEPTION
            'The replacement document must contain exactly one link to the approved destination.';
    END IF;

    -- -----------------------------------------------------
    -- 17. CALCULATE RESULTING PARAGRAPH HASH
    -- -----------------------------------------------------

    v_new_block_hash := encode(
        extensions.digest(
            convert_to(v_new_block::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    -- -----------------------------------------------------
    -- 18. APPLY CONTENT USING THE EXISTING PROTECTED RPC
    --
    -- This RPC:
    -- - locks the article;
    -- - checks the expected content hash;
    -- - enables the internal-link worker flag;
    -- - updates only article content.
    --
    -- Any failure rolls back this entire transaction.
    -- -----------------------------------------------------

    SELECT *
    INTO v_apply_result
    FROM public.apply_internal_link_content(
        v_proposal.source_article_id,
        p_expected_content_hash,
        p_new_content
    );

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The article content update did not return a result.';
    END IF;

    -- -----------------------------------------------------
    -- 19. MARK PROPOSAL AS APPLIED
    -- -----------------------------------------------------

        UPDATE private.internal_link_proposals
    SET
        status = 'applied',
        applied_at = clock_timestamp(),
        applied_block_hash = v_new_block_hash,
        applied_original_block = v_old_block,
        applied_anchor_start = v_proposal.anchor_start,
        applied_anchor_end = v_proposal.anchor_end,
        updated_at = clock_timestamp()
    WHERE id = p_proposal_id
      AND status = 'approved';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The approved proposal could not be marked as applied.';
    END IF;

    -- -----------------------------------------------------
    -- 20. RECORD APPLICATION EVENT
    -- -----------------------------------------------------

    INSERT INTO private.internal_link_events (
        job_id,
        proposal_id,
        event_type,
        details
    )
    VALUES (
        v_proposal.job_id,
        p_proposal_id,
        'link_applied',
        jsonb_build_object(
            'source_article_id', v_proposal.source_article_id,
            'target_article_id', v_proposal.target_article_id,
            'source_block_id', v_proposal.source_block_id,
            'target_href', v_proposal.target_href,
            'anchor_text', v_proposal.anchor_text,
            'anchor_start', v_proposal.anchor_start,
            'anchor_end', v_proposal.anchor_end,
            'source_content_hash', p_expected_content_hash,
            'applied_block_hash', v_new_block_hash,
            'article_updated_at', v_apply_result.updated_at
        )
    );

    RETURN p_proposal_id;
END;
$function$;

ALTER FUNCTION public.apply_approved_internal_link_proposal(
    UUID, TEXT, JSONB
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.apply_approved_internal_link_proposal(
    UUID, TEXT, JSONB
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.apply_approved_internal_link_proposal(
    UUID, TEXT, JSONB
) TO service_role;



-- =========================================================
-- ROLL BACK AN APPLIED INTERNAL-LINK PROPOSAL
-- =========================================================

CREATE OR REPLACE FUNCTION public.rollback_applied_internal_link_proposal(
    p_proposal_id UUID,
    p_expected_content_hash TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_proposal private.internal_link_proposals%ROWTYPE;
    v_source public.articles%ROWTYPE;

    v_current_hash TEXT;
    v_current_block_hash TEXT;
    v_original_block_hash TEXT;

    v_current_block JSONB;
    v_restored_content JSONB;

    v_block_count INTEGER;
    v_anchor_link_count INTEGER;

    v_paragraph_text TEXT;

    v_apply_result RECORD;
BEGIN
    -- -----------------------------------------------------
    -- 1. SERVICE-ROLE AUTHORIZATION
    -- -----------------------------------------------------

    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Service-role authorization is required.';
    END IF;

    -- -----------------------------------------------------
    -- 2. VALIDATE INPUT
    -- -----------------------------------------------------

    IF p_proposal_id IS NULL THEN
        RAISE EXCEPTION 'A proposal ID is required.';
    END IF;

    IF p_expected_content_hash IS NULL
       OR p_expected_content_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'A valid expected content hash is required.';
    END IF;

    -- -----------------------------------------------------
    -- 3. LOCK AND VALIDATE PROPOSAL
    -- -----------------------------------------------------

    SELECT *
    INTO v_proposal
    FROM private.internal_link_proposals AS p
    WHERE p.id = p_proposal_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Internal-link proposal was not found.';
    END IF;

    IF v_proposal.status <> 'applied' THEN
        RAISE EXCEPTION
            'Only currently applied proposals can be rolled back.';
    END IF;

    IF v_proposal.applied_original_block IS NULL
       OR jsonb_typeof(v_proposal.applied_original_block)
          IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION
            'The original paragraph required for rollback is unavailable.';
    END IF;

    IF v_proposal.applied_anchor_start IS NULL
       OR v_proposal.applied_anchor_end IS NULL
       OR v_proposal.applied_anchor_start < 0
       OR v_proposal.applied_anchor_end <=
          v_proposal.applied_anchor_start THEN
        RAISE EXCEPTION
            'The stored applied anchor offsets are invalid.';
    END IF;

    -- -----------------------------------------------------
    -- 4. LOCK SOURCE ARTICLE
    -- -----------------------------------------------------

    SELECT *
    INTO v_source
    FROM public.articles AS a
    WHERE a.id = v_proposal.source_article_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The source article was not found.';
    END IF;

    IF v_source.status <> 'published'
       OR v_source.no_index IS TRUE
       OR v_source.published_at IS NULL
       OR v_source.published_at > clock_timestamp() THEN
        RAISE EXCEPTION
            'The source article is no longer eligible for rollback.';
    END IF;

    -- -----------------------------------------------------
    -- 5. VERIFY CURRENT CONTENT VERSION
    -- -----------------------------------------------------

    v_current_hash := encode(
        extensions.digest(
            convert_to(v_source.content::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    IF v_current_hash IS DISTINCT FROM p_expected_content_hash THEN
        RAISE EXCEPTION
            'The source article changed after the rollback snapshot.';
    END IF;

    -- -----------------------------------------------------
    -- 6. LOCATE APPLIED PARAGRAPH
    -- -----------------------------------------------------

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
    SELECT count(*)::INTEGER
    INTO v_block_count
    FROM nodes AS n
    WHERE n.node ->> 'type' = 'paragraph'
      AND n.node -> 'attrs' ->> 'id' =
          v_proposal.source_block_id;

    IF v_block_count <> 1 THEN
        RAISE EXCEPTION
            'The applied paragraph is missing or duplicated.';
    END IF;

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
    SELECT n.node
    INTO v_current_block
    FROM nodes AS n
    WHERE n.node ->> 'type' = 'paragraph'
      AND n.node -> 'attrs' ->> 'id' =
          v_proposal.source_block_id;

    -- -----------------------------------------------------
    -- 7. VERIFY APPLIED PARAGRAPH HASH
    -- -----------------------------------------------------

    v_current_block_hash := encode(
        extensions.digest(
            convert_to(v_current_block::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    IF v_current_block_hash IS DISTINCT FROM
       v_proposal.applied_block_hash THEN
        RAISE EXCEPTION
            'The applied paragraph has changed. Automatic rollback is unsafe.';
    END IF;

    -- -----------------------------------------------------
    -- 8. VERIFY STORED ORIGINAL PARAGRAPH
    -- -----------------------------------------------------

    IF v_proposal.applied_original_block ->> 'type'
       IS DISTINCT FROM 'paragraph'
       OR v_proposal.applied_original_block
          -> 'attrs' ->> 'id'
          IS DISTINCT FROM v_proposal.source_block_id THEN
        RAISE EXCEPTION
            'The stored original paragraph does not match the proposal.';
    END IF;

    v_original_block_hash := encode(
        extensions.digest(
            convert_to(
                v_proposal.applied_original_block::text,
                'UTF8'
            ),
            'hex'
        ),
        'hex'
    );

    IF v_original_block_hash IS DISTINCT FROM
       v_proposal.source_block_hash THEN
        RAISE EXCEPTION
            'The stored original paragraph failed its integrity check.';
    END IF;

    -- -----------------------------------------------------
    -- 9. VERIFY ANCHOR TEXT AND LINK
    -- -----------------------------------------------------

    IF jsonb_typeof(v_current_block -> 'content')
       IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION
            'The applied paragraph has an invalid structure.';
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
    FROM jsonb_array_elements(v_current_block -> 'content')
         WITH ORDINALITY AS node(value, ordinality)
    WHERE node.value ->> 'type' = 'text';

    IF v_proposal.applied_anchor_end >
       char_length(v_paragraph_text) THEN
        RAISE EXCEPTION
            'The stored applied anchor offsets exceed the paragraph length.';
    END IF;

    IF substring(
        v_paragraph_text
        FROM v_proposal.applied_anchor_start + 1
        FOR v_proposal.applied_anchor_end -
            v_proposal.applied_anchor_start
    ) IS DISTINCT FROM v_proposal.anchor_text THEN
        RAISE EXCEPTION
            'The stored anchor no longer matches the applied paragraph.';
    END IF;

    SELECT count(*)::INTEGER
    INTO v_anchor_link_count
    FROM jsonb_array_elements(v_current_block -> 'content')
         AS node(value)
    WHERE node.value ->> 'type' = 'text'
      AND node.value ->> 'text' = v_proposal.anchor_text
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
            AND mark.value -> 'attrs' ->> 'href' =
                v_proposal.target_href
      );

    IF v_anchor_link_count <> 1 THEN
        RAISE EXCEPTION
            'The exact automated link could not be verified.';
    END IF;

    -- -----------------------------------------------------
    -- 10. RESTORE ONLY THE ORIGINAL PARAGRAPH
    -- -----------------------------------------------------

    v_restored_content :=
        private.internal_link_restore_paragraph(
            v_source.content,
            v_proposal.source_block_id,
            v_proposal.applied_original_block
        );

    IF public.article_content_image_refs(v_source.content)
       IS DISTINCT FROM
       public.article_content_image_refs(v_restored_content) THEN
        RAISE EXCEPTION
            'Rollback cannot change article image references.';
    END IF;

    -- -----------------------------------------------------
    -- 11. APPLY RESTORED CONTENT
    -- -----------------------------------------------------

    SELECT *
    INTO v_apply_result
    FROM public.apply_internal_link_content(
        v_proposal.source_article_id,
        p_expected_content_hash,
        v_restored_content
    );

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The rollback content update did not return a result.';
    END IF;

    -- -----------------------------------------------------
    -- 12. MARK PROPOSAL AS ROLLED BACK
    -- -----------------------------------------------------

    UPDATE private.internal_link_proposals
    SET
        status = 'rolled_back',
        rolled_back_at = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE id = p_proposal_id
      AND status = 'applied';

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The proposal could not be marked as rolled back.';
    END IF;

    -- -----------------------------------------------------
    -- 13. RECORD ROLLBACK EVENT
    -- -----------------------------------------------------

    INSERT INTO private.internal_link_events (
        job_id,
        proposal_id,
        event_type,
        details
    )
    VALUES (
        v_proposal.job_id,
        p_proposal_id,
        'link_rolled_back',
        jsonb_build_object(
            'source_article_id', v_proposal.source_article_id,
            'target_article_id', v_proposal.target_article_id,
            'source_block_id', v_proposal.source_block_id,
            'target_href', v_proposal.target_href,
            'anchor_text', v_proposal.anchor_text,
            'previous_content_hash', p_expected_content_hash,
            'article_updated_at', v_apply_result.updated_at
        )
    );

    RETURN p_proposal_id;
END;
$function$;

ALTER FUNCTION public.rollback_applied_internal_link_proposal(
    UUID, TEXT
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.rollback_applied_internal_link_proposal(
    UUID, TEXT
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.rollback_applied_internal_link_proposal(
    UUID, TEXT
) TO service_role;

COMMIT;
