CREATE TABLE `source_signals` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`source_name` text NOT NULL,
	`url` text NOT NULL,
	`canonical_url` text NOT NULL,
	`url_hash` text NOT NULL,
	`title` text NOT NULL,
	`snippet` text,
	`content` text,
	`author` text,
	`published_at` text,
	`score` integer,
	`media_type` text,
	`origin` text NOT NULL,
	`embedding` text,
	`fetched_at` text NOT NULL,
	`consumed_at` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_source_signals_source_url` ON `source_signals` (`source_id`,`url_hash`);--> statement-breakpoint
CREATE INDEX `idx_source_signals_source_fetched` ON `source_signals` (`source_id`,`fetched_at`);--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`kind` text NOT NULL,
	`tags` text NOT NULL,
	`priority_weight_milli` integer DEFAULT 1000 NOT NULL,
	`config` text NOT NULL,
	`filters` text,
	`health` text,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_sources_updated` ON `sources` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_sources_kind` ON `sources` (`kind`);--> statement-breakpoint
DROP TABLE `source_items`;--> statement-breakpoint
DROP TABLE `source_collections`;--> statement-breakpoint
ALTER TABLE `consumed_sources` ADD `embedding` text;--> statement-breakpoint
ALTER TABLE `content_plans` ADD `source_ids` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `content_plans` ADD `source_tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `content_plans` ADD `empty_signal_policy` text DEFAULT 'skip' NOT NULL;--> statement-breakpoint
ALTER TABLE `content_plans` DROP COLUMN `source_collection_ids`;--> statement-breakpoint
ALTER TABLE `content_plans` DROP COLUMN `research_connections`;