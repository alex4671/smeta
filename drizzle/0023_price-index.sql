CREATE TABLE `price_index_aggregate` (
	`id` text PRIMARY KEY NOT NULL,
	`region` text NOT NULL,
	`category_slug` text NOT NULL,
	`category_label` text NOT NULL,
	`unit` text NOT NULL,
	`unit_key` text NOT NULL,
	`sample_count` integer NOT NULL,
	`owner_count` integer NOT NULL,
	`median_minor` integer NOT NULL,
	`p25_minor` integer NOT NULL,
	`p75_minor` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `price_index_aggregate_cell_unique` ON `price_index_aggregate` (`region`,`category_slug`,`unit_key`);--> statement-breakpoint
CREATE INDEX `price_index_aggregate_region_category_idx` ON `price_index_aggregate` (`region`,`category_slug`);--> statement-breakpoint
CREATE INDEX `price_index_aggregate_category_idx` ON `price_index_aggregate` (`category_slug`);--> statement-breakpoint
CREATE TABLE `price_index_state` (
	`id` text PRIMARY KEY NOT NULL,
	`last_rebuilt_at` integer NOT NULL,
	`observation_count` integer NOT NULL,
	`group_count` integer NOT NULL,
	`published_group_count` integer NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `contractor_profile` ADD `region` text;