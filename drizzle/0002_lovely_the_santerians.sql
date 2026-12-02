CREATE TABLE `billing_event` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`object_id` text NOT NULL,
	`payload` text NOT NULL,
	`received_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`processed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `billing_event_type_object_unique` ON `billing_event` (`event_type`,`object_id`);--> statement-breakpoint
CREATE TABLE `consent` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`subscription_id` text,
	`kind` text NOT NULL,
	`document_version` text NOT NULL,
	`wording_hash` text NOT NULL,
	`amount_minor` integer,
	`currency` text,
	`period` text,
	`accepted_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`revoked_at` integer,
	`revocation_channel` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscription`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `consent_userId_idx` ON `consent` (`user_id`);--> statement-breakpoint
CREATE INDEX `consent_subscriptionId_idx` ON `consent` (`subscription_id`);--> statement-breakpoint
CREATE TABLE `payment` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`subscription_id` text NOT NULL,
	`kind` text NOT NULL,
	`period_index` integer DEFAULT 0 NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`provider_payment_id` text,
	`idempotency_key` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`confirmation_url` text,
	`is_test` integer DEFAULT false NOT NULL,
	`cancellation_party` text,
	`cancellation_reason` text,
	`failure_reason` text,
	`receipt_state` text DEFAULT 'none' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`settled_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscription`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_providerPaymentId_unique` ON `payment` (`provider_payment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_idempotencyKey_unique` ON `payment` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `payment_userId_idx` ON `payment` (`user_id`);--> statement-breakpoint
CREATE INDEX `payment_subscriptionId_idx` ON `payment` (`subscription_id`);--> statement-breakpoint
CREATE INDEX `payment_status_idx` ON `payment` (`status`);--> statement-breakpoint
CREATE TABLE `refund` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`subscription_id` text NOT NULL,
	`payment_id` text NOT NULL,
	`provider_refund_id` text,
	`idempotency_key` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`reason` text,
	`receipt_state` text DEFAULT 'none' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscription`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `refund_providerRefundId_unique` ON `refund` (`provider_refund_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `refund_idempotencyKey_unique` ON `refund` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `refund_paymentId_unique` ON `refund` (`payment_id`);--> statement-breakpoint
CREATE INDEX `refund_userId_idx` ON `refund` (`user_id`);--> statement-breakpoint
CREATE INDEX `refund_subscriptionId_idx` ON `refund` (`subscription_id`);--> statement-breakpoint
CREATE TABLE `subscription` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`status` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`interval` text NOT NULL,
	`interval_months` integer NOT NULL,
	`current_period_start` integer,
	`current_period_end` integer,
	`period_index` integer DEFAULT 0 NOT NULL,
	`cancel_at_period_end` integer DEFAULT false NOT NULL,
	`payment_method_id` text,
	`card_last4` text,
	`card_brand` text,
	`card_expiry_month` integer,
	`card_expiry_year` integer,
	`consent_id` text,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`next_retry_at` integer,
	`last_failure_reason` text,
	`renewal_claimed_at` integer,
	`is_test` integer DEFAULT false NOT NULL,
	`canceled_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscription_userId_unique` ON `subscription` (`user_id`);--> statement-breakpoint
CREATE INDEX `subscription_status_idx` ON `subscription` (`status`);