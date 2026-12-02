CREATE TABLE `notification_delivery` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`user_id` text NOT NULL,
	`channel` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer,
	`claimed_at` integer,
	`lease_until` integer,
	`claim_token` text,
	`last_error` text,
	`digest_id` text,
	`sent_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `notification_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_delivery_event_channel_unique` ON `notification_delivery` (`event_id`,`channel`);--> statement-breakpoint
CREATE INDEX `notification_delivery_due_idx` ON `notification_delivery` (`state`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `notification_delivery_user_channel_created_idx` ON `notification_delivery` (`user_id`,`channel`,`created_at`);--> statement-breakpoint
CREATE TABLE `notification_event` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`event_type` text NOT NULL,
	`object_id` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_event_type_object_unique` ON `notification_event` (`event_type`,`object_id`);--> statement-breakpoint
CREATE INDEX `notification_event_userId_createdAt_idx` ON `notification_event` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `notification_preference` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`email_enabled` integer DEFAULT true NOT NULL,
	`telegram_enabled` integer DEFAULT false NOT NULL,
	`push_enabled` integer DEFAULT false NOT NULL,
	`digest_enabled` integer DEFAULT false NOT NULL,
	`digest_last_sent_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_preference_userId_unique` ON `notification_preference` (`user_id`);--> statement-breakpoint
CREATE INDEX `notification_preference_digest_idx` ON `notification_preference` (`digest_enabled`,`email_enabled`);