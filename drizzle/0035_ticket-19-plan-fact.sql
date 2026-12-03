CREATE TABLE `estimate_material_actual` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`item_id` text,
	`amount_minor` integer NOT NULL,
	`spent_at` integer NOT NULL,
	`supplier` text,
	`comment` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `estimate_item`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `estimate_material_actual_estimate_spent_idx` ON `estimate_material_actual` (`estimate_id`,`spent_at`);--> statement-breakpoint
CREATE INDEX `estimate_material_actual_itemId_idx` ON `estimate_material_actual` (`item_id`);--> statement-breakpoint
CREATE INDEX `estimate_material_actual_userId_idx` ON `estimate_material_actual` (`user_id`);