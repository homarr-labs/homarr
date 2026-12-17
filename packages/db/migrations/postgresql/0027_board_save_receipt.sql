ALTER TABLE "item" ALTER COLUMN "instance_id" SET DEFAULT gen_random_uuid()::text;--> statement-breakpoint
CREATE TABLE "board_save_receipt" (
	"board_id" text PRIMARY KEY NOT NULL,
	"request_hash" text NOT NULL,
	"result" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "board_save_receipt" ADD CONSTRAINT "board_save_receipt_board_id_board_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."board"("id") ON DELETE cascade ON UPDATE no action;
