CREATE TABLE `writing_styles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`enabled` integer DEFAULT true NOT NULL,
	`channel` text,
	`rules` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_writing_styles_updated` ON `writing_styles` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_writing_styles_channel` ON `writing_styles` (`channel`);--> statement-breakpoint
ALTER TABLE `content_plans` DROP COLUMN `template_id`;