CREATE TABLE `invoice` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`revision_id` text,
	`number` text NOT NULL,
	`document_date` integer NOT NULL,
	`amount_minor` integer NOT NULL,
	`purpose` text NOT NULL,
	`status` text DEFAULT 'issued' NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`revision_id`) REFERENCES `estimate_revision`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_userId_number_unique` ON `invoice` (`user_id`,`number`);--> statement-breakpoint
CREATE INDEX `invoice_estimate_created_idx` ON `invoice` (`estimate_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `invoice_userId_documentDate_idx` ON `invoice` (`user_id`,`document_date`);