-- Lotus add-on (+KES 50) on the Small and Large Acai Bowls already on the menu.
INSERT INTO "ItemOption" ("id", "menuItemId", "name", "type", "choices", "sortOrder")
SELECT md5(random()::text || m."id"), m."id", 'Lotus', 'SINGLE_SELECT', ARRAY['No lotus', 'With Lotus (+50)'], 0
FROM "MenuItem" m
WHERE m."name" IN ('Acai Bowl (Small)', 'Acai Bowl (Large)')
  AND NOT EXISTS (SELECT 1 FROM "ItemOption" o WHERE o."menuItemId" = m."id" AND o."name" = 'Lotus');
