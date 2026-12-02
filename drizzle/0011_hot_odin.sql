CREATE TABLE `price_import_job` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`file_name` text NOT NULL,
	`format` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`source` blob NOT NULL,
	`headers` text NOT NULL,
	`mapping` text,
	`delimiter` text,
	`default_kind` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`duplicate_policy` text,
	`total_rows` integer DEFAULT 0 NOT NULL,
	`ok_rows` integer DEFAULT 0 NOT NULL,
	`duplicate_rows` integer DEFAULT 0 NOT NULL,
	`error_rows` integer DEFAULT 0 NOT NULL,
	`written_rows` integer DEFAULT 0 NOT NULL,
	`updated_rows` integer DEFAULT 0 NOT NULL,
	`skipped_rows` integer DEFAULT 0 NOT NULL,
	`failure_reason` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`processed_at` integer,
	`completed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `price_import_job_userId_createdAt_idx` ON `price_import_job` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `price_import_job_state_idx` ON `price_import_job` (`state`);--> statement-breakpoint
CREATE TABLE `price_import_row` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`row_number` integer NOT NULL,
	`status` text NOT NULL,
	`kind` text,
	`name` text,
	`normalized_name` text,
	`unit` text,
	`price_minor` integer,
	`cost_minor` integer,
	`category` text,
	`sku` text,
	`supplier` text,
	`error` text,
	`existing_item_id` text,
	`duplicate_of_row` integer,
	`written_item_id` text,
	`processed_at` integer,
	FOREIGN KEY (`job_id`) REFERENCES `price_import_job`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `price_import_row_jobId_rowNumber_idx` ON `price_import_row` (`job_id`,`row_number`);