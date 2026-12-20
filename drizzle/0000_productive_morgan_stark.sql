CREATE TYPE "public"."antivirus_status" AS ENUM('PASS', 'WARN', 'FAIL');--> statement-breakpoint
CREATE TYPE "public"."area_code" AS ENUM('REQUIRENTE', 'PLANIFICACION_PAC', 'COMPRAS_PUBLICAS', 'FINANCIERO_PRESUPUESTO', 'JURIDICO', 'COMISION_TECNICA', 'MAXIMA_AUTORIDAD', 'ADMINISTRADOR_CONTRATO', 'FISCALIZADOR', 'TECNICO_RECEPCION', 'GUARDALMACEN_BODEGA', 'CONTABILIDAD_TESORERIA', 'AUDITORIA_INTERNA', 'PROVEEDOR_GERENCIA', 'PROVEEDOR_OFERTAS', 'PROVEEDOR_TECNICO', 'PROVEEDOR_FINANCIERO');--> statement-breakpoint
CREATE TYPE "public"."bid_decision" AS ENUM('ANALYZING', 'GO', 'NO_GO', 'SUBMITTED', 'AWARDED', 'NOT_AWARDED');--> statement-breakpoint
CREATE TYPE "public"."document_visibility" AS ENUM('PRIVATE_ORG', 'SHARED_CONTRACT', 'PUBLIC_TEMPLATE');--> statement-breakpoint
CREATE TYPE "public"."entity_size_mode" AS ENUM('STRICT_CORPORATE', 'SMALL_ENTITY_LT3');--> statement-breakpoint
CREATE TYPE "public"."normative_level" AS ENUM('LEGAL', 'INTERNAL_POLICY', 'BEST_PRACTICE');--> statement-breakpoint
CREATE TYPE "public"."onboarding_doc_status" AS ENUM('VALID', 'EXPIRING_SOON', 'EXPIRED', 'MISSING', 'NOT_APPLICABLE');--> statement-breakpoint
CREATE TYPE "public"."organization_type" AS ENUM('ENTITY', 'SUPPLIER', 'CONSULTANT');--> statement-breakpoint
CREATE TYPE "public"."plan_audience" AS ENUM('PUBLIC_SERVANT', 'ENTITY', 'SUPPLIER', 'CONSULTANT_MULTI_RUC');--> statement-breakpoint
CREATE TYPE "public"."procedure_type" AS ENUM('CATALOGO_ELECTRONICO', 'INFIMA_CUANTIA', 'SUBASTA_INVERSA', 'LICITACION', 'CONCURSO_CONSULTORIA', 'GIRO_ESPECIFICO_NEGOCIO', 'REGIMEN_ESPECIAL');--> statement-breakpoint
CREATE TYPE "public"."process_phase" AS ENUM('PREPARATORIA', 'PRECONTRACTUAL', 'CONTRACTUAL', 'CIERRE_EVALUACION');--> statement-breakpoint
CREATE TYPE "public"."requirement_severity" AS ENUM('REQUIRED_BLOCKING', 'OPTIONAL_ADVISORY');--> statement-breakpoint
CREATE TYPE "public"."return_category" AS ENUM('LEGAL', 'INTERNAL_POLICY', 'TECHNICAL_NUMERIC');--> statement-breakpoint
CREATE TYPE "public"."subscription_owner_type" AS ENUM('USER', 'ORGANIZATION');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('ACTIVE', 'TRIAL', 'PAST_DUE', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('PENDING', 'IN_PROGRESS', 'RETURNED', 'COMPLETED', 'BLOCKED');--> statement-breakpoint
CREATE TYPE "public"."user_operating_mode" AS ENUM('ENTITY_MULTIAREA', 'INDIVIDUAL_SERVANT', 'SUPPLIER', 'CONSULTANT_MULTI_RUC');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer,
	"process_id" integer,
	"actor_user_id" integer,
	"actor_area_code" "area_code",
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"payload_hash" text NOT NULL,
	"details_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bid_analyses" (
	"id" serial PRIMARY KEY NOT NULL,
	"supplier_org_id" integer NOT NULL,
	"soce_code" text NOT NULL,
	"entity_name" text NOT NULL,
	"process_title" text NOT NULL,
	"procedure_type" "procedure_type" NOT NULL,
	"cpc_code" text NOT NULL,
	"budget_usd" numeric(14, 2) NOT NULL,
	"decision" "bid_decision" DEFAULT 'ANALYZING' NOT NULL,
	"go_no_go_reason" text,
	"pliego_storage_key" text,
	"tdr_storage_key" text,
	"requirements_matrix_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"evaluation_params_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"risk_alerts_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generated_questions_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consultant_client_rucs" (
	"id" serial PRIMARY KEY NOT NULL,
	"consultant_org_id" integer NOT NULL,
	"supplier_org_id" integer NOT NULL,
	"granted_by_user_id" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cpc_catalog" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"parent_code_5" text NOT NULL,
	"description" text NOT NULL,
	"is_catalogo_electronico" boolean DEFAULT false NOT NULL,
	"is_restricted" boolean DEFAULT false NOT NULL,
	"requires_desbloqueo_flow" boolean DEFAULT false NOT NULL,
	"is_normalized" boolean DEFAULT true NOT NULL,
	"is_consultoria" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cpc_catalog_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "document_templates" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer,
	"doc_type" text NOT NULL,
	"name" text NOT NULL,
	"iso_code" text,
	"is_official_sercop_inalterable" boolean DEFAULT false NOT NULL,
	"storage_key" text,
	"mapped_variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"antivirus_status" "antivirus_status" DEFAULT 'PASS' NOT NULL,
	"antivirus_findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entitlements" (
	"id" serial PRIMARY KEY NOT NULL,
	"subscription_id" integer NOT NULL,
	"feature_key" text NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"numeric_limit" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_bank_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer,
	"visibility" "document_visibility" DEFAULT 'PRIVATE_ORG' NOT NULL,
	"cpc_code" text NOT NULL,
	"procedure_type" "procedure_type" NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"lessons_learned" text DEFAULT '' NOT NULL,
	"source_process_id" integer,
	"is_anonymized_verified" boolean DEFAULT false NOT NULL,
	"template_data_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "normative_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"normative_version_id" integer NOT NULL,
	"rule_code" text NOT NULL,
	"phase" "process_phase",
	"procedure_type" "procedure_type",
	"level" "normative_level" DEFAULT 'LEGAL' NOT NULL,
	"citation" text NOT NULL,
	"literal_text" text NOT NULL,
	"what_proceeds" text NOT NULL,
	"what_does_not_proceed" text NOT NULL,
	"is_blocking" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "normative_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"effective_from" timestamp NOT NULL,
	"effective_to" timestamp,
	"summary" text DEFAULT '' NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "normative_versions_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "onboarding_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_type" "subscription_owner_type" NOT NULL,
	"owner_user_id" integer,
	"owner_org_id" integer,
	"requirement_id" integer NOT NULL,
	"status" "onboarding_doc_status" DEFAULT 'MISSING' NOT NULL,
	"file_name" text,
	"storage_key" text,
	"sha256_hash" text,
	"issued_at" timestamp,
	"expires_at" timestamp,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "onboarding_requirements" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"target_mode" "user_operating_mode" NOT NULL,
	"role_scope" "area_code",
	"title" text NOT NULL,
	"description" text NOT NULL,
	"severity" "requirement_severity" NOT NULL,
	"unlocked_capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warning_when_missing" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "onboarding_requirements_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "organization_memberships" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"area_code" "area_code" NOT NULL,
	"job_title" text DEFAULT '' NOT NULL,
	"is_org_admin" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" "organization_type" NOT NULL,
	"name" text NOT NULL,
	"ruc" text NOT NULL,
	"entity_size_mode" "entity_size_mode" DEFAULT 'STRICT_CORPORATE' NOT NULL,
	"gen_enabled" boolean DEFAULT false NOT NULL,
	"gen_sercop_resolution" text,
	"gen_reglamento_published_at" timestamp,
	"gen_allowed_cpcs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"internal_sla_config" jsonb DEFAULT '{"REQUIRENTE":24,"PLANIFICACION_PAC":16,"COMPRAS_PUBLICAS":24,"FINANCIERO_PRESUPUESTO":16,"JURIDICO":24,"MAXIMA_AUTORIDAD":16,"GUARDALMACEN_BODEGA":16,"CONTABILIDAD_TESORERIA":24}'::jsonb NOT NULL,
	"holiday_calendar" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"audience" "plan_audience" NOT NULL,
	"billing_cycle" text DEFAULT 'MONTHLY' NOT NULL,
	"price_usd" numeric(10, 2) DEFAULT '0.00' NOT NULL,
	"entitlements_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "plans_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "process_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"template_id" integer,
	"phase" "process_phase" NOT NULL,
	"doc_type" text NOT NULL,
	"file_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"sha256_hash" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"visibility" "document_visibility" DEFAULT 'PRIVATE_ORG' NOT NULL,
	"has_electronic_signature" boolean DEFAULT false NOT NULL,
	"uploaded_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_participants" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"area_code" "area_code" NOT NULL,
	"process_role" text NOT NULL,
	"has_vote" boolean DEFAULT true NOT NULL,
	"sod_exception_approved" boolean DEFAULT false NOT NULL,
	"sod_exception_justification" text,
	"excuse_objection_reason" text,
	"assigned_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_returns" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"task_id" integer,
	"from_area_code" "area_code" NOT NULL,
	"to_area_code" "area_code" NOT NULL,
	"returned_by_user_id" integer NOT NULL,
	"category" "return_category" NOT NULL,
	"normative_rule_id" integer,
	"observed_field" text NOT NULL,
	"reason" text NOT NULL,
	"required_fix" text NOT NULL,
	"extra_hours_added" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"resolved_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "process_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"phase" "process_phase" NOT NULL,
	"area_code" "area_code" NOT NULL,
	"title" text NOT NULL,
	"parallel_group" text,
	"sequence_order" integer DEFAULT 1 NOT NULL,
	"status" "task_status" DEFAULT 'PENDING' NOT NULL,
	"assigned_user_id" integer,
	"entered_at" timestamp,
	"completed_at" timestamp,
	"sla_due_at" timestamp,
	"legal_due_at" timestamp,
	"normative_rule_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "processes" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer,
	"owner_user_id" integer,
	"code" text NOT NULL,
	"soce_code" text,
	"title" text NOT NULL,
	"object_description" text NOT NULL,
	"procedure_type" "procedure_type" NOT NULL,
	"normative_version_id" integer NOT NULL,
	"cpc_code" text NOT NULL,
	"cpc_justification" text DEFAULT '' NOT NULL,
	"budget_usd" numeric(14, 2) NOT NULL,
	"fiscal_year" integer NOT NULL,
	"current_phase" "process_phase" DEFAULT 'PREPARATORIA' NOT NULL,
	"current_area_code" "area_code" DEFAULT 'REQUIRENTE' NOT NULL,
	"is_gen_process" boolean DEFAULT false NOT NULL,
	"awarded_supplier_ruc" text,
	"awarded_supplier_name" text,
	"legal_due_at" timestamp,
	"internal_sla_due_at" timestamp,
	"internal_policy_extra_hours" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"contract_signed_at" timestamp,
	"requires_sercop_04_retention" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "processes_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_type" "subscription_owner_type" NOT NULL,
	"owner_user_id" integer,
	"owner_org_id" integer,
	"plan_id" integer NOT NULL,
	"status" "subscription_status" DEFAULT 'ACTIVE' NOT NULL,
	"credit_balance" integer DEFAULT 0 NOT NULL,
	"current_period_start" timestamp DEFAULT now() NOT NULL,
	"current_period_end" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_vault_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"supplier_org_id" integer NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"file_name" text,
	"storage_key" text,
	"sha256_hash" text,
	"issued_at" timestamp,
	"expires_at" timestamp,
	"status" "onboarding_doc_status" DEFAULT 'VALID' NOT NULL,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"email" text NOT NULL,
	"full_name" text DEFAULT '' NOT NULL,
	"sercop_cert_number" text,
	"sercop_cert_expires_at" timestamp,
	"default_mode" "user_operating_mode" DEFAULT 'ENTITY_MULTIAREA' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_uid_unique" UNIQUE("uid")
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_analyses" ADD CONSTRAINT "bid_analyses_supplier_org_id_organizations_id_fk" FOREIGN KEY ("supplier_org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_analyses" ADD CONSTRAINT "bid_analyses_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consultant_client_rucs" ADD CONSTRAINT "consultant_client_rucs_consultant_org_id_organizations_id_fk" FOREIGN KEY ("consultant_org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consultant_client_rucs" ADD CONSTRAINT "consultant_client_rucs_supplier_org_id_organizations_id_fk" FOREIGN KEY ("supplier_org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consultant_client_rucs" ADD CONSTRAINT "consultant_client_rucs_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_templates" ADD CONSTRAINT "document_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entitlements" ADD CONSTRAINT "entitlements_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_bank_entries" ADD CONSTRAINT "knowledge_bank_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_bank_entries" ADD CONSTRAINT "knowledge_bank_entries_source_process_id_processes_id_fk" FOREIGN KEY ("source_process_id") REFERENCES "public"."processes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "normative_rules" ADD CONSTRAINT "normative_rules_normative_version_id_normative_versions_id_fk" FOREIGN KEY ("normative_version_id") REFERENCES "public"."normative_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_documents" ADD CONSTRAINT "onboarding_documents_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_documents" ADD CONSTRAINT "onboarding_documents_owner_org_id_organizations_id_fk" FOREIGN KEY ("owner_org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_documents" ADD CONSTRAINT "onboarding_documents_requirement_id_onboarding_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."onboarding_requirements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_documents" ADD CONSTRAINT "process_documents_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_documents" ADD CONSTRAINT "process_documents_template_id_document_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."document_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_documents" ADD CONSTRAINT "process_documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_participants" ADD CONSTRAINT "process_participants_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_participants" ADD CONSTRAINT "process_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_returns" ADD CONSTRAINT "process_returns_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_returns" ADD CONSTRAINT "process_returns_task_id_process_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."process_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_returns" ADD CONSTRAINT "process_returns_returned_by_user_id_users_id_fk" FOREIGN KEY ("returned_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_returns" ADD CONSTRAINT "process_returns_normative_rule_id_normative_rules_id_fk" FOREIGN KEY ("normative_rule_id") REFERENCES "public"."normative_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_tasks" ADD CONSTRAINT "process_tasks_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_tasks" ADD CONSTRAINT "process_tasks_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_tasks" ADD CONSTRAINT "process_tasks_normative_rule_id_normative_rules_id_fk" FOREIGN KEY ("normative_rule_id") REFERENCES "public"."normative_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processes" ADD CONSTRAINT "processes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processes" ADD CONSTRAINT "processes_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processes" ADD CONSTRAINT "processes_normative_version_id_normative_versions_id_fk" FOREIGN KEY ("normative_version_id") REFERENCES "public"."normative_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_owner_org_id_organizations_id_fk" FOREIGN KEY ("owner_org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_vault_items" ADD CONSTRAINT "supplier_vault_items_supplier_org_id_organizations_id_fk" FOREIGN KEY ("supplier_org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_audit_org_created" ON "audit_logs" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_process_created" ON "audit_logs" USING btree ("process_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_bids_supplier" ON "bid_analyses" USING btree ("supplier_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_consultant_supplier_pair" ON "consultant_client_rucs" USING btree ("consultant_org_id","supplier_org_id");--> statement-breakpoint
CREATE INDEX "idx_cpc_parent5" ON "cpc_catalog" USING btree ("parent_code_5");--> statement-breakpoint
CREATE INDEX "idx_templates_org_doctype" ON "document_templates" USING btree ("organization_id","doc_type");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_entitlement_sub_feature" ON "entitlements" USING btree ("subscription_id","feature_key");--> statement-breakpoint
CREATE INDEX "idx_knowledge_cpc_proc" ON "knowledge_bank_entries" USING btree ("cpc_code","procedure_type");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_rule_version_code" ON "normative_rules" USING btree ("normative_version_id","rule_code");--> statement-breakpoint
CREATE INDEX "idx_rules_phase_proc" ON "normative_rules" USING btree ("phase","procedure_type");--> statement-breakpoint
CREATE INDEX "idx_onboarding_docs_user" ON "onboarding_documents" USING btree ("owner_user_id","requirement_id");--> statement-breakpoint
CREATE INDEX "idx_onboarding_docs_org" ON "onboarding_documents" USING btree ("owner_org_id","requirement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_membership_org_user_area" ON "organization_memberships" USING btree ("organization_id","user_id","area_code");--> statement-breakpoint
CREATE INDEX "idx_membership_user" ON "organization_memberships" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organizations_ruc_type" ON "organizations" USING btree ("ruc","type");--> statement-breakpoint
CREATE INDEX "idx_organizations_type" ON "organizations" USING btree ("type");--> statement-breakpoint
CREATE INDEX "idx_process_docs_process_phase" ON "process_documents" USING btree ("process_id","phase");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_process_participant_role" ON "process_participants" USING btree ("process_id","user_id","area_code");--> statement-breakpoint
CREATE INDEX "idx_returns_process" ON "process_returns" USING btree ("process_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_process_phase" ON "process_tasks" USING btree ("process_id","phase");--> statement-breakpoint
CREATE INDEX "idx_processes_org_year_cpc" ON "processes" USING btree ("organization_id","fiscal_year","cpc_code");--> statement-breakpoint
CREATE INDEX "idx_processes_owner_user" ON "processes" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "idx_subscriptions_owner_user" ON "subscriptions" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "idx_subscriptions_owner_org" ON "subscriptions" USING btree ("owner_org_id");--> statement-breakpoint
CREATE INDEX "idx_vault_supplier_cat" ON "supplier_vault_items" USING btree ("supplier_org_id","category");--> statement-breakpoint
CREATE INDEX "idx_users_email" ON "users" USING btree ("email");