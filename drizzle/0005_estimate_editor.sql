ALTER TABLE `estimate` ADD `number` text;--> statement-breakpoint
ALTER TABLE `estimate` ADD `document_date` integer;--> statement-breakpoint
ALTER TABLE `estimate` ADD `valid_until` integer;--> statement-breakpoint
ALTER TABLE `estimate` ADD `client_name` text;--> statement-breakpoint
ALTER TABLE `estimate` ADD `client_phone` text;--> statement-breakpoint
ALTER TABLE `estimate` ADD `object_name` text;--> statement-breakpoint
ALTER TABLE `estimate` ADD `address` text;--> statement-breakpoint
ALTER TABLE `estimate` ADD `note` text;--> statement-breakpoint
ALTER TABLE `estimate` ADD `adjustment_kind` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `estimate` ADD `adjustment_basis_points` integer DEFAULT 0 NOT NULL;