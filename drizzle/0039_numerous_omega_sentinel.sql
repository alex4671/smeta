CREATE TABLE `sales_followup` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`kind` text NOT NULL,
	`channel` text DEFAULT 'none' NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`source` text DEFAULT 'template' NOT NULL,
	`request_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sales_followup_requestId_unique` ON `sales_followup` (`request_id`);--> statement-breakpoint
CREATE INDEX `sales_followup_estimate_created_idx` ON `sales_followup` (`estimate_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `sales_followup_userId_created_idx` ON `sales_followup` (`user_id`,`created_at`);