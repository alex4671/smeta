CREATE TABLE `estimate_payment` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`amount_minor` integer DEFAULT 0 NOT NULL,
	`paid_at` integer NOT NULL,
	`method` text DEFAULT 'other' NOT NULL,
	`status` text DEFAULT 'succeeded' NOT NULL,
	`provider` text,
	`provider_payment_id` text,
	`receipt_url` text,
	`comment` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_payment_estimate_paidAt_idx` ON `estimate_payment` (`estimate_id`,`paid_at`);--> statement-breakpoint
CREATE INDEX `estimate_payment_userId_createdAt_idx` ON `estimate_payment` (`user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_payment_provider_unique` ON `estimate_payment` (`provider`,`provider_payment_id`) WHERE "estimate_payment"."provider_payment_id" is not null;--> statement-breakpoint
CREATE TABLE `estimate_payment_milestone` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`kind` text DEFAULT 'stage' NOT NULL,
	`amount_minor` integer DEFAULT 0 NOT NULL,
	`due_date` integer NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_payment_milestone_estimate_due_idx` ON `estimate_payment_milestone` (`estimate_id`,`due_date`,`position`);--> statement-breakpoint
CREATE INDEX `estimate_payment_milestone_userId_idx` ON `estimate_payment_milestone` (`user_id`);