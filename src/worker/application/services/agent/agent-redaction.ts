/**
 * Secret redaction and user-visible failure normalization for the pure JS/TS
 * agent execution loop.
 *
 * Ensures upstream API error bodies, provider keys, bearer tokens, JWTs,
 * AWS access key IDs, and email addresses are scrubbed before reaching logs,
 * persisted run records, or user-visible error messages.
 */

const SECRET_PREFIX_NEEDLES = [
  "sk-",
  "sk_live_",
  "sk_test_",
  "ghp_",
  "AIza",
] as const;

const AWS_ACCESS_KEY_PATTERN = /AKIA[0-9A-Z]{16}/;

export function partContainsSecretToken(part: string): boolean {
  for (const needle of SECRET_PREFIX_NEEDLES) {
    if (part.includes(needle)) return true;
  }
  if (AWS_ACCESS_KEY_PATTERN.test(part)) {
    return true;
  }
  if (part.includes("eyJ") && part.includes(".")) {
    return true;
  }
  return false;
}

function looksLikeEmail(part: string): boolean {
  const firstAt = part.indexOf("@");
  if (firstAt <= 0 || part.indexOf("@", firstAt + 1) !== -1) {
    return false;
  }
  const domain = part.slice(firstAt + 1);
  if (!domain || !domain.includes(".")) {
    return false;
  }
  return !/\s/.test(domain);
}

/**
 * Redact secret-like tokens and emails from a whitespace-delimited message.
 * Preserves the literal `Bearer` scheme word while scrubbing the following token.
 */
export function redactSecretText(message: string): string {
  const parts = message
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .map((part) =>
      partContainsSecretToken(part) || looksLikeEmail(part) ? "<redacted>" : part,
    );

  for (let i = 0; i < parts.length; i++) {
    if (
      parts[i].toLowerCase() === "bearer" &&
      i + 1 < parts.length &&
      parts[i + 1] !== "<redacted>"
    ) {
      parts[i + 1] = "<redacted>";
    }
  }

  return parts.join(" ");
}

export function sanitizeFailureErrorMessage(message: string): string {
  return redactSecretText(message);
}

/**
 * Translate a sanitized internal/provider error string into an actionable,
 * non-leaky assistant failure message for the user transcript.
 */
export function userVisibleFailureMessage(error: string): string {
  const normalized = error.toLowerCase();
  if (
    normalized.includes("side-effect outcome is uncertain") ||
    normalized.includes("automatic replay is blocked")
  ) {
    return "A remote side effect may already have completed, but Takos could not confirm its outcome. Verify the remote system before issuing any new operation; do not retry blindly.";
  }
  if (
    normalized.includes(
      "takosumi accounts workspace authorization must be renewed",
    ) ||
    normalized.includes("takosumi accounts authorization must be renewed") ||
    normalized.includes("takosumi ai gateway authorization is unavailable")
  ) {
    return "The agent needs renewed Takosumi authorization before it can call the language model. Sign in to this Takos app again, then retry.";
  }
  if (
    normalized.includes("incorrect api key") ||
    normalized.includes("invalid_api_key") ||
    normalized.includes("invalid x-api-key") ||
    (normalized.includes("401") &&
      (normalized.includes("openai") ||
        normalized.includes("anthropic") ||
        normalized.includes("google") ||
        normalized.includes("api error")))
  ) {
    return "The agent could not call the language model because the configured API key is invalid. Update the model provider API key for this environment and retry.";
  }
  if (
    normalized.includes("api key is not configured") ||
    normalized.includes("api key not configured") ||
    normalized.includes("no short-lived ai runtime credential is available")
  ) {
    return "The agent could not call the language model because no model API key or AI Gateway credential is configured for this environment. Configure OPENAI_API_KEY (or Takosumi AI Gateway) and retry.";
  }
  if (normalized.includes("rate limit") || normalized.includes("429")) {
    return "The agent could not call the language model because the provider rate limit was reached. Wait a bit and retry.";
  }
  if (
    normalized.includes("model error") ||
    normalized.includes("openai-compatible upstream api error") ||
    normalized.includes("openai chat completions failed") ||
    normalized.includes("anthropic api error") ||
    normalized.includes("google api error")
  ) {
    return "The agent failed while calling the language model. Check the run details, fix the model configuration, and retry.";
  }
  return "The agent run failed before it could produce a response. Check the run details and retry.";
}
