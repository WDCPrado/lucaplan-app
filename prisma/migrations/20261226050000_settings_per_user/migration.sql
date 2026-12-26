-- Los ajustes que compartían todas las cuentas pasan a ser de cada persona (WDC-258). Cada cuenta
-- existente parte con los valores que ve hoy. Las filas originales se conservan.
INSERT INTO "user_setting" ("userId", "key", "value", "updatedAt")
SELECT u."id", a."key", a."value", CURRENT_TIMESTAMP
FROM "user" u CROSS JOIN "app_setting" a
WHERE a."key" IN ('budget_period_mode', 'pace_frequency', 'due_days')
   OR starts_with(a."key", 'card_closing:')
ON CONFLICT DO NOTHING;

INSERT INTO "user_setting" ("userId", "key", "value", "updatedAt")
SELECT u."id", 'budget_alerts',
       COALESCE((SELECT string_agg(b."percent"::text, ',' ORDER BY b."percent") FROM "budget_alert" b), ''),
       CURRENT_TIMESTAMP
FROM "user" u
ON CONFLICT DO NOTHING;
