
BEGIN;

-- =========================================================
-- 1. EXTEND ARTICLE WRITE AUTHORIZATION
-- =========================================================

CREATE OR REPLACE FUNCTION public.validate_article_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    actor_id UUID;
    actor_role TEXT;
    article_author_role TEXT;
    category_level TEXT;
    category_status TEXT;

    is_scheduled_worker BOOLEAN := FALSE;
    is_internal_link_worker BOOLEAN := FALSE;
BEGIN
    actor_id := auth.uid();

    -- Scheduled publisher authorization.
    is_scheduled_worker :=
        actor_id IS NULL
        AND COALESCE(auth.role(), '') = 'service_role'
        AND COALESCE(
            current_setting('app.scheduled_article_publisher', TRUE),
            ''
        ) = 'on';

    -- Internal-link worker authorization.
    is_internal_link_worker :=
        actor_id IS NULL
        AND COALESCE(auth.role(), '') = 'service_role'
        AND COALESCE(
            current_setting('app.internal_link_worker', TRUE),
            ''
        ) = 'on';

    -- A worker must not inherit both authorization paths.
    IF is_scheduled_worker AND is_internal_link_worker THEN
        RAISE EXCEPTION
            'Conflicting background worker authorization.';
    END IF;

    IF actor_id IS NULL
       AND NOT is_scheduled_worker
       AND NOT is_internal_link_worker THEN
        RAISE EXCEPTION
            'An authenticated user is required.';
    END IF;

    IF NOT is_scheduled_worker
       AND NOT is_internal_link_worker THEN

        SELECT role
        INTO actor_role
        FROM public.profiles
        WHERE id = actor_id;

        IF actor_role IS NULL THEN
            RAISE EXCEPTION
                'A valid application profile is required.';
        END IF;
    END IF;

    -- Preserve existing category validation.
    SELECT level, status
    INTO category_level, category_status
    FROM public.categories
    WHERE id = NEW.category_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The selected article category does not exist.';
    END IF;

    IF category_level <> 'micro' THEN
        RAISE EXCEPTION
            'Articles must belong to a micro niche.';
    END IF;

    -- Preserve existing article-author validation.
    SELECT role
    INTO article_author_role
    FROM public.profiles
    WHERE id = NEW.author_id;

    IF article_author_role IS NULL
       OR article_author_role NOT IN ('author', 'editor', 'admin') THEN
        RAISE EXCEPTION
            'The selected author does not have an eligible editorial role.';
    END IF;

    IF NEW.status IN ('published', 'scheduled')
       AND category_status <> 'published' THEN
        RAISE EXCEPTION
            'Articles cannot be published or scheduled in an unpublished micro niche.';
    END IF;

    IF TG_OP = 'INSERT' THEN

        IF is_scheduled_worker OR is_internal_link_worker THEN
            RAISE EXCEPTION
                'Background workers cannot create articles.';
        END IF;

        NEW.created_by := actor_id;

        IF actor_role = 'author' THEN

            IF NEW.author_id <> actor_id THEN
                RAISE EXCEPTION
                    'Authors can only create articles under their own profile.';
            END IF;

            IF NEW.status NOT IN ('draft', 'in_review') THEN
                RAISE EXCEPTION
                    'Authors can only create drafts or submit articles for review.';
            END IF;

        ELSIF actor_role NOT IN ('editor', 'admin') THEN
            RAISE EXCEPTION
                'You do not have permission to create articles.';
        END IF;

    ELSE

        -- Preserve the original creator.
        NEW.created_by := OLD.created_by;

        IF is_internal_link_worker THEN

            -- Internal linking is restricted to published,
            -- indexable articles. It cannot publish, unpublish,
            -- archive, or change indexing eligibility.
            IF OLD.status IS DISTINCT FROM 'published'
               OR NEW.status IS DISTINCT FROM 'published'
               OR OLD.no_index IS DISTINCT FROM FALSE
               OR NEW.no_index IS DISTINCT FROM FALSE THEN
                RAISE EXCEPTION
                    'The internal-link worker can only modify published, indexable articles.';
            END IF;

            -- Content is the ONLY article field this worker
            -- may change. updated_at is managed by its trigger.
            IF NEW.id IS DISTINCT FROM OLD.id
               OR NEW.title IS DISTINCT FROM OLD.title
               OR NEW.slug IS DISTINCT FROM OLD.slug
               OR NEW.excerpt IS DISTINCT FROM OLD.excerpt
               OR NEW.category_id IS DISTINCT FROM OLD.category_id
               OR NEW.author_id IS DISTINCT FROM OLD.author_id
               OR NEW.created_by IS DISTINCT FROM OLD.created_by
               OR NEW.status IS DISTINCT FROM OLD.status
               OR NEW.featured_image_path IS DISTINCT FROM OLD.featured_image_path
               OR NEW.seo_title IS DISTINCT FROM OLD.seo_title
               OR NEW.seo_description IS DISTINCT FROM OLD.seo_description
               OR NEW.focus_keyword IS DISTINCT FROM OLD.focus_keyword
               OR NEW.canonical_url IS DISTINCT FROM OLD.canonical_url
               OR NEW.no_index IS DISTINCT FROM OLD.no_index
               OR NEW.published_at IS DISTINCT FROM OLD.published_at
               OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
               OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
               OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
               OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN

                RAISE EXCEPTION
                    'The internal-link worker cannot modify article metadata.';
            END IF;

        ELSIF is_scheduled_worker THEN

            -- Preserve existing scheduled publisher restrictions.
            IF TG_OP <> 'UPDATE'
               OR OLD.status <> 'scheduled'
               OR NEW.status <> 'published' THEN
                RAISE EXCEPTION
                    'The scheduled publisher can only publish scheduled articles.';
            END IF;

            IF OLD.scheduled_at IS NULL
               OR OLD.scheduled_at > NOW() THEN
                RAISE EXCEPTION
                    'The scheduled article is not yet due for publication.';
            END IF;

            IF OLD.reviewed_by IS NULL
               OR OLD.reviewed_at IS NULL
               OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
               OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at THEN
                RAISE EXCEPTION
                    'The scheduled article must retain its editorial approval.';
            END IF;

            IF NEW.id IS DISTINCT FROM OLD.id
               OR NEW.title IS DISTINCT FROM OLD.title
               OR NEW.slug IS DISTINCT FROM OLD.slug
               OR NEW.excerpt IS DISTINCT FROM OLD.excerpt
               OR NEW.content IS DISTINCT FROM OLD.content
               OR NEW.category_id IS DISTINCT FROM OLD.category_id
               OR NEW.author_id IS DISTINCT FROM OLD.author_id
               OR NEW.created_by IS DISTINCT FROM OLD.created_by
               OR NEW.featured_image_path IS DISTINCT FROM OLD.featured_image_path
               OR NEW.seo_title IS DISTINCT FROM OLD.seo_title
               OR NEW.seo_description IS DISTINCT FROM OLD.seo_description
               OR NEW.focus_keyword IS DISTINCT FROM OLD.focus_keyword
               OR NEW.canonical_url IS DISTINCT FROM OLD.canonical_url
               OR NEW.no_index IS DISTINCT FROM OLD.no_index
               OR NEW.published_at IS DISTINCT FROM OLD.published_at
               OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
               OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
                RAISE EXCEPTION
                    'The scheduled publisher cannot modify article content or metadata.';
            END IF;

        ELSIF actor_role = 'author' THEN

            IF OLD.author_id <> actor_id
               OR NEW.author_id <> OLD.author_id THEN
                RAISE EXCEPTION
                    'Authors can only edit their own articles.';
            END IF;

            IF NEW.status NOT IN ('draft', 'in_review') THEN
                RAISE EXCEPTION
                    'Authors cannot publish, schedule or archive articles.';
            END IF;

            NEW.reviewed_by := OLD.reviewed_by;
            NEW.reviewed_at := OLD.reviewed_at;

        ELSIF actor_role NOT IN ('editor', 'admin') THEN
            RAISE EXCEPTION
                'You do not have permission to modify articles.';
        END IF;

    END IF;

    -- Preserve original editorial approval behavior.
    IF NEW.status IN ('published', 'scheduled') THEN

        IF TG_OP = 'INSERT'
           OR OLD.status NOT IN ('published', 'scheduled') THEN
            NEW.reviewed_by := actor_id;
            NEW.reviewed_at := NOW();
        END IF;

    END IF;

    -- Preserve original publication timestamp management.
    IF NEW.status = 'published' THEN

        IF TG_OP = 'INSERT' THEN
            NEW.published_at := COALESCE(NEW.published_at, NOW());

        ELSIF OLD.status <> 'published' THEN
            NEW.published_at := NOW();

        ELSE
            NEW.published_at := COALESCE(NEW.published_at, NOW());
        END IF;

        NEW.scheduled_at := NULL;

    ELSIF NEW.status = 'scheduled' THEN

        IF NEW.scheduled_at IS NULL
           OR NEW.scheduled_at <= NOW() THEN
            RAISE EXCEPTION
                'A scheduled article must have a future publication time.';
        END IF;

        NEW.published_at := NULL;

    ELSIF NEW.status IN ('draft', 'in_review') THEN

        NEW.published_at := NULL;
        NEW.scheduled_at := NULL;

    ELSIF NEW.status = 'archived' THEN

        NEW.scheduled_at := NULL;

    END IF;

    RETURN NEW;
