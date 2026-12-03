CREATE TABLE `client` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text,
	`note` text DEFAULT '' NOT NULL,
	`next_action` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `client_userId_updatedAt_idx` ON `client` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `client_userId_name_idx` ON `client` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `object` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`client_id` text,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `client`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `object_userId_updatedAt_idx` ON `object` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `object_userId_clientId_idx` ON `object` (`user_id`,`client_id`);--> statement-breakpoint
ALTER TABLE `estimate` ADD `client_id` text REFERENCES client(id);--> statement-breakpoint
ALTER TABLE `estimate` ADD `object_id` text REFERENCES object(id);--> statement-breakpoint
CREATE INDEX `estimate_userId_clientId_idx` ON `estimate` (`user_id`,`client_id`);--> statement-breakpoint
CREATE INDEX `estimate_userId_objectId_idx` ON `estimate` (`user_id`,`object_id`);
--> statement-breakpoint

-- Legacy backfill: every estimate that carried client or object text gets its
-- own card, so nothing is lost and no two estimates are merged into one card.
-- The text columns stay in place as the document snapshot.
INSERT INTO `client` (`id`, `user_id`, `name`, `phone`, `note`, `next_action`, `created_at`, `updated_at`)
SELECT
	'client-legacy-' || `estimate`.`id`,
	`estimate`.`user_id`,
	coalesce(nullif(trim(coalesce(`estimate`.`client_name`, '')), ''), nullif(trim(coalesce(`estimate`.`client_phone`, '')), ''), 'Клиент'),
	nullif(trim(coalesce(`estimate`.`client_phone`, '')), ''),
	'',
	'',
	`estimate`.`created_at`,
	`estimate`.`updated_at`
FROM `estimate`
WHERE trim(coalesce(`estimate`.`client_name`, '')) <> ''
	OR trim(coalesce(`estimate`.`client_phone`, '')) <> '';--> statement-breakpoint
INSERT INTO `object` (`id`, `user_id`, `name`, `address`, `client_id`, `note`, `created_at`, `updated_at`)
SELECT
	'object-legacy-' || `estimate`.`id`,
	`estimate`.`user_id`,
	coalesce(nullif(trim(coalesce(`estimate`.`object_name`, '')), ''), nullif(trim(coalesce(`estimate`.`address`, '')), ''), 'Объект'),
	nullif(trim(coalesce(`estimate`.`address`, '')), ''),
	CASE
		WHEN trim(coalesce(`estimate`.`client_name`, '')) <> ''
			OR trim(coalesce(`estimate`.`client_phone`, '')) <> ''
		THEN 'client-legacy-' || `estimate`.`id`
		ELSE NULL
	END,
	'',
	`estimate`.`created_at`,
	`estimate`.`updated_at`
FROM `estimate`
WHERE trim(coalesce(`estimate`.`object_name`, '')) <> ''
	OR trim(coalesce(`estimate`.`address`, '')) <> '';--> statement-breakpoint
UPDATE `estimate`
SET `client_id` = 'client-legacy-' || `id`
WHERE trim(coalesce(`client_name`, '')) <> ''
	OR trim(coalesce(`client_phone`, '')) <> '';--> statement-breakpoint
UPDATE `estimate`
SET `object_id` = 'object-legacy-' || `id`
WHERE trim(coalesce(`object_name`, '')) <> ''
	OR trim(coalesce(`address`, '')) <> '';
