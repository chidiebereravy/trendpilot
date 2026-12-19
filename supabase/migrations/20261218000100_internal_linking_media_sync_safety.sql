
BEGIN;

-- Compare only the image references in an article document.
-- Text, hyperlinks, formatting, and other content changes
-- must not cause media usage records to be rebuilt.

CREATE OR REPLACE FUNCTION public.article_content_image_refs(
    p_content jsonb
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
    WITH RECURSIVE document_nodes(node) AS (
        SELECT COALESCE(p_content, 'null'::jsonb)

        UNION ALL

        SELECT child.node
        FROM document_nodes AS parent
        CROSS JOIN LATERAL jsonb_array_elements(
            CASE
                WHEN jsonb_typeof(parent.node->'content') = 'array'
                THEN parent.node->'content'
                ELSE '[]'::jsonb
            END
        ) AS child(node)
    ),
    image_refs AS (
        SELECT DISTINCT
            node->'attrs'->>'mediaId' AS media_id,
            node->'attrs'->>'objectPath' AS object_path
        FROM document_nodes
        WHERE node->>'type' = 'image'
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_array(media_id, object_path)
            ORDER BY media_id NULLS FIRST, object_path NULLS FIRST
        ),
        '[]'::jsonb
    )
    FROM image_refs;
$function$;

-- The helper is read-only and accepts only the supplied document.
REVOKE ALL ON FUNCTION public.article_content_image_refs(jsonb)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.article_content_image_refs(jsonb)
TO authenticated, service_role, postgres;

-- Replace the old combined trigger.
DROP TRIGGER IF EXISTS articles_sync_body_media_usage
ON public.articles;

-- New articles must always have their image usages synchronized.
CREATE TRIGGER articles_sync_body_media_usage
AFTER INSERT
ON public.articles
FOR EACH ROW
EXECUTE FUNCTION public.sync_article_body_media_usage();

-- Existing articles only need synchronization when their actual
-- image references change.
CREATE TRIGGER articles_sync_body_media_usage_on_image_change
AFTER UPDATE OF content
ON public.articles
FOR EACH ROW
WHEN (
    public.article_content_image_refs(OLD.content)
    IS DISTINCT FROM
    public.article_content_image_refs(NEW.content)
)
EXECUTE FUNCTION public.sync_article_body_media_usage();

COMMIT;
