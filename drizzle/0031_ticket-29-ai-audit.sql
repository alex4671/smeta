CREATE TABLE `estimate_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`user_id` text,
	`source` text NOT NULL,
	`file_name` text DEFAULT '' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`region` text,
	`input_json` text NOT NULL,
	`report_json` text NOT NULL,
	`full_json` text,
	`full_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_audit_tokenHash_unique` ON `estimate_audit` (`token_hash`);--> statement-breakpoint
CREATE INDEX `estimate_audit_userId_createdAt_idx` ON `estimate_audit` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `estimate_audit_createdAt_idx` ON `estimate_audit` (`created_at`);