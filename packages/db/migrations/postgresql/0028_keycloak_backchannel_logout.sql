CREATE TABLE "revoked_oidc_session" (
	"session_key" varchar(64) PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "oidc_session_key" varchar(64);
