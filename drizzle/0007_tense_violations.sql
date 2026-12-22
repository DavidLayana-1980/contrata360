CREATE TYPE "public"."convalidation_error_class" AS ENUM('ERROR_FORMA_CONVALIDABLE', 'ERROR_FONDO_NO_CONVALIDABLE');--> statement-breakpoint
CREATE TYPE "public"."convalidation_status" AS ENUM('REQUESTED', 'RESPONDED', 'ACCEPTED', 'REJECTED_UNCORRECTED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."precontractual_bid_status" AS ENUM('RECEIVED', 'IN_CONVALIDATION', 'QUALIFIED', 'DISQUALIFIED', 'RECOMMENDED_AWARD');--> statement-breakpoint
CREATE TYPE "public"."precontractual_recommendation" AS ENUM('ADJUDICAR', 'DECLARAR_DESIERTO_SIN_OFERTAS', 'DECLARAR_DESIERTO_INHABILITADOS', 'DECLARAR_DESIERTO_INCONVENIENTE', 'CANCELAR_ART34');--> statement-breakpoint
CREATE TYPE "public"."qa_status" AS ENUM('PENDING', 'ANSWERED', 'CLARIFIED_OFICIO');--> statement-breakpoint
CREATE TABLE "precontractual_bids" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"supplier_ruc" text NOT NULL,
	"supplier_name" text NOT NULL,
	"bid_code" text NOT NULL,
	"submitted_at" timestamp DEFAULT now() NOT NULL,
	"economic_offer_usd" numeric(14, 2) NOT NULL,
	"vae_declared_pct" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"meets_integrity" boolean DEFAULT true NOT NULL,
	"meets_technical" boolean DEFAULT true NOT NULL,
	"meets_experience" boolean DEFAULT true NOT NULL,
	"meets_financial" boolean DEFAULT true NOT NULL,
	"meets_vae_threshold" boolean DEFAULT true NOT NULL,
	"technical_score" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"economic_score" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"vae_bonus_score" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"total_score" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"status" "precontractual_bid_status" DEFAULT 'RECEIVED' NOT NULL,
	"disqualification_reason" text,
	"evaluation_notes" text DEFAULT '' NOT NULL,
	"evaluated_by_user_id" integer,
	"evaluated_at" timestamp,
	"integrity_sha256" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "precontractual_convalidations" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"bid_id" integer NOT NULL,
	"organization_id" integer,
	"convalidation_number" text NOT NULL,
	"error_class" "convalidation_error_class" DEFAULT 'ERROR_FORMA_CONVALIDABLE' NOT NULL,
	"legal_basis" text DEFAULT 'RGLOSNCP Art. 79 (Convalidación de errores de forma)' NOT NULL,
	"defect_description" text NOT NULL,
	"required_evidence" text NOT NULL,
	"business_days_granted" integer DEFAULT 2 NOT NULL,
	"due_at" timestamp NOT NULL,
	"status" "convalidation_status" DEFAULT 'REQUESTED' NOT NULL,
	"supplier_response_text" text,
	"supplier_evidence_ref" text,
	"responded_at" timestamp,
	"commission_decision_note" text,
	"decided_by_user_id" integer,
	"decided_at" timestamp,
	"sha256_hash" text NOT NULL,
	"created_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "precontractual_qualification_acts" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"act_number" text NOT NULL,
	"commission_chair_name" text NOT NULL,
	"commission_members_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"recommendation" "precontractual_recommendation" NOT NULL,
	"recommended_bid_id" integer,
	"recommended_supplier_ruc" text,
	"recommended_supplier_name" text,
	"recommended_amount_usd" numeric(14, 2),
	"total_bids_received" integer DEFAULT 0 NOT NULL,
	"total_bids_qualified" integer DEFAULT 0 NOT NULL,
	"legal_motivation" text NOT NULL,
	"evaluation_snapshot_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sha256_hash" text NOT NULL,
	"issued_by_user_id" integer NOT NULL,
	"issued_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "precontractual_questions" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer,
	"question_number" integer NOT NULL,
	"asked_by_label" text DEFAULT 'Oferente interesado (SOCE)' NOT NULL,
	"asked_by_ruc" text,
	"asked_by_user_id" integer NOT NULL,
	"category" text DEFAULT 'TECNICA' NOT NULL,
	"question_text" text NOT NULL,
	"answer_text" text,
	"modifies_object_warning" boolean DEFAULT false NOT NULL,
	"status" "qa_status" DEFAULT 'PENDING' NOT NULL,
	"answered_by_user_id" integer,
	"answered_at" timestamp,
	"sha256_hash" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "precontractual_bids" ADD CONSTRAINT "precontractual_bids_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_bids" ADD CONSTRAINT "precontractual_bids_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_bids" ADD CONSTRAINT "precontractual_bids_evaluated_by_user_id_users_id_fk" FOREIGN KEY ("evaluated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_convalidations" ADD CONSTRAINT "precontractual_convalidations_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_convalidations" ADD CONSTRAINT "precontractual_convalidations_bid_id_precontractual_bids_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."precontractual_bids"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_convalidations" ADD CONSTRAINT "precontractual_convalidations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_convalidations" ADD CONSTRAINT "precontractual_convalidations_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_convalidations" ADD CONSTRAINT "precontractual_convalidations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_qualification_acts" ADD CONSTRAINT "precontractual_qualification_acts_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_qualification_acts" ADD CONSTRAINT "precontractual_qualification_acts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_qualification_acts" ADD CONSTRAINT "precontractual_qualification_acts_recommended_bid_id_precontractual_bids_id_fk" FOREIGN KEY ("recommended_bid_id") REFERENCES "public"."precontractual_bids"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_qualification_acts" ADD CONSTRAINT "precontractual_qualification_acts_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_questions" ADD CONSTRAINT "precontractual_questions_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_questions" ADD CONSTRAINT "precontractual_questions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_questions" ADD CONSTRAINT "precontractual_questions_asked_by_user_id_users_id_fk" FOREIGN KEY ("asked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precontractual_questions" ADD CONSTRAINT "precontractual_questions_answered_by_user_id_users_id_fk" FOREIGN KEY ("answered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_precontractual_bid_proc_ruc" ON "precontractual_bids" USING btree ("process_id","supplier_ruc");--> statement-breakpoint
CREATE INDEX "idx_precontractual_bids_process" ON "precontractual_bids" USING btree ("process_id","status");--> statement-breakpoint
CREATE INDEX "idx_precontractual_conv_process" ON "precontractual_convalidations" USING btree ("process_id","status");--> statement-breakpoint
CREATE INDEX "idx_precontractual_conv_bid" ON "precontractual_convalidations" USING btree ("bid_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_precontractual_act_number" ON "precontractual_qualification_acts" USING btree ("process_id","act_number");--> statement-breakpoint
CREATE INDEX "idx_precontractual_acts_process" ON "precontractual_qualification_acts" USING btree ("process_id","issued_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_precontractual_q_num" ON "precontractual_questions" USING btree ("process_id","question_number");--> statement-breakpoint
CREATE INDEX "idx_precontractual_q_process" ON "precontractual_questions" USING btree ("process_id","status");