CREATE TABLE `estimate_approval` (
	`id` text PRIMARY KEY NOT NULL,
	`estimate_id` text,
	`user_id` text NOT NULL,
	`revision_id` text NOT NULL,
	`revision_number` integer NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`phone` text NOT NULL,
	`email` text,
	`comment` text DEFAULT '' NOT NULL,
	`consent_text` text NOT NULL,
	`consent_version` text NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`approved_at` integer,
	`rejected_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`revision_id`) REFERENCES `estimate_revision`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `estimate_approval_estimate_created_idx` ON `estimate_approval` (`estimate_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `estimate_approval_revision_idx` ON `estimate_approval` (`revision_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_approval_approved_revision_unique` ON `estimate_approval` (`estimate_id`,`revision_id`) WHERE "estimate_approval"."kind" = 'approved';--> statement-breakpoint
ALTER TABLE `share_link` ADD `expires_at` integer;
--> statement-breakpoint
UPDATE `estimate` SET `status` = 'sent', `sent_at` = coalesce(`sent_at`, `created_at`) WHERE `status` = 'draft' AND EXISTS (SELECT 1 FROM `share_link` WHERE `share_link`.`estimate_id` = `estimate`.`id` AND `share_link`.`revoked_at` IS NULL);
