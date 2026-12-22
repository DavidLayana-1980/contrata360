CREATE TYPE "public"."market_compliance_status" AS ENUM('CONFORME_ART149', 'OBSERVADO_MIN_PROFORMAS', 'ALERTA_DISPERSION');--> statement-breakpoint
CREATE TYPE "public"."market_quote_source" AS ENUM('PROFORMA_PROVEEDOR', 'HISTORICO_SERCOP', 'CATALOGO_REFERENCIAL', 'COTIZACION_INTERNACIONAL');--> statement-breakpoint
CREATE TYPE "public"."market_selection_method" AS ENUM('MEDIANA', 'PROMEDIO', 'MENOR_VALOR', 'PROMEDIO_SIN_ATIPICOS');--> statement-breakpoint
CREATE TYPE "public"."pac_item_status" AS ENUM('PLANNED', 'CERTIFIED', 'IN_PROCESS', 'EXECUTED', 'REFORMED_OUT');--> statement-breakpoint
CREATE TYPE "public"."pac_quarter" AS ENUM('C1', 'C2', 'C3');--> statement-breakpoint
CREATE TYPE "public"."pac_reform_type" AS ENUM('INCREMENTO', 'REDUCCION', 'REPROGRAMACION_CUATRIMESTRE', 'ELIMINACION', 'INCLUSION');--> statement-breakpoint
CREATE TABLE "alert_acknowledgements" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"organization_id" integer,
	"alert_key" text NOT NULL,
	"note" text DEFAULT 'Revisado por el responsable' NOT NULL,
	"acknowledged_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_studies" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer,
	"owner_user_id" integer NOT NULL,
	"pac_item_id" integer,
	"process_id" integer,
	"study_code" text NOT NULL,
	"title" text NOT NULL,
	"cpc_code" text NOT NULL,
	"purchase_type" text DEFAULT 'BIEN' NOT NULL,
	"selection_method" "market_selection_method" DEFAULT 'PROMEDIO_SIN_ATIPICOS' NOT NULL,
	"computed_budget_usd" numeric(14, 2) NOT NULL,
	"min_quote_usd" numeric(14, 2) NOT NULL,
	"max_quote_usd" numeric(14, 2) NOT NULL,
	"mean_quote_usd" numeric(14, 2) NOT NULL,
	"median_quote_usd" numeric(14, 2) NOT NULL,
	"dispersion_pct" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"outlier_count" integer DEFAULT 0 NOT NULL,
	"legal_compliance_status" "market_compliance_status" DEFAULT 'CONFORME_ART149' NOT NULL,
	"technical_justification" text NOT NULL,
	"integrity_sha256" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_study_quotes" (
	"id" serial PRIMARY KEY NOT NULL,
	"market_study_id" integer NOT NULL,
	"source_type" "market_quote_source" DEFAULT 'PROFORMA_PROVEEDOR' NOT NULL,
	"supplier_ruc" text NOT NULL,
	"supplier_name" text NOT NULL,
	"quote_number" text NOT NULL,
	"quoted_at" timestamp NOT NULL,
	"unit_price_usd" numeric(14, 2) NOT NULL,
	"quantity" numeric(12, 2) DEFAULT '1.00' NOT NULL,
	"subtotal_usd" numeric(14, 2) NOT NULL,
	"is_outlier" boolean DEFAULT false NOT NULL,
	"outlier_reason" text,
	"excluded_from_calculation" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pac_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer,
	"owner_user_id" integer NOT NULL,
	"fiscal_year" integer DEFAULT 2026 NOT NULL,
	"pac_code" text NOT NULL,
	"budget_line_code" text NOT NULL,
	"cpc_code" text NOT NULL,
	"description" text NOT NULL,
	"purchase_type" text DEFAULT 'BIEN' NOT NULL,
	"procedure_type" "procedure_type" NOT NULL,
	"quarter" "pac_quarter" DEFAULT 'C1' NOT NULL,
	"planned_budget_usd" numeric(14, 2) NOT NULL,
	"committed_budget_usd" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"status" "pac_item_status" DEFAULT 'PLANNED' NOT NULL,
	"linked_process_id" integer,
	"certification_number" text,
	"certified_at" timestamp,
	"certification_sha256" text,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pac_reforms" (
	"id" serial PRIMARY KEY NOT NULL,
	"pac_item_id" integer NOT NULL,
	"organization_id" integer,
	"reform_resolution_number" text NOT NULL,
	"reform_type" "pac_reform_type" NOT NULL,
	"previous_budget_usd" numeric(14, 2) NOT NULL,
	"new_budget_usd" numeric(14, 2) NOT NULL,
	"previous_quarter" "pac_quarter" NOT NULL,
	"new_quarter" "pac_quarter" NOT NULL,
	"justification" text NOT NULL,
	"sha256_hash" text NOT NULL,
	"approved_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "alert_acknowledgements" ADD CONSTRAINT "alert_acknowledgements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_acknowledgements" ADD CONSTRAINT "alert_acknowledgements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_studies" ADD CONSTRAINT "market_studies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_studies" ADD CONSTRAINT "market_studies_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_studies" ADD CONSTRAINT "market_studies_pac_item_id_pac_items_id_fk" FOREIGN KEY ("pac_item_id") REFERENCES "public"."pac_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_studies" ADD CONSTRAINT "market_studies_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_study_quotes" ADD CONSTRAINT "market_study_quotes_market_study_id_market_studies_id_fk" FOREIGN KEY ("market_study_id") REFERENCES "public"."market_studies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pac_items" ADD CONSTRAINT "pac_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pac_items" ADD CONSTRAINT "pac_items_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pac_items" ADD CONSTRAINT "pac_items_linked_process_id_processes_id_fk" FOREIGN KEY ("linked_process_id") REFERENCES "public"."processes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pac_reforms" ADD CONSTRAINT "pac_reforms_pac_item_id_pac_items_id_fk" FOREIGN KEY ("pac_item_id") REFERENCES "public"."pac_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pac_reforms" ADD CONSTRAINT "pac_reforms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pac_reforms" ADD CONSTRAINT "pac_reforms_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_alert_ack_user_key" ON "alert_acknowledgements" USING btree ("user_id","alert_key");--> statement-breakpoint
CREATE INDEX "idx_alert_ack_org" ON "alert_acknowledgements" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "idx_market_studies_org" ON "market_studies" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_market_studies_owner" ON "market_studies" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_market_quotes_study" ON "market_study_quotes" USING btree ("market_study_id");--> statement-breakpoint
CREATE INDEX "idx_pac_items_org_year" ON "pac_items" USING btree ("organization_id","fiscal_year","quarter");--> statement-breakpoint
CREATE INDEX "idx_pac_items_owner_year" ON "pac_items" USING btree ("owner_user_id","fiscal_year");--> statement-breakpoint
CREATE INDEX "idx_pac_items_cpc" ON "pac_items" USING btree ("cpc_code");--> statement-breakpoint
CREATE INDEX "idx_pac_reforms_item" ON "pac_reforms" USING btree ("pac_item_id","created_at");