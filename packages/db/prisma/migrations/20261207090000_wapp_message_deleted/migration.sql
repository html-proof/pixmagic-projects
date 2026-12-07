-- WhatsApp message history: a message the store deleted from its history (docs/whatsapp.md,
-- "Deleting a message"). The row stays, its text and attachment cleared, so the daily limits,
-- the 30-day figures, campaign reports and the de-duplication of sends still count it; the
-- history no longer lists it. Who deleted it is also in the audit log.
ALTER TABLE "wapp_messages" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "wapp_messages" ADD COLUMN "deleted_by_user_id" TEXT;
