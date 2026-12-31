ALTER TABLE books ADD COLUMN language text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE books ADD COLUMN category text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE records ADD COLUMN current_page integer DEFAULT 0 NOT NULL;
