variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "environment" {
  description = "Short environment label used in tags: uat | production."
  type        = string
  default     = "production"
}

variable "name_prefix" {
  description = "Prefix for every resource in this environment. Convention: <slug> for production, <slug>-uat for UAT."
  type        = string
  default     = "leaco"
}

variable "repository" {
  description = "Repository tag applied to every resource."
  type        = string
  default     = "LeaCo-ai"
}

variable "domain_name" {
  description = "Hostname the ALB certificate is issued for. The registrar CNAME is placed by hand (see infra/README.md)."
  type        = string
  default     = "leaco.launchpadinc.org"
}

variable "app_secret_name" {
  description = "Secrets Manager secret holding the flat JSON of runtime keys. Terraform creates the container only; values are always human-written."
  type        = string
  default     = "prod/leaco/app"
}

variable "web_secret_keys" {
  description = "Secret keys injected into the web container. Keep in lockstep with .env.example."
  type        = list(string)
  # AMPLIFIED_API_KEY: the dashboard's Amplified connector runs in the web container
  # (src/lib/server/leaco/amplifiedSync.ts).
  # Text contractor (ANTHROPIC_API_KEY, TWILIO_*) is not listed yet: production needs its own
  # Twilio Messaging Service webhook first. To turn it on, put the four keys in prod/leaco/app,
  # THEN add them here and apply (a listed key missing from the secret fails task start).
  default = [
    "AMPLIFIED_API_KEY",
    "DATABASE_URL",
    "GOOGLE_ALLOWED_DOMAIN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI",
    "INITIAL_ADMIN_EMAIL",
    "MCP_OAUTH_ISSUER_URL", "MCP_OAUTH_SCOPES", "MCP_PUBLIC_URL", "MCP_SERVER_TOKEN",
  ]
}

variable "mcp_secret_keys" {
  description = "Secret keys injected into the mcp container. Must include every key the tools in src/lib/server/mcp/tools.ts read."
  type        = list(string)
  default = [
    "AMPLIFIED_API_KEY",
    "DATABASE_URL",
    # Dropbox document source (Play 03b, ADR 0003). Must be in prod/leaco/app before this list is applied.
    # DROPBOX_PATH_ROOT_NAMESPACE_ID is left out: it is empty (not a team space), and unset
    # means the same to the connector. Add it only if the folder moves into a team space.
    "DROPBOX_APP_KEY", "DROPBOX_APP_SECRET", "DROPBOX_REFRESH_TOKEN", "DROPBOX_ROOT_FOLDER_ID",
    # Sync scope (src/lib/server/documents/plan.ts). The folder list names the client's own
    # folders, so it lives in the secret, not in this public repository. Both keys must be in
    # prod/leaco/app before this list is applied, or the mcp task (and the scheduled sync) fails
    # to start.
    "DOCUMENTS_INCLUDE_FOLDERS", "DOCUMENTS_MAX_FILE_MB",
    "MCP_OAUTH_ISSUER_URL", "MCP_SERVER_TOKEN",
  ]
}

variable "db_name" {
  description = "Initial database name. Must match the path segment of DATABASE_URL in the secret."
  type        = string
  default     = "leaco"
}

variable "db_engine_version" {
  description = "PostgreSQL engine version. Pin UAT and production to the same value."
  type        = string
  default     = "16.13"
}

variable "db_deletion_protection" {
  description = "false for a disposable UAT; true for production."
  type        = bool
  default     = true
}

variable "enable_https" {
  description = "Flip to true only after the ACM validation CNAME is placed at the registrar and the certificate reports ISSUED."
  type        = bool
  default     = false
}

variable "activate_services" {
  description = "Flip to true only after the secret is populated and image_uris are pinned."
  type        = bool
  default     = false
}

variable "image_uris" {
  description = "ECR image URIs pinned to a 40-hex git SHA, e.g. { web = \"<acct>.dkr.ecr.<region>.amazonaws.com/<slug>-web:<sha>\", mcp = ... }. Bring-up/recovery baseline only: CI owns task-definition revisions after that."
  type        = map(string)
  default     = {}
}

variable "ingest_schedule_enabled" {
  description = "Hourly Dropbox document sync via EventBridge Scheduler (Play 14 section L)."
  type        = bool
  default     = true
}

variable "ingest_alert_email" {
  description = "Where sync alarms are emailed. Never commit it: export TF_VAR_ingest_alert_email. Unset = no alarms."
  type        = string
  default     = null
}

variable "db_credentials_from_rds_secret" {
  description = "Read the database credential from the RDS-managed master secret instead of DATABASE_URL (Play 14 section D)."
  type        = bool
  default     = true
}

variable "google_allowed_email_domains" {
  description = "Company email domains (comma-separated) whose Google-verified addresses may sign in without an invite. For companies not on Google Workspace; see SECURITY.md."
  type        = string
  default     = "leacooperating.com"
}

variable "ocr_enabled" {
  description = "Read scanned PDFs in the document sync with AWS Textract (module ocr.tf). Charged per page."
  type        = bool
  default     = false
}
