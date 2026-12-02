CREATE TABLE `share_link` (
	`id` text PRIMARY KEY NOT NULL,
	`estimate_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_link_tokenHash_unique` ON `share_link` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `share_link_estimateId_active_unique` ON `share_link` (`estimate_id`) WHERE "share_link"."revoked_at" is null;