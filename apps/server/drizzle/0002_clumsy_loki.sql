CREATE TABLE `publish_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`package_id` text NOT NULL,
	`destination_id` text NOT NULL,
	`account_id` text NOT NULL,
	`account_name` text,
	`executor_connection_id` text NOT NULL,
	`channel` text NOT NULL,
	`publication_type` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`status` text NOT NULL,
	`lease_until` text,
	`payload` text NOT NULL,
	`prepared` text NOT NULL,
	`receipt` text,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_publish_deliveries_idempotency` ON `publish_deliveries` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `idx_publish_deliveries_executor_status` ON `publish_deliveries` (`executor_connection_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_publish_deliveries_package_dest` ON `publish_deliveries` (`package_id`,`destination_id`);--> statement-breakpoint
CREATE TABLE `publish_executors` (
	`connection_id` text PRIMARY KEY NOT NULL,
	`node_name` text NOT NULL,
	`extension_version` text,
	`platforms` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
