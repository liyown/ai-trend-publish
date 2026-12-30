CREATE TABLE `publication_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`package_id` text NOT NULL,
	`package_title` text,
	`destinations` text NOT NULL,
	`scheduled_for` text NOT NULL,
	`status` text NOT NULL,
	`require_approval` integer DEFAULT true NOT NULL,
	`note` text,
	`decision` text,
	`dispatched_at` text,
	`run_id` text,
	`job_id` text,
	`error` text,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_publication_schedules_scheduled` ON `publication_schedules` (`scheduled_for`);--> statement-breakpoint
CREATE INDEX `idx_publication_schedules_status` ON `publication_schedules` (`status`);