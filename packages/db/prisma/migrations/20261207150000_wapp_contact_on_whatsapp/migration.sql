-- Whether a customer's number is on WhatsApp, as WhatsApp said (docs/whatsapp.md, "Numbers on WhatsApp").
ALTER TABLE "wapp_contacts" ADD COLUMN "on_whatsapp_at" TIMESTAMP(3),
ADD COLUMN "whatsapp_checked_at" TIMESTAMP(3);

-- What WhatsApp already confirmed: a message to the customer delivered or read, or the customer wrote.
UPDATE "wapp_contacts" c
SET "on_whatsapp_at" = s."at"
FROM (
  SELECT "contact_id", max(coalesce("read_at", "delivered_at")) AS "at"
  FROM "wapp_messages"
  WHERE "contact_id" IS NOT NULL AND "direction" = 'out' AND "delivered_at" IS NOT NULL
  GROUP BY "contact_id"
) s
WHERE s."contact_id" = c."id";

UPDATE "wapp_contacts" SET "on_whatsapp_at" = greatest("on_whatsapp_at", "last_inbound_at") WHERE "last_inbound_at" IS NOT NULL;

-- The later answer wins: a number confirmed after WhatsApp said it wasn't on it, or the other way round.
UPDATE "wapp_contacts" SET "not_on_whatsapp_at" = NULL WHERE "on_whatsapp_at" IS NOT NULL AND "not_on_whatsapp_at" < "on_whatsapp_at";
UPDATE "wapp_contacts" SET "on_whatsapp_at" = NULL WHERE "on_whatsapp_at" IS NOT NULL AND "not_on_whatsapp_at" IS NOT NULL;
