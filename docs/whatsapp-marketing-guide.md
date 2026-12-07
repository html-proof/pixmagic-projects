# WhatsApp marketing: a guide for store owners

Everything below is on the **WhatsApp** page (sidebar → Marketing → WhatsApp). The engineering
details are in [whatsapp.md](whatsapp.md#marketing).

The page's menu has six entries; the pages that belong together are tabs at the top of each one:

| Menu | Its tabs |
| --- | --- |
| Overview | (one page: four numbers, what needs your attention, the latest messages) |
| Automations | Automations, Abandoned carts |
| Campaigns | Campaigns, Festival marketing |
| Customers | Customers, Segments, Website visitors |
| Messages | Messages, Analytics, Automation history |
| Settings | Settings, WhatsApp connection, Templates |

The **Overview** lists only what needs you (a connection that dropped, an automation that can't send,
failed or held messages, the daily limit nearly used up, automations still in test mode), or says
nothing does. The connection's details and the 7- and 30-day counts are under **More detail** at the
bottom.

## Before you start

1. **Connect WhatsApp** (WhatsApp connection). Either scan a QR code with your phone, like
   WhatsApp Web, or use Meta's official Cloud API. A linked phone is quick but isn't Meta's business
   API: keep campaigns small and only to people who agreed. On the Cloud API, Meta must approve each
   message template before it can be sent; Settings shows what each way can and can't do.
2. **Finish the four setup steps**: your settings, then verify your own number and send yourself a
   test. Automations can't be switched on until this is done.

## The quickest way: Get started

Open **Get started**, pick what you want and follow the five steps:

| Pick | What you get |
| --- | --- |
| Recover abandoned carts | Two reminders: an hour after a checkout is left, then a last call a day later |
| Welcome new customers | A hello when someone creates an account |
| Send order updates | An order confirmation, and the tracking link when it ships |
| Christmas / New Year campaign | A festive offer, saved as a draft |
| Promote new products | A message with a link to the new product, saved as a draft |
| Re-engage previous customers | A code for people who haven't ordered in 90 days, saved as a draft |

You can change the words and the waits. At the end, automations are **switched on in test mode**:
every message goes to your own verified number, so you see exactly what customers will get. Switch
test mode off on the **Automations** tab when you're happy. Campaigns are only **drafts**: nothing is
sent until you launch them.

## Abandoned carts

When a customer gives their number at checkout and doesn't finish, a cart reminder can message them.
The **Abandoned carts** tab lists those checkouts (from the moment a cart reminder is switched on),
the reminders each one got, and what happened:

- **Recovered**: they bought after a reminder reached them. Its order counts as recovered revenue.
- **Completed**: they bought before any reminder went. Not counted as WhatsApp's.
- **Open**: not finished yet.

Buying, or the customer replying STOP, cancels any reminder still waiting. Each reminder goes once
per checkout.

## Campaigns

A campaign goes only to customers who **agreed to marketing messages** and haven't opted out. You
always see and confirm the exact number of people before it goes. You can give it:

- a **discount code** (create it in Shopify first): orders using it are credited to the campaign;
- a **link** to a page of your store;
- what it **cost** you, to see the return on it.

You can **pause** a campaign that is sending (what hasn't gone waits) and **resume** it later. A
campaign paused for 14 days is cancelled, so an old offer never goes out by surprise.

## Festival marketing

A calendar of the next 12 months: Christmas, New Year, Valentine's Day, Easter, Mother's and Father's
Day (on your country's date), Black Friday, Cyber Monday, Diwali, Onam and Vishu, each with a ready
message. Diwali, Onam and Vishu follow the lunar calendar, so their dates are marked approximate:
check them locally. Add your own events (a store birthday, a summer sale). **Plan a campaign** starts
Get started with that festival's message.

## Segments

Saved groups of customers for campaigns, such as "Big spenders", "Haven't ordered in 90 days",
"Left a checkout this week" or "Bought the linen shirt". Each shows how many people it has today. A
segment only narrows who gets a campaign; it never adds anyone who hasn't agreed to marketing.

## Your customers' WhatsApp numbers

**Customers** lists each customer's name and whole number (for team members allowed to "View
contact information"). It opens on the numbers **verified on WhatsApp**: the customer wrote to you,
or WhatsApp reported a message to them delivered. The other tabs show the numbers **not checked
yet** and those WhatsApp said are **not on WhatsApp** (nothing is sent to those).

With a linked phone, **Check numbers on WhatsApp** asks WhatsApp about the numbers not checked yet:
up to 50 at a time and 250 a day. More would put your phone at risk of a ban, since WhatsApp blocks
phones that look up numbers in bulk. On Meta's Cloud API there is no such check: a number is
verified once the customer writes or a message to them is delivered.

## Website visitors

How many people visited your store, how far they got and what they left in their carts, from
bizinsights' Shopify pixel (only shoppers who allowed analytics). **Visitors are anonymous: they
can't be messaged on WhatsApp.** A visitor's number is never looked up or guessed. A shopper becomes reachable only
by giving their number at checkout (then they appear under Abandoned carts) or by writing to you.

## Analytics: what WhatsApp earned

Messages sent, delivered, read and failed, replies and opt-outs, day by day, and the orders credited
to WhatsApp, in three kinds:

- **Directly from a campaign**: the order used the campaign's discount code.
- **Through a tracked link**: the customer opened the link in the message, then ordered.
- **After a message (not attributed)**: they ordered within 7 days of a message, with neither. Shown
  separately, because they might have ordered anyway; it is never added to WhatsApp's revenue.

To count link clicks, turn on **Count clicks on links in messages** in Settings. Links then go
through a short bizinsights address that forwards to your store (only ever to your store), and
counts a click only when a person opens it, not WhatsApp's link preview.

## Customers, history and timelines

- **Customers**: who agreed to what, and when. **Timeline** shows one customer's messages, consent
  changes, carts, orders and link clicks in order.
- **Automation history**: every time an automation was triggered, and why a message wasn't sent when
  it wasn't (no consent, outside sending hours, already bought…).

## Good practice

- Only message people who agreed, and always include how to stop (the templates check this).
- Keep test mode on until a message reads right on your own phone.
- From a linked phone, send campaigns to small groups: WhatsApp can restrict a number that sends
  unwanted bulk messages.
