CREATE TABLE `brand_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`brand_name` text,
	`accent_color` text DEFAULT '#2563eb' NOT NULL,
	`custom_domain` text,
	`domain_token` text,
	`domain_verified_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `brand_settings_userId_unique` ON `brand_settings` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `brand_settings_customDomain_unique` ON `brand_settings` (`custom_domain`);