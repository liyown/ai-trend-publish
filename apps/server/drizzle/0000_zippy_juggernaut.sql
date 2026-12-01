CREATE TABLE `automations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`content_plan_id` text NOT NULL,
	`instructions` text,
	`keywords` text NOT NULL,
	`trigger` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_automations_updated` ON `automations` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_automations_plan` ON `automations` (`content_plan_id`);--> statement-breakpoint
CREATE TABLE `channel_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`channel` text NOT NULL,
	`connection_id` text NOT NULL,
	`connector_id` text,
	`settings` text NOT NULL,
	`credential_state` text,
	`publisher` text,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_channel_accounts_updated` ON `channel_accounts` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_channel_accounts_channel` ON `channel_accounts` (`channel`);--> statement-breakpoint
CREATE TABLE `channel_template_builds` (
	`id` text PRIMARY KEY NOT NULL,
	`channel` text NOT NULL,
	`publication_type` text NOT NULL,
	`template_kind` text NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`content_package_id` text,
	`diagnostics` text NOT NULL,
	`template_id` text,
	`template_version_id` text,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_channel_template_builds_updated` ON `channel_template_builds` (`updated_at`);--> statement-breakpoint
CREATE TABLE `channel_template_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`version` integer NOT NULL,
	`schema_version` text NOT NULL,
	`checksum` text NOT NULL,
	`compiler_version` text NOT NULL,
	`artifact` text,
	`artifact_schema_version` text,
	`profile_id` text,
	`profile_version` text,
	`artifact_checksum` text,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `channel_templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_channel_template_versions_template` ON `channel_template_versions` (`template_id`,`version`);--> statement-breakpoint
CREATE TABLE `channel_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`enabled` integer DEFAULT true NOT NULL,
	`channel` text NOT NULL,
	`publication_type` text NOT NULL,
	`template_kind` text NOT NULL,
	`active_version_id` text,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_channel_templates_updated` ON `channel_templates` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_channel_templates_channel_type` ON `channel_templates` (`channel`,`publication_type`);--> statement-breakpoint
CREATE TABLE `chat_artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`checksum` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_chat_artifacts_session_ordinal` ON `chat_artifacts` (`session_id`,`ordinal`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_chat_artifacts_session_checksum` ON `chat_artifacts` (`session_id`,`checksum`);--> statement-breakpoint
CREATE INDEX `idx_chat_artifacts_session_ordinal` ON `chat_artifacts` (`session_id`,`ordinal`);--> statement-breakpoint
CREATE TABLE `chat_context_checkpoints` (
	`session_id` text PRIMARY KEY NOT NULL,
	`through_sequence` integer NOT NULL,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `chat_event_sequences` (
	`session_id` text PRIMARY KEY NOT NULL,
	`last_sequence` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `chat_events` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`type` text NOT NULL,
	`data` text NOT NULL,
	`occurred_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_chat_events_session_seq` ON `chat_events` (`session_id`,`sequence`);--> statement-breakpoint
CREATE INDEX `idx_chat_events_session_sequence` ON `chat_events` (`session_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `chat_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`status` text NOT NULL,
	`subject_kind` text NOT NULL,
	`subject_id` text,
	`revision` integer NOT NULL,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_chat_sessions_profile_updated` ON `chat_sessions` (`profile_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_chat_sessions_subject_updated` ON `chat_sessions` (`subject_kind`,`subject_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `chat_turns` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`client_turn_id` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `chat_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_chat_turns_session_client` ON `chat_turns` (`session_id`,`client_turn_id`);--> statement-breakpoint
CREATE TABLE `connection_credentials` (
	`credential_ref` text PRIMARY KEY NOT NULL,
	`credentials` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `connections` (
	`id` text PRIMARY KEY NOT NULL,
	`connector_id` text NOT NULL,
	`connector_version` integer DEFAULT 1 NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`settings` text NOT NULL,
	`credential_ref` text NOT NULL,
	`overrides` text,
	`metadata` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_connections_updated` ON `connections` (`updated_at`);--> statement-breakpoint
CREATE TABLE `content_packages` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`content_package` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_content_packages_updated` ON `content_packages` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_content_packages_plan` ON `content_packages` (`plan_id`);--> statement-breakpoint
CREATE INDEX `idx_content_packages_job` ON `content_packages` (`job_id`);--> statement-breakpoint
CREATE TABLE `content_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`template_id` text,
	`identity_id` text NOT NULL,
	`knowledge_base_ids` text NOT NULL,
	`source_collection_ids` text NOT NULL,
	`connections` text NOT NULL,
	`research_connections` text,
	`agent` text,
	`publishing` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_content_plans_updated` ON `content_plans` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_content_plans_identity` ON `content_plans` (`identity_id`);--> statement-breakpoint
CREATE TABLE `identities` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`positioning` text NOT NULL,
	`audience` text NOT NULL,
	`tone` text NOT NULL,
	`forbidden_topics` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_identities_updated` ON `identities` (`updated_at`);--> statement-breakpoint
CREATE TABLE `internal_schema_versions` (
	`name` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `knowledge_bases` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_knowledge_bases_updated` ON `knowledge_bases` (`updated_at`);--> statement-breakpoint
CREATE TABLE `knowledge_documents` (
	`id` text NOT NULL,
	`knowledge_base_id` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`file_name` text,
	`media_type` text,
	PRIMARY KEY(`knowledge_base_id`, `id`),
	FOREIGN KEY (`knowledge_base_id`) REFERENCES `knowledge_bases`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_knowledge_documents_kb` ON `knowledge_documents` (`knowledge_base_id`,`position`);--> statement-breakpoint
CREATE TABLE `publications` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`package_id` text NOT NULL,
	`status` text NOT NULL,
	`batch` text NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_publications_updated` ON `publications` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_publications_package` ON `publications` (`package_id`);--> statement-breakpoint
CREATE TABLE `review_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`status` text NOT NULL,
	`request` text NOT NULL,
	`resolved_package_id` text,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_review_requests_updated` ON `review_requests` (`updated_at`);--> statement-breakpoint
CREATE TABLE `runtime_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_runtime_jobs_type_created` ON `runtime_jobs` (`type`,`created_at`);--> statement-breakpoint
CREATE TABLE `runtime_run_activities` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`session_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`activity_key` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runtime_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `runtime_run_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_runtime_run_activities_seq` ON `runtime_run_activities` (`run_id`,`sequence`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_runtime_run_activities_key` ON `runtime_run_activities` (`run_id`,`activity_key`);--> statement-breakpoint
CREATE INDEX `idx_runtime_run_activities_session` ON `runtime_run_activities` (`run_id`,`session_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `runtime_run_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`destination_id` text,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runtime_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_runtime_run_sessions_run` ON `runtime_run_sessions` (`run_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `runtime_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`plan_id` text,
	`package_id` text,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_runtime_runs_created` ON `runtime_runs` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_runtime_runs_plan_created` ON `runtime_runs` (`plan_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `runtime_tasks` (
	`job_id` text NOT NULL,
	`task_id` text NOT NULL,
	`status` text NOT NULL,
	`fingerprint` text NOT NULL,
	`data` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`job_id`, `task_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_runtime_tasks_job` ON `runtime_tasks` (`job_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `source_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_source_collections_updated` ON `source_collections` (`updated_at`);--> statement-breakpoint
CREATE TABLE `source_items` (
	`id` text NOT NULL,
	`collection_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`title` text,
	`enabled` integer DEFAULT true NOT NULL,
	`url` text,
	`query` text,
	PRIMARY KEY(`collection_id`, `id`),
	FOREIGN KEY (`collection_id`) REFERENCES `source_collections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_source_items_collection` ON `source_items` (`collection_id`,`position`);