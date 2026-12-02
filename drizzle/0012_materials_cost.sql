CREATE TABLE `work_material` (
	`id` text PRIMARY KEY NOT NULL,
	`work_price_item_id` text NOT NULL,
	`material_price_item_id` text NOT NULL,
	`norm_quantity_milli` integer DEFAULT 1000 NOT NULL,
	`waste_basis_points` integer DEFAULT 0 NOT NULL,
	`cost_minor` integer,
	`supplier` text,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`work_price_item_id`) REFERENCES `price_item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`material_price_item_id`) REFERENCES `price_item`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_material_pair_unique` ON `work_material` (`work_price_item_id`,`material_price_item_id`);--> statement-breakpoint
CREATE INDEX `work_material_workId_idx` ON `work_material` (`work_price_item_id`,`position`);--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `kind` text DEFAULT 'work' NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `parent_item_id` text REFERENCES estimate_item(id);--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `material_price_item_id` text REFERENCES price_item(id);--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `norm_quantity_milli` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `waste_basis_points` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `cost_price_minor` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `client_visible` integer DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX `estimate_item_parentItemId_idx` ON `estimate_item` (`parent_item_id`);