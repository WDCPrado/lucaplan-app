ALTER TABLE "email_mailbox" ADD COLUMN "lunaContextSince" TIMESTAMP(3);

UPDATE "oauth_resource" SET "allowedScopes" = array_append("allowedScopes", 'bank_notices:manage')
WHERE 'finance:read' = ANY("allowedScopes") AND NOT 'bank_notices:manage' = ANY("allowedScopes");

UPDATE "oauth_client" SET "scopes" = array_append("scopes", 'bank_notices:manage')
WHERE 'finance:read' = ANY("scopes") AND NOT 'bank_notices:manage' = ANY("scopes");
