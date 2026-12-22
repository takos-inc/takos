output "worker_name" {
  description = "Portable Edge Worker name."
  value       = edge_worker.worker.name
}

output "launch_url" {
  description = "Canonical HTTPS address assigned by the Edge Worker."
  value       = edge_worker.worker.url
}

output "app_url" {
  description = "Canonical Takos public origin (explicit var.public_url when set, otherwise Worker endpoint origin without trailing slash)."
  value       = var.public_url != "" ? var.public_url : trimsuffix(edge_worker.worker.url, "/")
}

output "api_url" {
  description = "Primary Takos API endpoint."
  value       = "${var.public_url != "" ? var.public_url : trimsuffix(edge_worker.worker.url, "/")}/api"
}

output "edge_resource_ids" {
  description = "Host-assigned Edge 2.0.0 Resource UIDs created for this Takos deployment."
  value = {
    worker                     = edge_worker.worker.id
    database                   = edge_sqlite_database.database.id
    schema_migration           = edge_sqlite_migration.schema.id
    hostname_routing           = edge_kv_namespace.hostname_routing.id
    takos_offload              = edge_object_bucket.takos_offload.id
    git_objects                = edge_object_bucket.git_objects.id
    tenant_source              = edge_object_bucket.tenant_source.id
    worker_bundles             = edge_object_bucket.worker_bundles.id
    tenant_builds              = edge_object_bucket.tenant_builds.id
    runs_queue                 = edge_queue.runs.id
    runs_dlq                   = edge_queue.runs_dlq.id
    index_jobs_queue           = edge_queue.index_jobs.id
    index_jobs_dlq             = edge_queue.index_jobs_dlq.id
    notification_push_queue    = edge_queue.notification_push.id
    notification_push_dlq      = edge_queue.notification_push_dlq.id
    session_do                 = edge_actor_namespace.session_do.id
    run_notifier               = edge_actor_namespace.run_notifier.id
    notification_notifier      = edge_actor_namespace.notification_notifier.id
    rate_limiter_do            = edge_actor_namespace.rate_limiter_do.id
    routing_do                 = edge_actor_namespace.routing_do.id
    runs_consumer              = edge_queue_consumer.runs.id
    runs_dlq_consumer          = edge_queue_consumer.runs_dlq.id
    index_jobs_consumer        = edge_queue_consumer.index_jobs.id
    index_jobs_dlq_consumer    = edge_queue_consumer.index_jobs_dlq.id
    notification_push_consumer = edge_queue_consumer.notification_push.id
    notification_push_dlq_cons = edge_queue_consumer.notification_push_dlq.id
    maintenance_cron           = edge_cron_trigger.maintenance.id
    hourly_cron                = edge_cron_trigger.hourly.id
  }
}
