CREATE TABLE `estimate_attachment` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`section_id` text,
	`item_id` text,
	`kind` text DEFAULT 'other' NOT NULL,
	`storage_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`client_visible` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`section_id`) REFERENCES `estimate_section`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`item_id`) REFERENCES `estimate_item`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_attachment_storageKey_unique` ON `estimate_attachment` (`storage_key`);--> statement-breakpoint
CREATE INDEX `estimate_attachment_estimateId_created_idx` ON `estimate_attachment` (`estimate_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `estimate_attachment_userId_idx` ON `estimate_attachment` (`user_id`);--> statement-breakpoint
CREATE INDEX `estimate_attachment_estimate_visible_idx` ON `estimate_attachment` (`estimate_id`,`client_visible`);