-- Remove the placeholder "SEO automation" entries seeded at first boot, as long as nothing reported to them.
DELETE FROM automations
WHERE key = 'seo-automation'
  AND external_ref IS NULL
  AND trigger_url = ''
  AND NOT EXISTS (SELECT 1 FROM runs WHERE runs.automation_id = automations.id);
