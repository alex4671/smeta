ALTER TABLE `estimate` ADD `status` text DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate` ADD `sent_at` integer;--> statement-breakpoint
ALTER TABLE `estimate` ADD `viewed_at` integer;--> statement-breakpoint
ALTER TABLE `estimate` ADD `approved_at` integer;--> statement-breakpoint
ALTER TABLE `estimate` ADD `completed_at` integer;--> statement-breakpoint
ALTER TABLE `estimate` ADD `rejected_at` integer;--> statement-breakpoint
ALTER TABLE `estimate` ADD `rejection_reason` text;--> statement-breakpoint
ALTER TABLE `estimate` ADD `archived_at` integer;--> statement-breakpoint
CREATE INDEX `estimate_userId_status_createdAt_idx` ON `estimate` (`user_id`,`status`,`created_at`);