CREATE TABLE `portal_message` (
	`id` text PRIMARY KEY NOT NULL,
	`estimate_id` text NOT NULL,
	`user_id` text NOT NULL,
	`author` text NOT NULL,
	`author_name` text DEFAULT '' NOT NULL,
	`body` text NOT NULL,
	`request_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `portal_message_estimate_created_idx` ON `portal_message` (`estimate_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `portal_message_requestId_unique` ON `portal_message` (`request_id`);