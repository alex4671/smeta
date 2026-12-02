CREATE TABLE `estimate` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_userId_createdAt_idx` ON `estimate` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `estimate_item` (
	`id` text PRIMARY KEY NOT NULL,
	`section_id` text NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`quantity_milli` integer DEFAULT 0 NOT NULL,
	`unit_price_minor` integer DEFAULT 0 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `estimate_section`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_item_sectionId_idx` ON `estimate_item` (`section_id`,`position`);--> statement-breakpoint
CREATE TABLE `estimate_section` (
	`id` text PRIMARY KEY NOT NULL,
	`estimate_id` text NOT NULL,
	`title` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_section_estimateId_idx` ON `estimate_section` (`estimate_id`,`position`);