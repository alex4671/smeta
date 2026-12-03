CREATE TABLE `floor_plan` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`file_name` text,
	`mime_type` text,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`storage_key` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `floor_plan_userId_createdAt_idx` ON `floor_plan` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `floor_room` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`name` text NOT NULL,
	`area_milli` integer DEFAULT 0 NOT NULL,
	`doors` integer DEFAULT 0 NOT NULL,
	`windows` integer DEFAULT 0 NOT NULL,
	`arches` integer DEFAULT 0 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `floor_plan`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `floor_room_planId_position_idx` ON `floor_room` (`plan_id`,`position`);