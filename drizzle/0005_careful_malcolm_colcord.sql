CREATE TYPE "public"."guarantee_status" AS ENUM('ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'RELEASED', 'EXECUTED');--> statement-breakpoint
CREATE TYPE "public"."guarantee_type" AS ENUM('FIEL_CUMPLIMIENTO', 'BUEN_USO_ANTICIPO', 'GARANTIA_TECNICA');--> statement-breakpoint
CREATE TYPE "public"."payment_installment_status" AS ENUM('DRAFT', 'SUBMITTED', 'TECH_APPROVED', 'ADMIN_APPROVED', 'PAID', 'OBSERVED');--> statement-breakpoint
CREATE TYPE "public"."reception_act_type" AS ENUM('PARCIAL', 'PROVISIONAL', 'DEFINITIVA', 'UNICA');--> statement-breakpoint
CREATE TABLE "contract_guarantees" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"guarantee_type" "guarantee_type" NOT NULL,
	"policy_number" text NOT NULL,
	"issuer_name" text NOT NULL,
	"amount_usd" numeric(14, 2) NOT NULL,
	"coverage_pct" numeric(6, 2) DEFAULT '5.00' NOT NULL,
	"issued_at" timestamp NOT NULL,
	"expires_at" timestamp NOT NULL,
	"status" "guarantee_status" DEFAULT 'ACTIVE' NOT NULL,
	"renewal_alert_days" integer DEFAULT 15 NOT NULL,
	"custody_notes" text DEFAULT '' NOT NULL,
	"released_at" timestamp,
	"recorded_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_payment_installments" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"installment_number" integer NOT NULL,
	"title" text NOT NULL,
	"deliverable_summary" text DEFAULT '' NOT NULL,
	"due_date" timestamp NOT NULL,
	"delivered_at" timestamp,
	"delay_days" integer DEFAULT 0 NOT NULL,
	"net_amount_usd" numeric(14, 2) NOT NULL,
	"iva_rate_pct" numeric(5, 2) DEFAULT '15.00' NOT NULL,
	"iva_amount_usd" numeric(14, 2) NOT NULL,
	"daily_penalty_per_mil" numeric(6, 2) DEFAULT '1.00' NOT NULL,
	"penalty_amount_usd" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"sercop_04_retention_usd" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"advance_amortization_usd" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"payable_total_usd" numeric(14, 2) NOT NULL,
	"supplier_invoice_number" text,
	"bce_cur_reference" text,
	"status" "payment_installment_status" DEFAULT 'SUBMITTED' NOT NULL,
	"observation_note" text,
	"submitted_by_user_id" integer NOT NULL,
	"approved_by_tech_user_id" integer,
	"approved_by_admin_user_id" integer,
	"paid_at" timestamp,
	"integrity_sha256" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_reception_acts" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"act_type" "reception_act_type" NOT NULL,
	"act_number" text NOT NULL,
	"signed_at" timestamp NOT NULL,
	"contract_admin_user_id" integer NOT NULL,
	"non_intervening_tech_user_id" integer,
	"warehouse_user_id" integer,
	"sod_verified_nci401" boolean DEFAULT false NOT NULL,
	"sod_verification_note" text DEFAULT '' NOT NULL,
	"technical_conformity_summary" text NOT NULL,
	"economic_liquidation_json" jsonb NOT NULL,
	"storage_key" text,
	"sha256_hash" text NOT NULL,
	"created_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contract_guarantees" ADD CONSTRAINT "contract_guarantees_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_guarantees" ADD CONSTRAINT "contract_guarantees_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_guarantees" ADD CONSTRAINT "contract_guarantees_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_payment_installments" ADD CONSTRAINT "contract_payment_installments_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_payment_installments" ADD CONSTRAINT "contract_payment_installments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_payment_installments" ADD CONSTRAINT "contract_payment_installments_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_payment_installments" ADD CONSTRAINT "contract_payment_installments_approved_by_tech_user_id_users_id_fk" FOREIGN KEY ("approved_by_tech_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_payment_installments" ADD CONSTRAINT "contract_payment_installments_approved_by_admin_user_id_users_id_fk" FOREIGN KEY ("approved_by_admin_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_reception_acts" ADD CONSTRAINT "contract_reception_acts_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_reception_acts" ADD CONSTRAINT "contract_reception_acts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_reception_acts" ADD CONSTRAINT "contract_reception_acts_contract_admin_user_id_users_id_fk" FOREIGN KEY ("contract_admin_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_reception_acts" ADD CONSTRAINT "contract_reception_acts_non_intervening_tech_user_id_users_id_fk" FOREIGN KEY ("non_intervening_tech_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_reception_acts" ADD CONSTRAINT "contract_reception_acts_warehouse_user_id_users_id_fk" FOREIGN KEY ("warehouse_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_reception_acts" ADD CONSTRAINT "contract_reception_acts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_contract_guarantees_process" ON "contract_guarantees" USING btree ("process_id","status");--> statement-breakpoint
CREATE INDEX "idx_contract_guarantees_expires" ON "contract_guarantees" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_contract_installment_num" ON "contract_payment_installments" USING btree ("process_id","installment_number");--> statement-breakpoint
CREATE INDEX "idx_contract_installments_process" ON "contract_payment_installments" USING btree ("process_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_reception_act_process_number" ON "contract_reception_acts" USING btree ("process_id","act_number");--> statement-breakpoint
CREATE INDEX "idx_reception_acts_process" ON "contract_reception_acts" USING btree ("process_id","act_type");