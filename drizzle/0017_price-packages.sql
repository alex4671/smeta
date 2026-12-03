CREATE TABLE `price_package` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `price_package_userId_createdAt_idx` ON `price_package` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `price_package_userId_category_idx` ON `price_package` (`user_id`,`category`);--> statement-breakpoint
CREATE TABLE `price_package_item` (
	`id` text PRIMARY KEY NOT NULL,
	`package_id` text NOT NULL,
	`price_item_id` text,
	`parent_item_id` text,
	`kind` text DEFAULT 'work' NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`quantity_milli` integer DEFAULT 0 NOT NULL,
	`unit_price_minor` integer DEFAULT 0 NOT NULL,
	`cost_price_minor` integer DEFAULT 0 NOT NULL,
	`norm_quantity_milli` integer DEFAULT 0 NOT NULL,
	`waste_basis_points` integer DEFAULT 0 NOT NULL,
	`client_visible` integer DEFAULT true NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`package_id`) REFERENCES `price_package`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`price_item_id`) REFERENCES `price_item`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`parent_item_id`) REFERENCES `price_package_item`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `price_package_item_packageId_idx` ON `price_package_item` (`package_id`,`position`);--> statement-breakpoint
CREATE INDEX `price_package_item_priceItemId_idx` ON `price_package_item` (`price_item_id`);