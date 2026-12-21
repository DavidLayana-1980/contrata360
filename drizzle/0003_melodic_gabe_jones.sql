CREATE TYPE "public"."failure_root_cause" AS ENUM('TDR_DEFICIENTE', 'CPC_INCORRECTO', 'PRESUPUESTO_IRREAL', 'ERROR_SOCE_PLAZOS', 'INHABILIDAD_OFERENTE', 'VIOLACION_SOD', 'FALTA_CONCURRENCIA', 'REQUISITO_RESTRICTIVO', 'DEMORA_INTERNA_BUROCRACIA', 'OTRO');--> statement-breakpoint
CREATE TYPE "public"."internal_policy_doc_type" AS ENUM('REGLAMENTO_INTERNO', 'INSTRUCTIVO_COMPRAS', 'RESOLUCION_DELEGACION', 'MANUAL_PROCESOS', 'FLUJO_APROBACIONES');--> statement-breakpoint
CREATE TYPE "public"."policy_compliance_status" AS ENUM('COMPATIBLE', 'COMPATIBLE_WITH_OBSERVATIONS', 'CONFLICT_LEGAL');--> statement-breakpoint
CREATE TYPE "public"."simplification_status" AS ENUM('PROPOSED', 'ACCEPTED', 'APPLIED', 'DISMISSED');--> statement-breakpoint
CREATE TABLE "internal_normative_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"title" text NOT NULL,
	"doc_type" "internal_policy_doc_type" NOT NULL,
	"resolution_number" text DEFAULT '' NOT NULL,
	"effective_date" timestamp,
	"summary" text DEFAULT '' NOT NULL,
	"raw_content_text" text DEFAULT '' NOT NULL,
	"workflow_steps_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"compliance_status" "policy_compliance_status" DEFAULT 'COMPATIBLE' NOT NULL,
	"compatibility_findings_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"baseline_total_hours" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"optimized_total_hours" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"potential_hours_saved" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"sha256_hash" text NOT NULL,
	"uploaded_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_failure_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer NOT NULL,
	"outcome_type" text NOT NULL,
	"failed_phase" "process_phase" NOT NULL,
	"responsible_area_code" "area_code" NOT NULL,
	"responsible_user_id" integer,
	"root_cause_category" "failure_root_cause" NOT NULL,
	"legal_citation" text NOT NULL,
	"summary" text NOT NULL,
	"corrective_action" text DEFAULT '' NOT NULL,
	"rework_hours_lost" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"budget_impacted_usd" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"preventable" boolean DEFAULT true NOT NULL,
	"recorded_by_user_id" integer NOT NULL,
	"occurred_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workflow_simplification_recommendations" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"normative_document_id" integer NOT NULL,
	"recommendation_code" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"affected_areas_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"legal_basis" text NOT NULL,
	"control_impact_check" text NOT NULL,
	"estimated_hours_saved" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"priority" text DEFAULT 'MEDIUM' NOT NULL,
	"status" "simplification_status" DEFAULT 'PROPOSED' NOT NULL,
	"decision_note" text,
	"decided_by_user_id" integer,
	"decided_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "internal_normative_documents" ADD CONSTRAINT "internal_normative_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_normative_documents" ADD CONSTRAINT "internal_normative_documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_failure_events" ADD CONSTRAINT "process_failure_events_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_failure_events" ADD CONSTRAINT "process_failure_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_failure_events" ADD CONSTRAINT "process_failure_events_responsible_user_id_users_id_fk" FOREIGN KEY ("responsible_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_failure_events" ADD CONSTRAINT "process_failure_events_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_simplification_recommendations" ADD CONSTRAINT "workflow_simplification_recommendations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_simplification_recommendations" ADD CONSTRAINT "workflow_simplification_recommendations_normative_document_id_internal_normative_documents_id_fk" FOREIGN KEY ("normative_document_id") REFERENCES "public"."internal_normative_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_simplification_recommendations" ADD CONSTRAINT "workflow_simplification_recommendations_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_internal_normatives_org" ON "internal_normative_documents" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "idx_internal_normatives_status" ON "internal_normative_documents" USING btree ("organization_id","compliance_status");--> statement-breakpoint
CREATE INDEX "idx_failure_events_org_outcome" ON "process_failure_events" USING btree ("organization_id","outcome_type");--> statement-breakpoint
CREATE INDEX "idx_failure_events_org_cause" ON "process_failure_events" USING btree ("organization_id","root_cause_category");--> statement-breakpoint
CREATE INDEX "idx_failure_events_process" ON "process_failure_events" USING btree ("process_id");--> statement-breakpoint
CREATE INDEX "idx_simplification_recs_org_status" ON "workflow_simplification_recommendations" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "idx_simplification_recs_doc" ON "workflow_simplification_recommendations" USING btree ("normative_document_id");