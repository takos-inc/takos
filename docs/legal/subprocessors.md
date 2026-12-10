# Sub-processor List

| Field | Value |
| --- | --- |
| Last reviewed | 2026-05-07 |
| Scope | Hosted Takos & Takosumi ecosystem services |

Self-hosted operators choose their own infrastructure and AI providers; only the providers explicitly configured in a deployment receive data.

## Current Sub-processors

| Sub-processor | Role | Reference |
| --- | --- | --- |
| Cloudflare | Edge compute (Workers), D1, R2, KV, Queues, DNS, WAF | [Cloudflare Subprocessors](https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/) |
| OpenAI | Optional LLM inference and embeddings when enabled | [OpenAI API Data Usage](https://developers.openai.com/api/docs/guides/your-data) |
| Anthropic | Optional Claude LLM inference when enabled | [Anthropic Privacy](https://www.anthropic.com/legal/privacy) |
| Google | Optional Gemini LLM inference and Google Cloud storage/compute when enabled | [Google Cloud Locations](https://cloud.google.com/about/locations) |
| Amazon Web Services | Optional S3/SQS/ECS infrastructure when enabled | [AWS Sub-processors](https://aws.amazon.com/compliance/sub-processors/) |
| Stripe | Billing and payment processing for hosted plans | [Stripe Privacy](https://stripe.com/privacy) |

## Vendor Onboarding Rule

Before onboarding any new sub-processor handling customer data:

1. Complete a security and data-protection review (DPA, encryption, retention, and regional controls).
2. Update this page and notify affected hosted customers prior to production cutover.
3. Restrict credentials to the minimum scopes required for the specific service boundary.
