CREATE TABLE `product_event` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text,
	`occurred_at` integer NOT NULL,
	`dedupe_key` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_event_dedupeKey_unique` ON `product_event` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `product_event_name_occurred_idx` ON `product_event` (`name`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `product_event_estimate_name_idx` ON `product_event` (`estimate_id`,`name`);--> statement-breakpoint
CREATE INDEX `product_event_user_occurred_idx` ON `product_event` (`user_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `product_event_occurred_idx` ON `product_event` (`occurred_at`);--> statement-breakpoint
-- Backfill the events that already exist in the domain tables. The dedupe key
-- is the row id, so a second migration run (or a trigger over an old row)
-- cannot insert a duplicate.
INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
SELECT 'estimate.created:' || `id`, 'estimate.created', `user_id`, `id`, `created_at`, 'estimate.created:' || `id`
FROM `estimate`;--> statement-breakpoint
INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
SELECT 'estimate.sent:' || `id`, 'estimate.sent', `user_id`, `id`, `sent_at`, 'estimate.sent:' || `id`
FROM `estimate` WHERE `sent_at` IS NOT NULL;--> statement-breakpoint
INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
SELECT 'estimate.viewed:' || `id`, 'estimate.viewed', `user_id`, `id`, `viewed_at`, 'estimate.viewed:' || `id`
FROM `estimate` WHERE `viewed_at` IS NOT NULL;--> statement-breakpoint
INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
SELECT 'estimate.approved:' || `id`, 'estimate.approved', `user_id`, `id`, `approved_at`, 'estimate.approved:' || `id`
FROM `estimate` WHERE `approved_at` IS NOT NULL;--> statement-breakpoint
INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
SELECT 'estimate.payment:' || `id`, 'estimate.payment_received', `user_id`, `estimate_id`, `paid_at`, 'estimate.payment:' || `id`
FROM `estimate_payment`
WHERE `status` = 'succeeded' AND `amount_minor` - `refunded_minor` > 0;--> statement-breakpoint
INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
SELECT 'estimate.act:' || `id`, 'estimate.act_issued', `user_id`, `estimate_id`, `created_at`, 'estimate.act:' || `id`
FROM `estimate_act` WHERE `estimate_id` IS NOT NULL;--> statement-breakpoint

-- Every creation path (blank, template, copy, AI, floor plan) inserts a row
-- here, so one trigger covers all of them. Status writes set the timestamp
-- columns; the conditional inserts below make a seeded row look the same.
CREATE TRIGGER `product_event_estimate_insert`
AFTER INSERT ON `estimate`
BEGIN
  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  VALUES ('estimate.created:' || NEW.`id`, 'estimate.created', NEW.`user_id`, NEW.`id`, NEW.`created_at`, 'estimate.created:' || NEW.`id`);

  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  SELECT 'estimate.sent:' || NEW.`id`, 'estimate.sent', NEW.`user_id`, NEW.`id`, NEW.`sent_at`, 'estimate.sent:' || NEW.`id`
  WHERE NEW.`sent_at` IS NOT NULL;

  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  SELECT 'estimate.viewed:' || NEW.`id`, 'estimate.viewed', NEW.`user_id`, NEW.`id`, NEW.`viewed_at`, 'estimate.viewed:' || NEW.`id`
  WHERE NEW.`viewed_at` IS NOT NULL;

  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  SELECT 'estimate.approved:' || NEW.`id`, 'estimate.approved', NEW.`user_id`, NEW.`id`, NEW.`approved_at`, 'estimate.approved:' || NEW.`id`
  WHERE NEW.`approved_at` IS NOT NULL;
END;--> statement-breakpoint

CREATE TRIGGER `product_event_estimate_sent`
AFTER UPDATE OF `sent_at` ON `estimate`
WHEN NEW.`sent_at` IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  VALUES ('estimate.sent:' || NEW.`id`, 'estimate.sent', NEW.`user_id`, NEW.`id`, NEW.`sent_at`, 'estimate.sent:' || NEW.`id`);
END;--> statement-breakpoint

CREATE TRIGGER `product_event_estimate_viewed`
AFTER UPDATE OF `viewed_at` ON `estimate`
WHEN NEW.`viewed_at` IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  VALUES ('estimate.viewed:' || NEW.`id`, 'estimate.viewed', NEW.`user_id`, NEW.`id`, NEW.`viewed_at`, 'estimate.viewed:' || NEW.`id`);
END;--> statement-breakpoint

CREATE TRIGGER `product_event_estimate_approved`
AFTER UPDATE OF `approved_at` ON `estimate`
WHEN NEW.`approved_at` IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  VALUES ('estimate.approved:' || NEW.`id`, 'estimate.approved', NEW.`user_id`, NEW.`id`, NEW.`approved_at`, 'estimate.approved:' || NEW.`id`);
END;--> statement-breakpoint

-- An online payment starts as pending and becomes succeeded on the provider
-- webhook, so the update trigger is as important as the insert one. A refund
-- leaves the received-money event in place; the funnel records the moment the
-- customer paid, not the current net of a later refund.
CREATE TRIGGER `product_event_payment_insert`
AFTER INSERT ON `estimate_payment`
WHEN NEW.`status` = 'succeeded' AND NEW.`amount_minor` - NEW.`refunded_minor` > 0
BEGIN
  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  VALUES ('estimate.payment:' || NEW.`id`, 'estimate.payment_received', NEW.`user_id`, NEW.`estimate_id`, NEW.`paid_at`, 'estimate.payment:' || NEW.`id`);
END;--> statement-breakpoint

CREATE TRIGGER `product_event_payment_update`
AFTER UPDATE OF `status`, `refunded_minor` ON `estimate_payment`
WHEN NEW.`status` = 'succeeded' AND NEW.`amount_minor` - NEW.`refunded_minor` > 0
BEGIN
  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  VALUES ('estimate.payment:' || NEW.`id`, 'estimate.payment_received', NEW.`user_id`, NEW.`estimate_id`, NEW.`paid_at`, 'estimate.payment:' || NEW.`id`);
END;--> statement-breakpoint

CREATE TRIGGER `product_event_act_insert`
AFTER INSERT ON `estimate_act`
WHEN NEW.`estimate_id` IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO `product_event` (`id`, `name`, `user_id`, `estimate_id`, `occurred_at`, `dedupe_key`)
  VALUES ('estimate.act:' || NEW.`id`, 'estimate.act_issued', NEW.`user_id`, NEW.`estimate_id`, NEW.`created_at`, 'estimate.act:' || NEW.`id`);
END;
