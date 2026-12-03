CREATE TABLE `estimate_import_job` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`file_name` text NOT NULL,
	`format` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`title` text NOT NULL,
	`header_row` integer DEFAULT 0 NOT NULL,
	`headers` text DEFAULT '[]' NOT NULL,
	`columns` text NOT NULL,
	`note` text,
	`total_rows` integer DEFAULT 0 NOT NULL,
	`ok_rows` integer DEFAULT 0 NOT NULL,
	`duplicate_rows` integer DEFAULT 0 NOT NULL,
	`error_rows` integer DEFAULT 0 NOT NULL,
	`provider` text,
	`model` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_import_job_userId_createdAt_idx` ON `estimate_import_job` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `estimate_import_row` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`row_number` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`kind` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`unit` text DEFAULT '' NOT NULL,
	`quantity` text DEFAULT '' NOT NULL,
	`price` text DEFAULT '' NOT NULL,
	`section` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'ok' NOT NULL,
	`error` text,
	`existing_price_item_id` text,
	`duplicate_of_row` integer,
	`accepted` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `estimate_import_job`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_import_row_jobId_position_idx` ON `estimate_import_row` (`job_id`,`position`);