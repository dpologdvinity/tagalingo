-- AlterEnum
ALTER TYPE "AttemptKind" ADD VALUE 'LEGENDARY';

-- CreateTable
CREATE TABLE "UnitLegendary" (
    "userId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "achievedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnitLegendary_pkey" PRIMARY KEY ("userId","unitId")
);

-- AddForeignKey
ALTER TABLE "UnitLegendary" ADD CONSTRAINT "UnitLegendary_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnitLegendary" ADD CONSTRAINT "UnitLegendary_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

