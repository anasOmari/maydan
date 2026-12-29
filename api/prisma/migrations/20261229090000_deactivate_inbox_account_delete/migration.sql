-- T81: owner deactivation is its own status (deleted_at is set with it);
-- browse/search/favorites only ever show status='active' rows.
ALTER TYPE "ListingStatus" ADD VALUE 'deactivated';
-- T82: chat inbox ordering + per-member read cursor.
ALTER TABLE "conversations" ADD COLUMN "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE "conversations" SET "updated_at" = "created_at";
CREATE INDEX "conversations_updated_at_idx" ON "conversations"("updated_at");
ALTER TABLE "conversation_members" ADD COLUMN "last_read_at" TIMESTAMPTZ;
CREATE INDEX "conversation_members_user_id_idx" ON "conversation_members"("user_id");
-- T83 needs no schema change: users.deleted_at / is_active, sessions,
-- refresh tokens and push tokens already exist.
ALTER TABLE "conversation_members" ADD CONSTRAINT "conversation_members_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_listing_id_fkey"
  FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
