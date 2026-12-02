CREATE TABLE `estimate_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`estimate_id` text,
	`author_user_id` text NOT NULL,
	`number` integer NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`kind` text DEFAULT 'manual' NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`author_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_revision_estimate_number_unique` ON `estimate_revision` (`estimate_id`,`number`);--> statement-breakpoint
CREATE INDEX `estimate_revision_estimate_created_idx` ON `estimate_revision` (`estimate_id`,`created_at`);