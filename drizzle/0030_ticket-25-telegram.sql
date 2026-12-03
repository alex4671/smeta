CREATE TABLE `telegram_link` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`chat_hash` text NOT NULL,
	`chat_id_ciphertext` text NOT NULL,
	`username` text,
	`linked_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_link_userId_unique` ON `telegram_link` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_link_chatHash_unique` ON `telegram_link` (`chat_hash`);--> statement-breakpoint
CREATE TABLE `telegram_link_code` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_link_code_hash_unique` ON `telegram_link_code` (`code_hash`);--> statement-breakpoint
CREATE INDEX `telegram_link_code_userId_idx` ON `telegram_link_code` (`user_id`);--> statement-breakpoint
CREATE INDEX `telegram_link_code_expiresAt_idx` ON `telegram_link_code` (`expires_at`);