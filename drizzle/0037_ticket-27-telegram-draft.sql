CREATE TABLE `telegram_draft_request` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`chat_hash` text NOT NULL,
	`update_id` integer NOT NULL,
	`message_id` integer NOT NULL,
	`text_hash` text NOT NULL,
	`kind` text DEFAULT 'text' NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`estimate_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_draft_request_updateId_unique` ON `telegram_draft_request` (`update_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_draft_request_chat_message_unique` ON `telegram_draft_request` (`chat_hash`,`message_id`);--> statement-breakpoint
CREATE INDEX `telegram_draft_request_chat_created_idx` ON `telegram_draft_request` (`chat_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `telegram_draft_request_chat_text_idx` ON `telegram_draft_request` (`chat_hash`,`text_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `telegram_draft_request_userId_idx` ON `telegram_draft_request` (`user_id`);--> statement-breakpoint
ALTER TABLE `estimate` ADD `ai_generated` integer DEFAULT false NOT NULL;