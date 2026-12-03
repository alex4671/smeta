CREATE TABLE `estimate_act` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text,
	`revision_id` text NOT NULL,
	`revision_number` integer NOT NULL,
	`number` text NOT NULL,
	`document_date` integer NOT NULL,
	`period_start` integer NOT NULL,
	`period_end` integer NOT NULL,
	`amount_minor` integer NOT NULL,
	`percent_basis_points` integer NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`revision_id`) REFERENCES `estimate_revision`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_act_userId_number_unique` ON `estimate_act` (`user_id`,`number`);--> statement-breakpoint
CREATE INDEX `estimate_act_estimate_created_idx` ON `estimate_act` (`estimate_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `estimate_act_revision_idx` ON `estimate_act` (`revision_id`);--> statement-breakpoint
CREATE INDEX `estimate_act_userId_documentDate_idx` ON `estimate_act` (`user_id`,`document_date`);