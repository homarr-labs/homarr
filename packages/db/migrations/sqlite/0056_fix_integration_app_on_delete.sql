ALTER TABLE `integration` RENAME COLUMN `app_id` TO `previous_app_id`;--> statement-breakpoint
ALTER TABLE `integration` ADD COLUMN `app_id` text REFERENCES `app`(`id`) ON DELETE set null;--> statement-breakpoint
UPDATE `integration` SET `app_id` = `previous_app_id` WHERE `previous_app_id` IS NOT NULL;--> statement-breakpoint
ALTER TABLE `integration` DROP COLUMN `previous_app_id`;