END;
$function$;

ALTER FUNCTION public.validate_article_write()
OWNER TO postgres;

GRANT EXECUTE ON FUNCTION public.validate_article_write()
TO postgres, service_role;


-- =========================================================
-- 2. SECURE CONTENT APPLICATION RPC
-- =========================================================

CREATE OR REPLACE FUNCTION public.apply_internal_link_content(
    p_article_id UUID,
    p_expected_content_hash TEXT,
    p_new_content JSONB
)
RETURNS TABLE (
    article_id UUID,
    article_slug TEXT,
    article_updated_at TIMESTAMPTZ,
    content_hash TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_current_content JSONB;
    v_current_hash TEXT;
    v_new_hash TEXT;
    v_article_slug TEXT;
    v_updated_at TIMESTAMPTZ;
BEGIN

    -- Only a service-role request without a user identity
    -- may execute this RPC.
    IF auth.uid() IS NOT NULL
       OR COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION
            'Service-role authorization is required.';
    END IF;

    IF p_article_id IS NULL THEN
        RAISE EXCEPTION
            'An article ID is required.';
    END IF;

    IF p_expected_content_hash IS NULL
       OR p_expected_content_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION
            'A valid expected SHA-256 content hash is required.';
    END IF;

    -- Validate the outer TipTap document structure.
    -- Full articleDocumentSchema validation remains in the worker.
    IF p_new_content IS NULL
        OR jsonb_typeof(p_new_content) IS DISTINCT FROM 'object'
        OR p_new_content ->> 'type' IS DISTINCT FROM 'doc'
        OR jsonb_typeof(p_new_content -> 'content') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION
            'The supplied content must be a valid TipTap document.';
    END IF;

    IF octet_length(
        convert_to(p_new_content::text, 'UTF8')
    ) > 1048576 THEN
        RAISE EXCEPTION
            'Article content exceeds the 1 MiB limit.';
    END IF;

    -- Lock the article before checking its content version.
    SELECT
        a.content,
        a.slug,
        a.updated_at
    INTO
        v_current_content,
        v_article_slug,
        v_updated_at
    FROM public.articles AS a
    WHERE a.id = p_article_id
      AND a.status = 'published'
      AND a.no_index IS FALSE
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The article does not exist or is not eligible for internal linking.';
    END IF;

    -- Hash using PostgreSQL JSONB serialization.
    v_current_hash := encode(
        extensions.digest(
            convert_to(v_current_content::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    -- Prevent stale proposals from overwriting newer edits.
    IF v_current_hash IS DISTINCT FROM p_expected_content_hash THEN
        RAISE EXCEPTION
            'Article content has changed. Reanalysis is required.'
            USING ERRCODE = '40001';
    END IF;

    IF v_current_content IS NOT DISTINCT FROM p_new_content THEN
        RAISE EXCEPTION
            'The supplied article content contains no changes.';
    END IF;

    v_new_hash := encode(
        extensions.digest(
            convert_to(p_new_content::text, 'UTF8'),
            'sha256'
        ),
        'hex'
    );

    -- Activate the narrowly scoped validator branch for
    -- this transaction only.
    PERFORM pg_catalog.set_config(
        'app.internal_link_worker',
        'on',
        TRUE
    );

    -- Update content only.
    -- Existing triggers manage updated_at and media synchronization.
    UPDATE public.articles AS a
    SET content = p_new_content
    WHERE a.id = p_article_id
      AND a.status = 'published'
      AND a.no_index IS FALSE
    RETURNING
        a.id,
        a.slug,
        a.updated_at
    INTO
        article_id,
        v_article_slug,
        v_updated_at;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'The article could not be updated.';
    END IF;

    RETURN QUERY
    SELECT
        p_article_id,
        v_article_slug,
        v_updated_at,
        v_new_hash;

END;
$function$;

ALTER FUNCTION public.apply_internal_link_content(
    UUID,
    TEXT,
    JSONB
)
OWNER TO postgres;

REVOKE ALL ON FUNCTION public.apply_internal_link_content(
    UUID,
    TEXT,
    JSONB
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.apply_internal_link_content(
    UUID,
    TEXT,
    JSONB
)
TO service_role;

COMMIT;
