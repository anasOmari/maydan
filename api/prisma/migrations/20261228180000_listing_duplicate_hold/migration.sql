ALTER TABLE "listings" ADD COLUMN "duplicate_of_id" UUID;
ALTER TABLE "listings" ADD COLUMN "duplicate_reason" TEXT;
