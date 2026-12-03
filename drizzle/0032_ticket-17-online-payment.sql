CREATE TABLE `estimate_payment_refund` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`payment_id` text NOT NULL,
	`amount_minor` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`provider_refund_id` text,
	`idempotency_key` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`payment_id`) REFERENCES `estimate_payment`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_payment_refund_idempotency_unique` ON `estimate_payment_refund` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_payment_refund_provider_unique` ON `estimate_payment_refund` (`provider_refund_id`) WHERE "estimate_payment_refund"."provider_refund_id" is not null;--> statement-breakpoint
CREATE INDEX `estimate_payment_refund_payment_idx` ON `estimate_payment_refund` (`payment_id`);--> statement-breakpoint
CREATE INDEX `estimate_payment_refund_estimate_idx` ON `estimate_payment_refund` (`estimate_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `estimate_payment_refund_userId_idx` ON `estimate_payment_refund` (`user_id`);--> statement-breakpoint
ALTER TABLE `share_link` ADD `purpose` text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate_payment` ADD `milestone_id` text REFERENCES estimate_payment_milestone(id);--> statement-breakpoint
ALTER TABLE `estimate_payment` ADD `payer_email` text;--> statement-breakpoint
ALTER TABLE `estimate_payment` ADD `refunded_minor` integer DEFAULT 0 NOT NULL;