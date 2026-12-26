CREATE TABLE "data_deletion_request" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "data_deletion_request_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "data_deletion_request_userId_idx" ON "data_deletion_request"("userId");
-- Una sola solicitud pendiente por usuario (Prisma no expresa índices parciales).
CREATE UNIQUE INDEX "data_deletion_request_pending_key" ON "data_deletion_request"("userId")
    WHERE "cancelledAt" IS NULL AND "completedAt" IS NULL;
