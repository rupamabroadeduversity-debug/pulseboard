ALTER TABLE `automations` ADD `schedule_rule` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `automations` ADD `external_ref` text;--> statement-breakpoint
CREATE UNIQUE INDEX `automations_external_ref_unique` ON `automations` (`external_ref`);