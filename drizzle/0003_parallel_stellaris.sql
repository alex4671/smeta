ALTER TABLE `billing_event` ADD `state` text;--> statement-breakpoint
UPDATE `billing_event` SET `state` = 'claimed' WHERE `event_type` LIKE 'mail.%';--> statement-breakpoint
UPDATE `billing_event` SET `state` = 'processed' WHERE `state` IS NULL AND `processed_at` IS NOT NULL;--> statement-breakpoint
UPDATE `billing_event` SET `state` = 'received' WHERE `state` IS NULL;
