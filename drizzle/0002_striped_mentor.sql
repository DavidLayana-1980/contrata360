CREATE TYPE "public"."federation_status" AS ENUM('PENDING_CONSENT', 'APPROVED_CONSOLIDATED', 'REJECTED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."participant_lifecycle" AS ENUM('ACTIVE', 'SUBROGATED', 'EXCUSED', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."subrogation_reason" AS ENUM('VACACIONES', 'LICENCIA_MEDICA', 'DESVINCULACION', 'EXCUSA_CONFLICTO_INTERES', 'ROTACION_ADMINISTRATIVA', 'DELEGACION_MOTIVADA');--> statement-breakpoint
CREATE TABLE "federation_consolidation_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer NOT NULL,
	"entity_ruc" text NOT NULL,
	"target_user_id" integer NOT NULL,
	"requested_by_user_id" integer NOT NULL,
	"administrative_act_ref" text NOT NULL,
	"request_message" text NOT NULL,
	"status" "federation_status" DEFAULT 'PENDING_CONSENT' NOT NULL,
	"decision_note" text,
	"consent_text_version" text DEFAULT 'LOPDP-EC-v1.0' NOT NULL,
	"consent_receipt_hash" text,
	"consent_ip_address" text,
	"responded_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_role_observations" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"target_submission_id" integer NOT NULL,
	"target_area_code" "area_code" NOT NULL,
	"author_user_id" integer NOT NULL,
	"author_role_label" text NOT NULL,
	"severity" text DEFAULT 'RECOMMENDATION' NOT NULL,
	"observation_text" text NOT NULL,
	"legal_citation" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_role_submissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"participant_id" integer NOT NULL,
	"area_code" "area_code" NOT NULL,
	"version_number" integer NOT NULL,
	"submission_type" text NOT NULL,
	"title" text NOT NULL,
	"content_text" text NOT NULL,
	"structured_data_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"attachment_name" text,
	"previous_submission_id" integer,
	"previous_hash" text DEFAULT 'GENESIS' NOT NULL,
	"content_sha256" text NOT NULL,
	"chain_sha256" text NOT NULL,
	"submitted_by_user_id" integer NOT NULL,
	"submitted_by_cedula" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_role_subrogations" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"area_code" "area_code" NOT NULL,
	"outgoing_participant_id" integer NOT NULL,
	"incoming_participant_id" integer NOT NULL,
	"reason_code" "subrogation_reason" NOT NULL,
	"administrative_act_ref" text NOT NULL,
	"justification" text NOT NULL,
	"handover_hash" text NOT NULL,
	"executed_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_context_read_matrix" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer,
	"reader_area_code" "area_code" NOT NULL,
	"source_area_code" "area_code" NOT NULL,
	"can_read" boolean DEFAULT true NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"updated_by_user_id" integer,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "process_participants" ADD COLUMN "lifecycle_status" "participant_lifecycle" DEFAULT 'ACTIVE' NOT NULL;--> statement-breakpoint
ALTER TABLE "process_participants" ADD COLUMN "assigned_from_portal" text DEFAULT 'ENTITY_CONSOLE' NOT NULL;--> statement-breakpoint
ALTER TABLE "process_participants" ADD COLUMN "subrogated_from_participant_id" integer;--> statement-breakpoint
ALTER TABLE "process_participants" ADD COLUMN "ended_at" timestamp;--> statement-breakpoint
ALTER TABLE "federation_consolidation_requests" ADD CONSTRAINT "federation_consolidation_requests_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "federation_consolidation_requests" ADD CONSTRAINT "federation_consolidation_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "federation_consolidation_requests" ADD CONSTRAINT "federation_consolidation_requests_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "federation_consolidation_requests" ADD CONSTRAINT "federation_consolidation_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_observations" ADD CONSTRAINT "process_role_observations_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_observations" ADD CONSTRAINT "process_role_observations_target_submission_id_process_role_submissions_id_fk" FOREIGN KEY ("target_submission_id") REFERENCES "public"."process_role_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_observations" ADD CONSTRAINT "process_role_observations_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_submissions" ADD CONSTRAINT "process_role_submissions_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_submissions" ADD CONSTRAINT "process_role_submissions_participant_id_process_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."process_participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_submissions" ADD CONSTRAINT "process_role_submissions_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_subrogations" ADD CONSTRAINT "process_role_subrogations_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_subrogations" ADD CONSTRAINT "process_role_subrogations_outgoing_participant_id_process_participants_id_fk" FOREIGN KEY ("outgoing_participant_id") REFERENCES "public"."process_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_subrogations" ADD CONSTRAINT "process_role_subrogations_incoming_participant_id_process_participants_id_fk" FOREIGN KEY ("incoming_participant_id") REFERENCES "public"."process_participants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_role_subrogations" ADD CONSTRAINT "process_role_subrogations_executed_by_user_id_users_id_fk" FOREIGN KEY ("executed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_context_read_matrix" ADD CONSTRAINT "role_context_read_matrix_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_context_read_matrix" ADD CONSTRAINT "role_context_read_matrix_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_federation_org_status" ON "federation_consolidation_requests" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "idx_federation_target_user" ON "federation_consolidation_requests" USING btree ("target_user_id","status");--> statement-breakpoint
CREATE INDEX "idx_federation_process" ON "federation_consolidation_requests" USING btree ("process_id");--> statement-breakpoint
CREATE INDEX "idx_role_obs_process" ON "process_role_observations" USING btree ("process_id");--> statement-breakpoint
CREATE INDEX "idx_role_obs_submission" ON "process_role_observations" USING btree ("target_submission_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_submission_proc_area_version" ON "process_role_submissions" USING btree ("process_id","area_code","version_number");--> statement-breakpoint
CREATE INDEX "idx_submissions_process_area" ON "process_role_submissions" USING btree ("process_id","area_code");--> statement-breakpoint
CREATE INDEX "idx_subrogations_process" ON "process_role_subrogations" USING btree ("process_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_context_read_matrix" ON "role_context_read_matrix" USING btree ("organization_id","reader_area_code","source_area_code");--> statement-breakpoint
CREATE INDEX "idx_context_matrix_org" ON "role_context_read_matrix" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "idx_process_participant_active" ON "process_participants" USING btree ("process_id","area_code","lifecycle_status");