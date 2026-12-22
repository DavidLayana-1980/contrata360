CREATE TYPE "public"."contract_modification_status" AS ENUM('DRAFT', 'APPROVED', 'REJECTED_OVER_CAP', 'EXECUTED');--> statement-breakpoint
CREATE TYPE "public"."contract_modification_type" AS ENUM('CONTRATO_COMPLEMENTARIO', 'DIFERENCIA_CANTIDADES', 'ORDEN_TRABAJO_COSTO_MAS_PORCENTAJE', 'PRORROGA_PLAZO', 'SUSPENSION_PLAZO');--> statement-breakpoint
CREATE TYPE "public"."contract_termination_status" AS ENUM('NOTICE_10_DAYS_ISSUED', 'IN_LIQUIDATION', 'RESOLVED', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."contract_termination_type" AS ENUM('CUMPLIMIENTO_OBLIGACIONES', 'MUTUO_ACUERDO', 'SENTENCIA_LAUDO', 'UNILATERAL_ENTIDAD');--> statement-breakpoint
CREATE TYPE "public"."dossier_integrity_status" AS ENUM('VERIFIED_INTACT', 'WARNING_INCOMPLETE', 'TAMPER_DETECTED');--> statement-breakpoint
CREATE TABLE "contract_modifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"modification_number" text NOT NULL,
	"modification_type" "contract_modification_type" NOT NULL,
	"legal_citation" text NOT NULL,
	"original_budget_usd" numeric(14, 2) NOT NULL,
	"delta_amount_usd" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"cumulative_pct" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"legal_cap_pct" numeric(6, 2) DEFAULT '8.00' NOT NULL,
	"exceeds_legal_cap" boolean DEFAULT false NOT NULL,
	"delta_days" integer DEFAULT 0 NOT NULL,
	"justification" text NOT NULL,
	"budget_cert_number" text,
	"guarantee_reinforcement_required" boolean DEFAULT false NOT NULL,
	"status" "contract_modification_status" DEFAULT 'DRAFT' NOT NULL,
	"sha256_hash" text NOT NULL,
	"created_by_user_id" integer NOT NULL,
	"approved_by_user_id" integer,
	"approved_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_terminations" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"termination_number" text NOT NULL,
	"termination_type" "contract_termination_type" NOT NULL,
	"legal_citation" text NOT NULL,
	"causal_summary" text NOT NULL,
	"prior_notice_issued_at" timestamp,
	"prior_notice_due_at" timestamp,
	"contractor_defense_text" text,
	"economic_liquidation_summary" text DEFAULT '' NOT NULL,
	"pending_balance_usd" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"penalties_applied_usd" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"execute_guarantees" boolean DEFAULT false NOT NULL,
	"notify_sercop_incumplido" boolean DEFAULT false NOT NULL,
	"resolution_number" text,
	"status" "contract_termination_status" DEFAULT 'IN_LIQUIDATION' NOT NULL,
	"sha256_hash" text NOT NULL,
	"issued_by_user_id" integer NOT NULL,
	"resolved_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "electronic_dossier_exports" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"folio_code" text NOT NULL,
	"total_folios" integer DEFAULT 0 NOT NULL,
	"verified_hashes_count" integer DEFAULT 0 NOT NULL,
	"broken_chain_count" integer DEFAULT 0 NOT NULL,
	"integrity_status" "dossier_integrity_status" DEFAULT 'VERIFIED_INTACT' NOT NULL,
	"manifest_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"root_merkle_sha256" text NOT NULL,
	"exported_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contract_modifications" ADD CONSTRAINT "contract_modifications_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_modifications" ADD CONSTRAINT "contract_modifications_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_modifications" ADD CONSTRAINT "contract_modifications_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_modifications" ADD CONSTRAINT "contract_modifications_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_terminations" ADD CONSTRAINT "contract_terminations_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_terminations" ADD CONSTRAINT "contract_terminations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_terminations" ADD CONSTRAINT "contract_terminations_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "electronic_dossier_exports" ADD CONSTRAINT "electronic_dossier_exports_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "electronic_dossier_exports" ADD CONSTRAINT "electronic_dossier_exports_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "electronic_dossier_exports" ADD CONSTRAINT "electronic_dossier_exports_exported_by_user_id_users_id_fk" FOREIGN KEY ("exported_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_contract_mod_number" ON "contract_modifications" USING btree ("process_id","modification_number");--> statement-breakpoint
CREATE INDEX "idx_contract_mods_process" ON "contract_modifications" USING btree ("process_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_contract_term_number" ON "contract_terminations" USING btree ("process_id","termination_number");--> statement-breakpoint
CREATE INDEX "idx_contract_terms_process" ON "contract_terminations" USING btree ("process_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dossier_export_code" ON "electronic_dossier_exports" USING btree ("process_id","folio_code");--> statement-breakpoint
CREATE INDEX "idx_dossier_exports_process" ON "electronic_dossier_exports" USING btree ("process_id","created_at");