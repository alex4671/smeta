CREATE TABLE `estimate_procurement_item` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`item_id` text,
	`status` text DEFAULT 'needed' NOT NULL,
	`quantity_milli` integer,
	`supplier` text,
	`note` text DEFAULT '' NOT NULL,
	`snapshot_name` text NOT NULL,
	`snapshot_unit` text NOT NULL,
	`snapshot_category` text DEFAULT '' NOT NULL,
	`snapshot_supplier` text,
	`snapshot_quantity_milli` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `estimate_item`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_procurement_item_estimate_item_unique` ON `estimate_procurement_item` (`estimate_id`,`item_id`) WHERE "estimate_procurement_item"."item_id" is not null;--> statement-breakpoint
CREATE INDEX `estimate_procurement_item_estimate_idx` ON `estimate_procurement_item` (`estimate_id`);--> statement-breakpoint
CREATE INDEX `estimate_procurement_item_userId_idx` ON `estimate_procurement_item` (`user_id`);--> statement-breakpoint
CREATE INDEX `estimate_procurement_item_itemId_idx` ON `estimate_procurement_item` (`item_id`);--> statement-breakpoint
CREATE TABLE `estimate_procurement_offer` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`procurement_item_id` text NOT NULL,
	`supplier` text NOT NULL,
	`price_minor` integer NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`procurement_item_id`) REFERENCES `estimate_procurement_item`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_procurement_offer_item_idx` ON `estimate_procurement_offer` (`procurement_item_id`,`price_minor`);--> statement-breakpoint
CREATE INDEX `estimate_procurement_offer_estimate_idx` ON `estimate_procurement_offer` (`estimate_id`);--> statement-breakpoint
CREATE INDEX `estimate_procurement_offer_userId_idx` ON `estimate_procurement_offer` (`user_id`);