-- Permiso nuevo del plugin para consultar avisos del banco (WDC-259). El recurso y los asistentes ya
-- registrados guardan la lista de permisos que PUEDEN pedir; sin esto el nuevo se rechaza. No concede
-- nada: cada persona lo acepta en su consentimiento, y los existentes no cambian.
UPDATE "oauth_resource" SET "allowedScopes" = array_append("allowedScopes", 'bank_notices:read')
WHERE 'finance:read' = ANY("allowedScopes") AND NOT 'bank_notices:read' = ANY("allowedScopes");

UPDATE "oauth_client" SET "scopes" = array_append("scopes", 'bank_notices:read')
WHERE 'finance:read' = ANY("scopes") AND NOT 'bank_notices:read' = ANY("scopes");
