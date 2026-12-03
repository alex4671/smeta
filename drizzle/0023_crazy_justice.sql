CREATE TABLE `brigade_lead` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`page_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`source` text DEFAULT 'brigade-page' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`page_id`) REFERENCES `brigade_page`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `brigade_lead_userId_createdAt_idx` ON `brigade_lead` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `brigade_page` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`slug` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`show_prices` integer DEFAULT true NOT NULL,
	`show_portfolio` integer DEFAULT true NOT NULL,
	`show_reviews` integer DEFAULT true NOT NULL,
	`show_contacts` integer DEFAULT true NOT NULL,
	`show_lead_form` integer DEFAULT true NOT NULL,
	`show_phone` integer DEFAULT true NOT NULL,
	`show_email` integer DEFAULT false NOT NULL,
	`show_address` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brigade_page_userId_unique` ON `brigade_page` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `brigade_page_slug_unique` ON `brigade_page` (`slug`);--> statement-breakpoint
CREATE TABLE `brigade_portfolio_object` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`object_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`object_id`) REFERENCES `object`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brigade_portfolio_userId_objectId_unique` ON `brigade_portfolio_object` (`user_id`,`object_id`);--> statement-breakpoint
CREATE INDEX `brigade_portfolio_userId_position_idx` ON `brigade_portfolio_object` (`user_id`,`position`);--> statement-breakpoint
CREATE TABLE `brigade_review` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`author_name` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `brigade_review_userId_createdAt_idx` ON `brigade_review` (`user_id`,`created_at`);