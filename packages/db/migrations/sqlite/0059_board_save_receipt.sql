CREATE TRIGGER `item_instance_id_after_insert`
AFTER INSERT ON `item`
WHEN NEW.`instance_id` IS NULL
BEGIN
	UPDATE `item` SET `instance_id` = lower(hex(randomblob(16))) WHERE `id` = NEW.`id`;
END;
--> statement-breakpoint
CREATE TABLE `board_save_receipt` (
	`board_id` text PRIMARY KEY NOT NULL,
	`request_hash` text NOT NULL,
	`result` text NOT NULL,
	FOREIGN KEY (`board_id`) REFERENCES `board`(`id`) ON UPDATE no action ON DELETE cascade
);
