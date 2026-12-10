output "worker_name" {
  description = "Portable Edge ModuleWorker name."
  value       = edge_module_worker.worker.name
}

output "worker_version_name" {
  description = "Content-addressed Edge WorkerVersion resource name."
  value       = local.worker_version_name
}

output "launch_url" {
  description = "Canonical HTTPS address assigned by the Edge WorkerEndpoint."
  value       = edge_worker_endpoint.worker.url
}

output "app_url" {
  description = "Canonical Takos public origin (explicit var.public_url when set, otherwise WorkerEndpoint origin without trailing slash)."
  value       = var.public_url != "" ? var.public_url : trimsuffix(edge_worker_endpoint.worker.url, "/")
}

output "api_url" {
  description = "Primary Takos API endpoint."
  value       = "${var.public_url != "" ? var.public_url : trimsuffix(edge_worker_endpoint.worker.url, "/")}/api"
}

output "edge_resource_ids" {
  description = "Host-assigned Edge 1.0.0 Resource UIDs created for this Takos deployment."
  value = {
    worker                     = edge_module_worker.worker.id
    worker_bundle              = edge_worker_bundle.worker.id
    static_assets              = edge_static_asset_bundle.assets.id
    worker_version             = edge_worker_version.worker.id
    worker_deployment          = edge_worker_deployment.worker.id
    worker_endpoint            = edge_worker_endpoint.worker.id
    database                   = edge_sqlite_database.database.id
    migration_set              = edge_sqlite_migration_set.schema.id
    migration_application      = edge_sqlite_migration_application.schema.id
    hostname_routing           = edge_kv_namespace.hostname_routing.id
    takos_offload              = edge_object_bucket.takos_offload.id
    git_objects                = edge_object_bucket.git_objects.id
    tenant_source              = edge_object_bucket.tenant_source.id
    worker_bundles             = edge_object_bucket.worker_bundles.id
    tenant_builds              = edge_object_bucket.tenant_builds.id
    runs_queue                 = edge_at_least_once_queue.runs.id
    runs_dlq                   = edge_at_least_once_queue.runs_dlq.id
    index_jobs_queue           = edge_at_least_once_queue.index_jobs.id
    index_jobs_dlq             = edge_at_least_once_queue.index_jobs_dlq.id
    notification_push_queue    = edge_at_least_once_queue.notification_push.id
    notification_push_dlq      = edge_at_least_once_queue.notification_push_dlq.id
    runs_consumer              = edge_queue_consumer.runs.id
    runs_dlq_consumer          = edge_queue_consumer.runs_dlq.id
    index_jobs_consumer        = edge_queue_consumer.index_jobs.id
    index_jobs_dlq_consumer    = edge_queue_consumer.index_jobs_dlq.id
    notification_push_consumer = edge_queue_consumer.notification_push.id
    notification_push_dlq_cons = edge_queue_consumer.notification_push_dlq.id
    maintenance_cron           = edge_worker_cron_trigger.maintenance.id
    hourly_cron                = edge_worker_cron_trigger.hourly.id
  }
}
