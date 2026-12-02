CREATE TABLE "holiday" (
  "date" DATE NOT NULL,
  "name" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'boostr',
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "holiday_pkey" PRIMARY KEY ("date")
);
