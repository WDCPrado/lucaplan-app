#!/bin/sh
set -eu

# Sin argumentos, reproducir los dos trabajos de Railway sobre una copia aislada.
if [ "$#" -eq 0 ]; then
  for check in calidad integracion; do
    docker build -f checks/Dockerfile --build-arg CHECK="$check" --build-arg RAILWAY_GIT_COMMIT_SHA="$(date +%s)" .
  done
  exit 0
fi

export DATABASE_URL=postgresql://postgres@127.0.0.1:5432/card_correction_test
pnpm exec prisma generate
case "$1" in
  calidad)
    unset RAILWAY_ENVIRONMENT_NAME
    pnpm check:arquitectura
    pnpm typecheck
    pnpm test
    pnpm lint
    pnpm audit --prod --audit-level high
    gitleaks dir --config .gitleaks.toml --redact --no-banner /source
    ;;
  integracion)
    # PostgreSQL es efímero y escucha solo dentro de esta construcción.
    export PATH="/usr/lib/postgresql/17/bin:$PATH"
    runuser -u postgres -- initdb -D /tmp/db -A trust >/dev/null
    runuser -u postgres -- pg_ctl -D /tmp/db -o '-h 127.0.0.1 -k /tmp' -w start
    trap 'runuser -u postgres -- pg_ctl -D /tmp/db -m fast -w stop' EXIT
    for db in card_correction_test loan_correction_test reimbursement_test data_deletion_test user_settings_test; do
      createdb -h 127.0.0.1 -U postgres "$db"
      export DATABASE_URL="postgresql://postgres@127.0.0.1:5432/$db"
      pnpm exec prisma migrate deploy
      case "$db" in
        card_correction_test)
          export RAILWAY_ENVIRONMENT_NAME=lucaplan-pr-1 SEED_STRICT=true
          node scripts/seed.ts
          node scripts/seed.ts
          node checks/auth.ts
          VERIFY_CARD_DEMO_SEED=1 INSTALLMENT_TEST_DATABASE_URL="$DATABASE_URL" node scripts/verify-card-reconciliation.ts
          node scripts/verify-bank-notices.ts
          node scripts/verify-chat-views.ts
          node scripts/verify-third-party-funds.ts
          node scripts/verify-mcp-reconciliation.ts
          ;;
        loan_correction_test)
          INSTALLMENT_TEST_DATABASE_URL="$DATABASE_URL" node scripts/verify-loan-reconciliation.ts
          ;;
        reimbursement_test)
          REIMBURSEMENT_TEST_DATABASE_URL="$DATABASE_URL" node scripts/verify-reimbursement-budgets.ts
          ;;
        data_deletion_test)
          DATA_DELETION_TEST_DATABASE_URL="$DATABASE_URL" node scripts/verify-data-deletion.ts
          ;;
        user_settings_test)
          USER_SETTINGS_TEST_DATABASE_URL="$DATABASE_URL" node scripts/verify-user-settings.ts
          ;;
      esac
    done
    ;;
  *) exit 1 ;;
esac
