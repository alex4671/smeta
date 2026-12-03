ALTER TABLE `estimate` ADD `active_variant` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate_approval` ADD `variant` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate_item` ADD `variant_group` text;--> statement-breakpoint
ALTER TABLE `estimate_revision` ADD `variant` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `price_package_item` ADD `variant_group` text;