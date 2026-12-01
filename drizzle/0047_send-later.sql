ALTER TABLE `chat_sessions` ADD `limit_state` text;--> statement-breakpoint
ALTER TABLE `queued_messages` ADD `send_at` text;--> statement-breakpoint
ALTER TABLE `queued_messages` ADD `limit_event_id` text;--> statement-breakpoint
ALTER TABLE `queued_messages` ADD `automatic` integer;--> statement-breakpoint
CREATE INDEX `idx_queued_messages_send_at` ON `queued_messages` (`send_at`);--> statement-breakpoint
ALTER TABLE `user_state` ADD `limit_auto_continue` integer;