CREATE TABLE `shared_trades` (
  `scope` text NOT NULL,
  `platform` text NOT NULL,
  `account` text NOT NULL,
  `environment` text NOT NULL,
  `id` text NOT NULL,
  `status` text NOT NULL,
  `payload` text NOT NULL,
  `updated_at` integer NOT NULL,
  PRIMARY KEY(`scope`, `platform`, `account`, `environment`, `id`)
);
--> statement-breakpoint
CREATE TABLE `controllers` (
  `scope` text NOT NULL,
  `platform` text NOT NULL,
  `account` text NOT NULL,
  `environment` text NOT NULL,
  `owner` text NOT NULL,
  `expires_at` integer NOT NULL,
  PRIMARY KEY(`scope`, `platform`, `account`, `environment`)
);
--> statement-breakpoint
CREATE TABLE `deriv_binding` (
  `scope` text PRIMARY KEY NOT NULL,
  `anchor` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `deriv_state` (
  `scope` text NOT NULL,
  `kind` text NOT NULL,
  `payload` text NOT NULL,
  `updated_at` integer NOT NULL,
  PRIMARY KEY(`scope`, `kind`)
);
