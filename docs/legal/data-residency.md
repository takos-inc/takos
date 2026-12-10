# Data Residency Policy

| Field | Value |
| --- | --- |
| Last reviewed | 2026-05-07 |
| Scope | Regional placement and transfer boundaries |

## Residency Profiles

Takos supports four logical residency profiles for operator deployments:

| Profile | Description |
| --- | --- |
| `global` | Default multi-region edge routing with no strict single-region pin |
| `us` | United States regional storage and compute boundaries |
| `eu` | European Union regional storage and metadata boundaries |
| `jp` | Japan regional storage and compute boundaries |

## Provider-specific Handling

- **Cloudflare**: Configure regional D1/R2 location hints and Data Localization Suite metadata boundaries ([Cloudflare Data Localization](https://developers.cloudflare.com/data-localization/metadata-boundary/)).
- **OpenAI**: Configure API zero-retention / regional endpoints per provider policy ([OpenAI Your Data](https://developers.openai.com/api/docs/guides/your-data)).
- **Amazon Web Services**: Pin S3, SQS, and compute resources to target AWS regions under the [AWS GDPR DPA](https://d1.awsstatic.com/legal/aws-gdpr/AWS_GDPR_DPA.pdf).
- **Google**: Pin GCS, Cloud Run, and Gemini endpoints according to [Google Cloud Locations](https://cloud.google.com/about/locations).

## Operational Requirements

- Operators choosing `eu`, `us`, or `jp` must ensure configured AI providers (`OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL`, `GOOGLE_BASE_URL`) match their residency commitment.
- Backups and log drains must remain within the same regional boundary as primary databases.

## Enforcement Evidence

- OpenTofu module variables and provider region outputs record the declared target region.
- Runtime audit logs and configuration snapshots verify active provider endpoints and storage buckets.
