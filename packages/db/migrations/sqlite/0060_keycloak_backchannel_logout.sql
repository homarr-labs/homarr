CREATE TABLE `revoked_oidc_session` (
	`session_key` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE `session` ADD `oidc_session_key` text;
