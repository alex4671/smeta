CREATE TABLE `estimate_schedule_task` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`estimate_id` text NOT NULL,
	`kind` text DEFAULT 'stage' NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`start_date` integer NOT NULL,
	`due_date` integer NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`client_visible` integer DEFAULT true NOT NULL,
	`reminder_days_before` integer,
	`section_id` text,
	`section_title` text DEFAULT '' NOT NULL,
	`completed_at` integer,
	`completed_act_id` text,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`section_id`) REFERENCES `estimate_section`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`completed_act_id`) REFERENCES `estimate_act`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `estimate_schedule_task_estimate_start_idx` ON `estimate_schedule_task` (`estimate_id`,`start_date`,`position`);--> statement-breakpoint
CREATE INDEX `estimate_schedule_task_estimate_visible_idx` ON `estimate_schedule_task` (`estimate_id`,`client_visible`);--> statement-breakpoint
CREATE INDEX `estimate_schedule_task_userId_idx` ON `estimate_schedule_task` (`user_id`);--> statement-breakpoint
CREATE INDEX `estimate_schedule_task_due_reminder_idx` ON `estimate_schedule_task` (`status`,`reminder_days_before`,`due_date`);--> statement-breakpoint
CREATE INDEX `estimate_schedule_task_completedAct_idx` ON `estimate_schedule_task` (`completed_act_id`);--> statement-breakpoint
CREATE TABLE `estimate_schedule_dependency` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`depends_on_task_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `estimate_schedule_task`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`depends_on_task_id`) REFERENCES `estimate_schedule_task`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `estimate_schedule_dependency_edge_unique` ON `estimate_schedule_dependency` (`task_id`,`depends_on_task_id`);--> statement-breakpoint
CREATE INDEX `estimate_schedule_dependency_dependsOn_idx` ON `estimate_schedule_dependency` (`depends_on_task_id`);
