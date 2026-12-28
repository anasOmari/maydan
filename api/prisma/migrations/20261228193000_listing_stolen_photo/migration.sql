-- T43: stolen/reused listing-photo hold evidence for the admin queue.
ALTER TABLE "listings" ADD COLUMN "stolen_photo_of_id" UUID;
ALTER TABLE "listings" ADD COLUMN "stolen_photo_phash" TEXT;
ALTER TABLE "listing_images" ADD COLUMN "stolen_of_id" UUID;
ALTER TABLE "listing_images" ADD COLUMN "stolen_approved" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "listing_images_phash_idx" ON "listing_images"("phash");
