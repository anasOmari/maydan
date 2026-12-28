-- T40: price before a suspicious price edit held for admin review.
ALTER TABLE "listings" ADD COLUMN "previous_price" DECIMAL(10,2);
