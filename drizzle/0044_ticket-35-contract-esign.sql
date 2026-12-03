CREATE TABLE `contract_signature_code` (
	`id` text PRIMARY KEY NOT NULL,
	`contract_id` text NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`consumed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`contract_id`) REFERENCES `estimate_contract`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `contract_signature_code_contract_created_idx` ON `contract_signature_code` (`contract_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `contract_signature_code_userId_idx` ON `contract_signature_code` (`user_id`);--> statement-breakpoint
CREATE TABLE `estimate_contract` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text,
	`revision_id` text NOT NULL,
	`revision_number` integer NOT NULL,
	`number` text NOT NULL,
	`document_date` integer NOT NULL,
	`status` text DEFAULT 'issued' NOT NULL,
	`content_hash` text NOT NULL,
	`snapshot` text NOT NULL,
	`signer_name` text,
	`signer_phone` text,
	`signer_email` text,
	`signature_method` text,
	`signed_at` integer,
	`signature_ip` text,
	`signature_user_agent` text,
	`consent_text` text,
	`consent_version` text,
	`signature_hash` text,
	`terminated_at` integer,
	`termination_reason` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`revision_id`) REFERENCES `estimate_revision`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_contract_userId_number_unique` ON `estimate_contract` (`user_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_contract_estimate_revision_unique` ON `estimate_contract` (`estimate_id`,`revision_id`);--> statement-breakpoint
CREATE INDEX `estimate_contract_estimate_created_idx` ON `estimate_contract` (`estimate_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `estimate_contract_userId_status_idx` ON `estimate_contract` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `estimate_contract_revision_idx` ON `estimate_contract` (`revision_id`);