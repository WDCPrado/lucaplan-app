# Railway construye una imagen por check. No se monta la base de la app ni se entregan tokens.
FROM ghcr.io/gitleaks/gitleaks:v8.30.1 AS scanner
FROM node:24-trixie-slim AS checks
WORKDIR /repo
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@10 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
ARG CHECK
RUN case "$CHECK" in integracion) apt-get install -y --no-install-recommends postgresql-17 ;; calidad) true ;; *) exit 1 ;; esac
COPY --from=scanner /usr/bin/gitleaks /usr/local/bin/gitleaks
COPY . /source
RUN cp -a /source/. .
# El entorno base de Railway solo sirve de plantilla para PR.
ARG RAILWAY_ENVIRONMENT_NAME
ARG RAILWAY_GIT_COMMIT_SHA
RUN if [ "$RAILWAY_ENVIRONMENT_NAME" != checks ]; then sh checks/verificar.sh "$CHECK"; fi && touch /ok

FROM busybox:1.37
COPY --from=checks /ok /ok
CMD ["test", "-f", "/ok"]
