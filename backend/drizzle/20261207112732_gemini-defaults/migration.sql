-- Point the seeded role presets and the Google provider at the Gemini models that are connected.
-- Guarded by the old default values, so a row someone changed on purpose is left alone, and it is a no-op on a fresh database
-- (the seed inserts the new values there).
UPDATE "settings_items"
SET "detail" = 'Gemini 3.5 Flash-Lite',
    "config" = jsonb_set("config", '{defaultModelId}', '"gemini-3.5-flash-lite"')
WHERE "kind" = 'roles'
  AND "id" IN ('architect', 'dev', 'qa', 'review', 'portal-review')
  AND "config"->>'defaultModelId' IN ('claude-opus', 'claude-sonnet', 'qwen3-coder', 'gpt');
--> statement-breakpoint
UPDATE "settings_items"
SET "detail" = 'Gemini',
    "config" = '{"models":[{"id":"gemini-3.5-flash-lite","label":"Gemini 3.5 Flash-Lite · Google"},{"id":"gemini-3-flash-preview","label":"Gemini 3 Flash (preview) · Google"}]}'::jsonb
WHERE "kind" = 'models'
  AND "id" = 'google'
  AND "config"->'models'->0->>'id' = 'gemini';
