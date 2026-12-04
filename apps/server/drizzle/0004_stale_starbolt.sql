CREATE TABLE `consumed_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`scope_kind` text NOT NULL,
	`scope_id` text NOT NULL,
	`url_hash` text NOT NULL,
	`canonical_url` text NOT NULL,
	`title` text,
	`job_id` text NOT NULL,
	`package_id` text NOT NULL,
	`consumed_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_consumed_sources_scope_url` ON `consumed_sources` (`scope_kind`,`scope_id`,`url_hash`);--> statement-breakpoint
CREATE INDEX `idx_consumed_sources_scope_time` ON `consumed_sources` (`scope_kind`,`scope_id`,`consumed_at`);--> statement-breakpoint
CREATE TABLE `extension_captures` (
	`id` text PRIMARY KEY NOT NULL,
	`executor_connection_id` text NOT NULL,
	`job_id` text,
	`url` text NOT NULL,
	`status` text NOT NULL,
	`result` text,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_extension_captures_executor_status` ON `extension_captures` (`executor_connection_id`,`status`,`updated_at`);--> statement-breakpoint
ALTER TABLE `source_items` ADD `config` text;