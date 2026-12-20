-- The one-time admin setup code was removed (decision #45): administrators are made on the server with
-- `pnpm admin:promote <email>`. Drop the stored hash of any code that was still pending.
DELETE FROM "SystemSetting" WHERE "key" = 'auth.setupCodeHash';
