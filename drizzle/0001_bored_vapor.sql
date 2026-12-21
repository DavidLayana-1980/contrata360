CREATE TABLE "process_access_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"process_id" integer NOT NULL,
	"organization_id" integer NOT NULL,
	"access_code" text NOT NULL,
	"area_code" "area_code" NOT NULL,
	"process_role" text NOT NULL,
	"invited_email" text,
	"created_by_user_id" integer NOT NULL,
	"redeemed_by_user_id" integer,
	"redeemed_at" timestamp,
	"expires_at" timestamp,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "process_access_grants_access_code_unique" UNIQUE("access_code")
);
--> statement-breakpoint
CREATE TABLE "tenant_configurations" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"custom_areas_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sod_policy_overrides_json" jsonb DEFAULT '{"entitySizeMode":"STRICT_CORPORATE","enforceSercopCertBlocking":false,"voiceNoVoteThresholdUsd":500000,"allowDelegatedAuthoritySignoff":true}'::jsonb NOT NULL,
	"sla_config_overrides_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"internal_normative_summary" text DEFAULT '' NOT NULL,
	"internal_normative_config_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"branding_config_json" jsonb DEFAULT '{"displayName":"","shortCode":"","primaryColor":"#0f172a","accentColor":"#0284c7","logoUrl":null,"documentHeaderTitle":"","documentFooterText":""}'::jsonb NOT NULL,
	"feature_flags_json" jsonb DEFAULT '{"enableGenGovernance":true,"enableInternalPolicyModule":true,"enableFailureAnalytics":true,"enableFederatedConsolidation":true,"enableCustomWorkflowSteps":true}'::jsonb NOT NULL,
	"updated_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_configurations_organization_id_unique" UNIQUE("organization_id")
);
--> statement-breakpoint
CREATE TABLE "user_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"jti" text NOT NULL,
	"user_id" integer NOT NULL,
	"token_hash" text NOT NULL,
	"user_agent" text,
	"ip_address" text,
	"expires_at" timestamp NOT NULL,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_sessions_jti_unique" UNIQUE("jti")
);
--> statement-breakpoint
ALTER TABLE "processes" ADD COLUMN "entity_ruc" text;--> statement-breakpoint
ALTER TABLE "processes" ADD COLUMN "entity_name" text;--> statement-breakpoint
ALTER TABLE "processes" ADD COLUMN "work_scope" text DEFAULT 'INSTITUTIONAL_WORK' NOT NULL;--> statement-breakpoint
ALTER TABLE "processes" ADD COLUMN "origin_mode" text DEFAULT 'ENTITY_DIRECT' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "cedula" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "token_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "process_access_grants" ADD CONSTRAINT "process_access_grants_process_id_processes_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."processes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_access_grants" ADD CONSTRAINT "process_access_grants_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_access_grants" ADD CONSTRAINT "process_access_grants_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_access_grants" ADD CONSTRAINT "process_access_grants_redeemed_by_user_id_users_id_fk" FOREIGN KEY ("redeemed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_configurations" ADD CONSTRAINT "tenant_configurations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_configurations" ADD CONSTRAINT "tenant_configurations_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_process_grants_org" ON "process_access_grants" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "idx_process_grants_process" ON "process_access_grants" USING btree ("process_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tenant_config_org" ON "tenant_configurations" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "idx_user_sessions_user" ON "user_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_user_sessions_expires" ON "user_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_processes_org_status_year" ON "processes" USING btree ("organization_id","status","fiscal_year");--> statement-breakpoint
CREATE INDEX "idx_processes_entity_ruc_soce" ON "processes" USING btree ("entity_ruc","soce_code");--> statement-breakpoint
CREATE INDEX "idx_users_cedula" ON "users" USING btree ("cedula");