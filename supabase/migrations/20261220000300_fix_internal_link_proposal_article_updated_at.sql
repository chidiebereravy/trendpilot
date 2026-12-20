BEGIN;

DO $migration$
DECLARE
    v_definition TEXT;
    v_old_field TEXT := 'v_apply_result.updated_at';
    v_new_field TEXT := 'v_apply_result.article_updated_at';
    v_occurrences INTEGER;
BEGIN
    -- Fix the Apply function.
    v_definition := pg_get_functiondef(
        'public.apply_approved_internal_link_proposal(uuid,text,jsonb)'::regprocedure
    );

    v_occurrences := (
        length(v_definition) -
        length(replace(v_definition, v_old_field, ''))
    ) / length(v_old_field);

    IF v_occurrences <> 1 THEN
        RAISE EXCEPTION
            'Expected exactly one incorrect timestamp reference in Apply; found %.',
            v_occurrences;
    END IF;

    v_definition := replace(
        v_definition,
        v_old_field,
        v_new_field
    );

    EXECUTE v_definition;

    -- Fix the Rollback function.
    v_definition := pg_get_functiondef(
        'public.rollback_applied_internal_link_proposal(uuid,text)'::regprocedure
    );

    v_occurrences := (
        length(v_definition) -
        length(replace(v_definition, v_old_field, ''))
    ) / length(v_old_field);

    IF v_occurrences <> 1 THEN
        RAISE EXCEPTION
            'Expected exactly one incorrect timestamp reference in Rollback; found %.',
            v_occurrences;
    END IF;

    v_definition := replace(
        v_definition,
        v_old_field,
        v_new_field
    );

    EXECUTE v_definition;
END;
$migration$;

COMMIT;