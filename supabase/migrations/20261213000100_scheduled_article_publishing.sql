
BEGIN;

-- ============================================================
-- 1. Extend article write validation for the trusted scheduler.
--
-- The scheduler may perform exactly one transition:
-- scheduled -> published, and only after scheduled_at.
--
-- Normal authenticated-user rules remain unchanged.
-- ============================================================

CREATE OR REPLACE FUNCTION public.validate_article_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    actor_id UUID;
    actor_role TEXT;
    article_author_role TEXT;
    category_level TEXT;
    category_status TEXT;
    is_scheduled_worker BOOLEAN := FALSE;
BEGIN
    actor_id := auth.uid();

    -- The scheduler is trusted only when all three conditions
    -- are met: no user identity, service-role JWT, and the
    -- transaction-local flag set by the restricted RPC.
    is_scheduled_worker :=
        actor_id IS NULL
        AND COALESCE(auth.role(), '') = 'service_role'
        AND COALESCE(
            current_setting('app.scheduled_article_publisher', TRUE),
            ''
        ) = 'on';

    IF actor_id IS NULL AND NOT is_scheduled_worker THEN
        RAISE EXCEPTION 'An authenticated user is required.';
    END IF;

    IF NOT is_scheduled_worker THEN
        SELECT role
        INTO actor_role
        FROM public.profiles
        WHERE id = actor_id;

        IF actor_role IS NULL THEN
            RAISE EXCEPTION 'A valid application profile is required.';
        END IF;
    END IF;

    -- Keep existing category validation.
    SELECT level, status
    INTO category_level, category_status
    FROM public.categories
    WHERE id = NEW.category_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The selected article category does not exist.';
    END IF;

    IF category_level <> 'micro' THEN
        RAISE EXCEPTION 'Articles must belong to a micro niche.';
    END IF;

    -- Keep existing author-role validation.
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

        IF is_scheduled_worker THEN
            RAISE EXCEPTION
                'The scheduled publisher cannot create articles.';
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

        IF is_scheduled_worker THEN

            -- The worker may only publish an already-approved,
            -- due scheduled article.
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

            -- Protect article content and metadata. The worker
            -- must not change anything except the publication
            -- status. Timestamp fields are managed below.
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

            -- Authors cannot assign themselves editorial approval.
            NEW.reviewed_by := OLD.reviewed_by;
            NEW.reviewed_at := OLD.reviewed_at;

        ELSIF actor_role NOT IN ('editor', 'admin') THEN
            RAISE EXCEPTION
                'You do not have permission to modify articles.';
        END IF;

    END IF;

    -- Preserve the original editorial approval behavior.
    -- A scheduled -> published transition retains its approval.
    IF NEW.status IN ('published', 'scheduled') THEN

        IF TG_OP = 'INSERT'
           OR OLD.status NOT IN ('published', 'scheduled') THEN
            NEW.reviewed_by := actor_id;
            NEW.reviewed_at := NOW();
        END IF;

    END IF;

    -- Preserve the original publication timestamp management.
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
$$;


-- ============================================================
-- 2. Create the restricted scheduled publishing RPC.
--
-- Processes a bounded batch of due articles.
-- SKIP LOCKED prevents concurrent workers from processing
-- the same article.
-- ============================================================

CREATE OR REPLACE FUNCTION public.publish_due_scheduled_articles(
    p_batch_size INTEGER DEFAULT 25
)
RETURNS TABLE (
    id UUID,
    title TEXT,
    slug TEXT,
    author_id UUID,
    published_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN

    IF COALESCE(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION
            'Only the service role can execute scheduled publishing.'
            USING ERRCODE = '42501';
    END IF;

    -- Transaction-local: automatically reset when this RPC
    -- transaction finishes.
    PERFORM set_config(
        'app.scheduled_article_publisher',
        'on',
        TRUE
    );

    RETURN QUERY
    WITH due_articles AS (
        SELECT a.id
        FROM public.articles AS a
        WHERE a.status = 'scheduled'
          AND a.scheduled_at IS NOT NULL
          AND a.scheduled_at <= NOW()
        ORDER BY a.scheduled_at ASC, a.id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT LEAST(
            GREATEST(COALESCE(p_batch_size, 25), 1),
            100
        )
    )
    UPDATE public.articles AS a
    SET status = 'published'
    FROM due_articles AS due
    WHERE a.id = due.id
      AND a.status = 'scheduled'
      AND a.scheduled_at <= NOW()
    RETURNING
        a.id,
        a.title,
        a.slug,
        a.author_id,
        a.published_at,
        a.updated_at;

END;
$$;


-- ============================================================
-- 3. Restrict RPC execution to the service role.
-- ============================================================

REVOKE ALL
ON FUNCTION public.publish_due_scheduled_articles(INTEGER)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.publish_due_scheduled_articles(INTEGER)
TO service_role;

COMMIT;
