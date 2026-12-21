CREATE TYPE "public"."b2g_order_status" AS ENUM('PROFORMA_ISSUED', 'OC_RECEIVED', 'SRI_INVOICE_ISSUED', 'PAID_CONFIRMED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."continuity_status" AS ENUM('ACTIVE_PERSONAL', 'PAUSED_COVERED_BY_ENTITY', 'RESUMED_PORTABLE', 'MIGRATED_EXPANSION_FLOOR');--> statement-breakpoint
CREATE TYPE "public"."credit_ledger_tx_type" AS ENUM('GRANT_PLAN_CYCLE', 'GRANT_TOPUP', 'CONSUME_BID_ANALYSIS', 'CONSUME_TEMPLATE_SCAN', 'CONSUME_AUDIT_EXPORT', 'REFUND_REVERSAL', 'CONTINUITY_CREDIT', 'EXPIRATION');--> statement-breakpoint
CREATE TYPE "public"."webhook_process_status" AS ENUM('PROCESSED', 'IGNORED_DUPLICATE', 'FAILED');--> statement-breakpoint
ALTER TYPE "public"."subscription_status" ADD VALUE 'PAUSED_COVERED';--> statement-breakpoint
CREATE TABLE "b2g_billing_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"plan_id" integer NOT NULL,
	"proforma_number" text NOT NULL,
	"fiscal_year" integer NOT NULL,
	"seat_count" integer DEFAULT 10 NOT NULL,
	"unit_price_usd" numeric(10, 2) NOT NULL,
	"subtotal_usd" numeric(10, 2) NOT NULL,
	"continuity_discount_usd" numeric(10, 2) DEFAULT '0.00' NOT NULL,
	"iva_rate_pct" numeric(5, 2) DEFAULT '15.00' NOT NULL,
	"iva_amount_usd" numeric(10, 2) NOT NULL,
	"total_usd" numeric(10, 2) NOT NULL,
	"expansion_floor_protected" boolean DEFAULT true NOT NULL,
	"cpc_suggested" text DEFAULT '831410011' NOT NULL,
	"procurement_channel" text DEFAULT 'INFIMA_CUANTIA' NOT NULL,
	"status" "b2g_order_status" DEFAULT 'PROFORMA_ISSUED' NOT NULL,
	"purchase_order_number" text,
	"budget_cert_number" text,
	"soce_process_code" text,
	"activated_subscription_id" integer,
	"sri_invoice_sequential" text,
	"sri_access_key_49" text,
	"sri_authorized_at" timestamp,
	"bce_cur_reference" text,
	"paid_at" timestamp,
	"valid_until" timestamp NOT NULL,
	"proforma_sha256" text NOT NULL,
	"notes" text,
	"created_by_user_id" integer NOT NULL,
	"approved_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_webhook_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"external_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"signature_verified" boolean DEFAULT false NOT NULL,
	"payload_hash" text NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "webhook_process_status" DEFAULT 'PROCESSED' NOT NULL,
	"subscription_id" integer,
	"organization_id" integer,
	"user_id" integer,
	"amount_usd" numeric(10, 2) DEFAULT '0.00' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"error_message" text,
	"processed_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commercial_continuity_states" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"personal_subscription_id" integer,
	"covering_organization_id" integer,
	"covering_subscription_id" integer,
	"status" "continuity_status" DEFAULT 'ACTIVE_PERSONAL' NOT NULL,
	"zero_double_charge_active" boolean DEFAULT false NOT NULL,
	"preserved_remaining_days" integer DEFAULT 0 NOT NULL,
	"expansion_floor_seats" integer DEFAULT 1 NOT NULL,
	"expansion_floor_usd" numeric(10, 2) DEFAULT '0.00' NOT NULL,
	"credit_offset_usd" numeric(10, 2) DEFAULT '0.00' NOT NULL,
	"continuity_note" text DEFAULT '' NOT NULL,
	"last_transition_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_ledger_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"subscription_id" integer NOT NULL,
	"organization_id" integer,
	"user_id" integer,
	"tx_type" "credit_ledger_tx_type" NOT NULL,
	"delta_credits" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"reference_type" text NOT NULL,
	"reference_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"description" text NOT NULL,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "b2g_billing_orders" ADD CONSTRAINT "b2g_billing_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2g_billing_orders" ADD CONSTRAINT "b2g_billing_orders_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2g_billing_orders" ADD CONSTRAINT "b2g_billing_orders_activated_subscription_id_subscriptions_id_fk" FOREIGN KEY ("activated_subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2g_billing_orders" ADD CONSTRAINT "b2g_billing_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "b2g_billing_orders" ADD CONSTRAINT "b2g_billing_orders_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_webhook_events" ADD CONSTRAINT "billing_webhook_events_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_webhook_events" ADD CONSTRAINT "billing_webhook_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_webhook_events" ADD CONSTRAINT "billing_webhook_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_continuity_states" ADD CONSTRAINT "commercial_continuity_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_continuity_states" ADD CONSTRAINT "commercial_continuity_states_personal_subscription_id_subscriptions_id_fk" FOREIGN KEY ("personal_subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_continuity_states" ADD CONSTRAINT "commercial_continuity_states_covering_organization_id_organizations_id_fk" FOREIGN KEY ("covering_organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_continuity_states" ADD CONSTRAINT "commercial_continuity_states_covering_subscription_id_subscriptions_id_fk" FOREIGN KEY ("covering_subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger_entries" ADD CONSTRAINT "credit_ledger_entries_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_b2g_orders_proforma_number" ON "b2g_billing_orders" USING btree ("proforma_number");--> statement-breakpoint
CREATE INDEX "idx_b2g_orders_org_status" ON "b2g_billing_orders" USING btree ("organization_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_billing_webhook_external_event" ON "billing_webhook_events" USING btree ("provider","external_event_id");--> statement-breakpoint
CREATE INDEX "idx_billing_webhook_org" ON "billing_webhook_events" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_billing_webhook_user" ON "billing_webhook_events" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_continuity_user" ON "commercial_continuity_states" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "idx_continuity_org" ON "commercial_continuity_states" USING btree ("covering_organization_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_credit_ledger_idempotency" ON "credit_ledger_entries" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "idx_credit_ledger_subscription" ON "credit_ledger_entries" USING btree ("subscription_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_credit_ledger_org" ON "credit_ledger_entries" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_credit_ledger_user" ON "credit_ledger_entries" USING btree ("user_id","created_at");