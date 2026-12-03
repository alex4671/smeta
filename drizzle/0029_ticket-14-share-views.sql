CREATE TABLE `share_view` (
	`id` text PRIMARY KEY NOT NULL,
	`estimate_id` text NOT NULL,
	`viewed_at` integer NOT NULL,
	`referrer` text,
	`user_agent` text,
	`ip_hash` text,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `share_view_estimate_viewed_idx` ON `share_view` (`estimate_id`,`viewed_at`);