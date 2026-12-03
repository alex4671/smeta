CREATE TABLE `promo_code` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`kind` text NOT NULL,
	`percent_off` integer,
	`amount_off_minor` integer,
	`max_uses` integer,
	`per_user_limit` integer DEFAULT 1 NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`active` integer DEFAULT true NOT NULL,
	`note` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `promo_code_code_unique` ON `promo_code` (`code`);--> statement-breakpoint
CREATE INDEX `promo_code_active_idx` ON `promo_code` (`active`);--> statement-breakpoint
CREATE TABLE `promo_redemption` (
	`id` text PRIMARY KEY NOT NULL,
	`promo_id` text NOT NULL,
	`code` text NOT NULL,
	`user_id` text NOT NULL,
	`payment_id` text NOT NULL,
	`status` text DEFAULT 'reserved' NOT NULL,
	`original_amount_minor` integer NOT NULL,
	`discount_minor` integer NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`applied_at` integer,
	`released_at` integer,
	FOREIGN KEY (`promo_id`) REFERENCES `promo_code`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `promo_redemption_payment_unique` ON `promo_redemption` (`payment_id`);--> statement-breakpoint
CREATE INDEX `promo_redemption_promo_idx` ON `promo_redemption` (`promo_id`);--> statement-breakpoint
CREATE INDEX `promo_redemption_user_idx` ON `promo_redemption` (`user_id`);--> statement-breakpoint
CREATE INDEX `promo_redemption_status_idx` ON `promo_redemption` (`status`);--> statement-breakpoint
CREATE TABLE `referral` (
	`id` text PRIMARY KEY NOT NULL,
	`referrer_user_id` text NOT NULL,
	`referee_user_id` text NOT NULL,
	`code` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`signup_ip` text,
	`signup_user_agent` text,
	`qualifying_payment_id` text,
	`qualifying_payment_method_id` text,
	`reward_days` integer,
	`rewarded_at` integer,
	`reward_subscription_id` text,
	`rejection_reason` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`referrer_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`referee_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referral_referee_unique` ON `referral` (`referee_user_id`);--> statement-breakpoint
CREATE INDEX `referral_referrer_idx` ON `referral` (`referrer_user_id`);--> statement-breakpoint
CREATE INDEX `referral_status_idx` ON `referral` (`status`);--> statement-breakpoint
CREATE TABLE `referral_code` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referral_code_user_unique` ON `referral_code` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `referral_code_code_unique` ON `referral_code` (`code`);