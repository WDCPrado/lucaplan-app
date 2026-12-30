UPDATE "oauth_resource" SET "allowedScopes" = array_append("allowedScopes", 'bank_notices:evidence')
WHERE 'finance:read' = ANY("allowedScopes") AND NOT 'bank_notices:evidence' = ANY("allowedScopes");

UPDATE "oauth_client" SET "scopes" = array_append("scopes", 'bank_notices:evidence')
WHERE 'finance:read' = ANY("scopes") AND NOT 'bank_notices:evidence' = ANY("scopes");
