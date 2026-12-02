CREATE TABLE `price_item` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`normalized_name` text NOT NULL,
	`unit` text NOT NULL,
	`price_minor` integer DEFAULT 0 NOT NULL,
	`cost_minor` integer DEFAULT 0 NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`sku` text,
	`supplier` text,
	`favorite` integer DEFAULT false NOT NULL,
	`archived_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `price_item_owner_kind_name_unit_unique` ON `price_item` (`user_id`,`kind`,`normalized_name`,`unit`);--> statement-breakpoint
CREATE INDEX `price_item_userId_archivedAt_idx` ON `price_item` (`user_id`,`archived_at`);--> statement-breakpoint
CREATE INDEX `price_item_userId_category_idx` ON `price_item` (`user_id`,`category`);--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `price_item_id` text REFERENCES price_item(id) ON DELETE set null;