-- T42: off-platform contact-leak hold evidence for the admin queue.
ALTER TABLE "listings" ADD COLUMN "contact_leak_type" TEXT;
ALTER TABLE "listings" ADD COLUMN "contact_leak_snippet" TEXT;
ALTER TABLE "listings" ADD COLUMN "contact_leak_approved" BOOLEAN NOT NULL DEFAULT false;
