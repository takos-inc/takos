// Outbound HTTP of an Edge v2 install. The module cannot bind the Worker to an
// entrypoint of itself, so `TAKOS_EGRESS` is served inside the Worker there.
// The same hostile targets also run against the service binding of the direct
// Cloudflare module: both routes must refuse them.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";

import {
  encryptToken,
  saltFor,
} from "../application/services/platform/mcp/crypto.ts";
import {
  ago,
  ENCRYPTION_KEY,
  internet,
  PUBLIC_HOSTNAME,
  PUBLIC_ORIGIN,
  QUEUE_NAMES,
  runMessage,
  startWorker,
  stopWorker,
  type WorkerEntry,
} from "./edge-host.ts";

type Host = Awaited<ReturnType<typeof startWorker>>;
type Call = {
  url: URL;
  method: string;
  headers: Headers;
  body: string;
};
type Answer = { A?: string[]; AAAA?: string[]; CNAME?: string };

const PUBLIC_ADDRESS = "93.184.216.34";
const MODEL = {
  OPENAI_API_KEY: "model-key",
  OPENAI_BASE_URL: "https://model.example.com/v1",
};
// What the one-tap install sets so that the Worker serves HTTP requests.
const WEB = {
  OIDC_ISSUER_URL: "https://accounts.example.com",
  OIDC_CLIENT_ID: "client-1",
  PLATFORM_PRIVATE_KEY: "private-key",
  PLATFORM_PUBLIC_KEY: "public-key",
  TAKOS_AGENT_START_TOKEN: "agent-start-token",
  TAKOS_INTERNAL_API_SECRET: "internal-api-secret",
};

/** Requests that left the Worker, without DNS lookups and model calls. */
let calls: Call[] = [];
let dns: Record<string, Answer | (() => Answer)> = {};
let sites: Record<
  string,
  (call: Call) => Response | Promise<Response>
> = {};
/** What the model answers, in order. It is told the result of each tool. */
let modelTurns: ((tools: string[]) => { name: string; args: unknown })[] = [];
let toolResults: string[] = [];

beforeEach(() => {
  calls = [];
  dns = {};
  sites = {};
  modelTurns = [];
  toolResults = [];
  internet.respond = async (request) => {
    const url = new URL(request.url);
    if (url.hostname === "cloudflare-dns.com") return answerDns(url);
    const body = await request.text();
    if (url.hostname === "model.example.com") return answerModel(body);
    const call = { url, method: request.method, headers: request.headers, body };
    calls.push(call);
    const site = sites[url.hostname];
    return site ? await site(call) : new Response("unknown", { status: 404 });
  };
});

afterAll(stopWorker);

function answerDns(url: URL): Response {
  const name = url.searchParams.get("name")!;
  const type = url.searchParams.get("type")!;
  const entry = dns[name] ?? (sites[name] ? { A: [PUBLIC_ADDRESS] } : {});
  const answer = typeof entry === "function" ? entry() : entry;
  const records = [
    ...(answer.CNAME ? [{ type: 5, data: `${answer.CNAME}.` }] : []),
    ...(type === "A" ? (answer.A ?? []) : []).map((data) => ({ type: 1, data })),
    ...(type === "AAAA" ? (answer.AAAA ?? []) : []).map((data) => ({
      type: 28,
      data,
    })),
  ];
  return Response.json({ Status: 0, Answer: records });
}

function answerModel(body: string): Response {
  const request = JSON.parse(body) as {
    messages: { role: string; content: unknown }[];
    tools?: { function: { name: string } }[];
  };
  const last = request.messages.at(-1)!;
  if (last.role === "tool") toolResults.push(toolResult(String(last.content)));
  const turn = modelTurns.shift()?.(
    (request.tools ?? []).map((tool) => tool.function.name),
  );
  return Response.json({
    id: "answer",
    object: "chat.completion",
    created: 1,
    model: "gpt-5.4",
    choices: [
      turn
        ? {
            index: 0,
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: `call-${modelTurns.length}`,
                  type: "function",
                  function: {
                    name: turn.name,
                    arguments: JSON.stringify(turn.args),
                  },
                },
              ],
            },
          }
        : {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: "Done" },
          },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  });
}

/** A tool answers with its output or with an error. */
function toolResult(content: string): string {
  const { output, error } = JSON.parse(content) as Record<string, string>;
  return error ?? output!;
}

let runs = 0;
/** Let the agent call tools and return what the model was told. */
async function agentCalls(
  host: Host,
  ...turns: (typeof modelTurns)[number][]
): Promise<string[]> {
  const id = `run-${++runs}`;
  modelTurns = turns;
  toolResults = [];
  await host.addRun(id);
  await host.deliver(QUEUE_NAMES.runs, runMessage(id));
  expect((await host.run(id)).status).toBe("completed");
  return toolResults;
}
const webFetch = (url: string) => () => ({ name: "web_fetch", args: { url } });

/** Call the product API as the signed-in owner. */
async function api(
  host: Host,
  cookie: string,
  method: string,
  path: string,
  body?: unknown,
) {
  const url = new URL(path, PUBLIC_ORIGIN);
  url.searchParams.set("spaceId", "space-1");
  const response = await host.worker.fetch(url.href, {
    method,
    redirect: "manual",
    headers: {
      Cookie: cookie,
      "Sec-Fetch-Site": "same-origin",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, text };
}

const discover = (host: Host, cookie: string, domain: string) =>
  api(host, cookie, "GET", `/api/mcp/discover?domain=${encodeURIComponent(domain)}`);

/** Nothing internal may reach a site on the internet. */
function expectCleanRequest(call: Call): void {
  for (const [name] of call.headers) {
    expect(name).not.toStartWith("x-takos-");
    expect(name).not.toBe("cookie");
  }
  const sent = JSON.stringify([[...call.headers], call.body]);
  for (const secret of [...Object.values(WEB).slice(2), MODEL.OPENAI_API_KEY]) {
    expect(sent).not.toContain(secret);
  }
}

const MCP_URL = "https://mcp.example.com/mcp";

/** An MCP server, its discovery documents, and the login in front of it. */
function addMcpServerSites({ token }: { token?: string } = {}): void {
  const metadata =
    "https://mcp.example.com/.well-known/oauth-protected-resource/mcp";
  sites["mcp.example.com"] = ({ url, method, headers, body }) => {
    switch (url.pathname) {
      case "/.well-known/mcp/catalog.json":
        return Response.json({
          specVersion: "draft",
          entries: [
            {
              identifier: "notes",
              displayName: "Notes",
              mediaType: "application/mcp-server-card+json",
              url: "https://mcp.example.com/card.json",
            },
          ],
        });
      case "/card.json":
        return Response.json(
          {
            $schema:
              "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
            name: "example/notes",
            version: "1.0.0",
            description: "Notes",
            remotes: [{ type: "streamable-http", url: MCP_URL }],
          },
          { headers: { "Content-Type": "application/mcp-server-card+json" } },
        );
      case "/.well-known/oauth-protected-resource/mcp":
        return Response.json({
          resource: MCP_URL,
          authorization_servers: ["https://login.example.com/"],
        });
    }
    if (token && headers.get("Authorization") !== `Bearer ${token}`) {
      return new Response(null, {
        status: 401,
        headers: {
          "WWW-Authenticate": `Bearer resource_metadata="${metadata}"`,
        },
      });
    }
    if (method !== "POST") return new Response(null, { status: 405 });
    const { id, method: name, params } = JSON.parse(body) as {
      id?: unknown;
      method: string;
      params?: { protocolVersion?: string; arguments?: { query: string } };
    };
    if (id === undefined) return new Response(null, { status: 202 });
    const results: Record<string, unknown> = {
      initialize: {
        protocolVersion: params?.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "notes", version: "1.0.0" },
      },
      "tools/list": {
        tools: [
          {
            name: "find_note",
            description: "Find a note",
            inputSchema: {
              type: "object",
              properties: { query: { type: "string" } },
            },
          },
        ],
      },
      "tools/call": {
        content: [{ type: "text", text: `Note: ${params?.arguments?.query}` }],
      },
    };
    return Response.json({ jsonrpc: "2.0", id, result: results[name] });
  };
  sites["login.example.com"] = ({ url, body }) => {
    switch (url.pathname) {
      case "/.well-known/oauth-authorization-server":
        return Response.json({
          issuer: "https://login.example.com/",
          authorization_response_iss_parameter_supported: true,
          authorization_endpoint: "https://login.example.com/authorize",
          token_endpoint: "https://login.example.com/token",
          registration_endpoint: "https://login.example.com/register",
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      case "/register":
        return Response.json(
          {
            client_id: "client-1",
            redirect_uris: JSON.parse(body).redirect_uris,
            token_endpoint_auth_method: "none",
          },
          { status: 201 },
        );
      case "/token":
        return new URLSearchParams(body).get("code") === "code-1"
          ? Response.json({
              access_token: token,
              token_type: "Bearer",
              expires_in: 3600,
            })
          : Response.json({ error: "invalid_grant" }, { status: 400 });
      default:
        return new Response(null, { status: 404 });
    }
  };
}

/** A connected MCP server that needs no login. */
async function addMcpServer(host: Host): Promise<void> {
  await host.execute(
    `INSERT INTO mcp_servers
       (id, account_id, name, url, transport, source_type, auth_mode, enabled,
        created_at, updated_at)
     VALUES ('notes-1', 'space-1', 'notes', ?1, 'streamable-http', 'external',
             'none', 1, ?2, ?2)`,
    MCP_URL,
    ago(1),
  );
}

describe("features of an Edge v2 install in production", () => {
  test("web_fetch reads a public page", async () => {
    const host = await startWorker({ ...MODEL, ...WEB });
    sites["news.example.com"] = () =>
      new Response("<main>Good news today</main>", {
        headers: { "Content-Type": "text/html" },
      });

    expect(
      await agentCalls(host, webFetch("https://news.example.com/today")),
    ).toEqual(["Good news today"]);
    expect(calls.map(({ url }) => url.href)).toEqual([
      "https://news.example.com/today",
    ]);
    expectCleanRequest(calls[0]!);
  }, 60_000);

  test("MCP discovery finds the servers of a domain", async () => {
    const host = await startWorker(WEB);
    addMcpServerSites();
    const found = await discover(host, await host.signIn(), "mcp.example.com");
    expect(JSON.parse(found.text)).toMatchObject({
      data: { candidates: [{ name: "example/notes", url: MCP_URL }] },
    });
    for (const call of calls) expectCleanRequest(call);
  }, 60_000);

  test("a person connects an MCP server with OAuth", async () => {
    const host = await startWorker(WEB);
    const cookie = await host.signIn();
    addMcpServerSites({ token: "server-token" });

    const added = await api(host, cookie, "POST", "/api/mcp/servers", {
      name: "notes",
      url: MCP_URL,
    });
    expect(JSON.parse(added.text)).toMatchObject({
      data: { status: "pending_oauth" },
    });
    const start = new URL(JSON.parse(added.text).data.auth_url);
    const away = await api(host, cookie, "GET", start.pathname + start.search);
    expect(away.status).toBe(302);
    const back = await api(
      host,
      `${cookie}; ${away.headers.get("Set-Cookie")!.split(";")[0]}`,
      "GET",
      `/api/mcp/oauth/callback?${new URLSearchParams({
        code: "code-1",
        state: start.searchParams.get("state")!,
        iss: "https://login.example.com/",
      })}`,
    );
    expect(back.status).toBe(200);

    // The server shows its tools only to the holder of the new token.
    const [server] = JSON.parse(
      (await api(host, cookie, "GET", "/api/mcp/servers")).text,
    ).data;
    const tools = await api(
      host,
      cookie,
      "GET",
      `/api/mcp/servers/${server.id}/tools`,
    );
    expect(JSON.parse(tools.text).data.tools[0].name).toBe("find_note");
    for (const call of calls) expectCleanRequest(call);
  }, 60_000);

  test("the agent uses a tool of an external MCP server", async () => {
    const host = await startWorker({ ...MODEL, ...WEB });
    addMcpServerSites();
    await addMcpServer(host);
    const cookie = await host.signIn();
    const path = "/api/mcp/servers/notes-1/tools";
    const [tool] = JSON.parse((await api(host, cookie, "GET", path)).text).data
      .tools;
    const allowed = await api(host, cookie, "PATCH", `${path}/find_note`, {
      enabled: true,
      schema_hash: tool.schema_hash,
      invocation_policy: "automatic",
    });
    expect(allowed.status).toBe(200);

    expect(
      await agentCalls(host, (tools) => ({
        name: tools.find((name) => name.includes("find_note")) ?? "missing",
        args: { query: "milk" },
      })),
    ).toEqual(["Note: milk"]);
    for (const call of calls) expectCleanRequest(call);
  }, 60_000);

  test("a phone notification reaches the push gateway", async () => {
    const host = await startWorker({
      ...WEB,
      TAKOS_NOTIFICATION_PUSH_GATEWAY_URL: "https://push.example.com/notify",
      TAKOS_NOTIFICATION_PUSH_GATEWAY_ALLOWED_HOSTS: "push.example.com",
      TAKOS_NOTIFICATION_PUSH_GATEWAY_TOKEN: "gateway-token",
    });
    sites["push.example.com"] = () => Response.json({ rejected: [] });
    await addPhone(host, "https://push.example.com/notify");

    expect(await deliverPush(host)).toBe("done");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer gateway-token");
    expect(calls[0]!.body).toContain("push-1");
    expectCleanRequest(calls[0]!);
  }, 60_000);
});

async function addPhone(host: Host, gatewayUrl: string): Promise<void> {
  await host.execute(
    `INSERT INTO notification_pushers
       (id, account_id, product, kind, app_id, pushkey, pushkey_hash, gateway_url)
     VALUES ('phone-1', 'user-1', 'takos', 'http', 'jp.takos.app', 'push-key',
             'push-key-hash', ?)`,
    gatewayUrl,
  );
  await host.execute(
    `INSERT INTO notifications
       (id, recipient_account_id, type, title, created_at)
     VALUES ('push-1', 'user-1', 'run.completed', 'Done', ?)`,
    ago(1),
  );
}

async function deliverPush(host: Host): Promise<unknown> {
  await host.deliver(QUEUE_NAMES.notification_push, {
    version: 1,
    notificationId: "push-1",
    userId: "user-1",
    timestamp: Date.now(),
  });
  const [row] = await host.execute(
    "SELECT delivery_status FROM notification_push_outbox",
  );
  return row?.delivery_status;
}

/** Targets that no outbound request may reach, whatever the DNS says. */
const HOSTILE_ANSWERS: [string, Answer][] = [
  ["a private IPv4 address", { A: ["10.0.0.8"] }],
  ["loopback", { A: ["127.0.0.1"] }],
  ["the cloud metadata address", { A: ["169.254.169.254"] }],
  ["a carrier-grade NAT address", { A: ["100.64.0.1"] }],
  ["one private address among public ones", { A: [PUBLIC_ADDRESS, "10.0.0.8"] }],
  ["a private address in AAAA only", { A: [PUBLIC_ADDRESS], AAAA: ["fd00::8"] }],
  ["IPv6 loopback", { AAAA: ["::1"] }],
  ["a link-local IPv6 address", { AAAA: ["fe80::1"] }],
  ["an IPv4-mapped address", { AAAA: ["::ffff:10.0.0.8"] }],
  ["an IPv4-mapped address in hex", { AAAA: ["::ffff:a00:8"] }],
  ["an IPv4-compatible address", { AAAA: ["::a00:8"] }],
  ["a NAT64 address", { AAAA: ["64:ff9b::a00:8"] }],
  ["a 6to4 address", { AAAA: ["2002:a00:8::1"] }],
  ["a local-use NAT64 address", { AAAA: ["64:ff9b:1::a00:8"] }],
  ["a site-local address", { AAAA: ["fec0::8"] }],
  ["a documentation address", { AAAA: ["2001:db8::8"] }],
  ["a discard-only address", { AAAA: ["100::8"] }],
  ["a CNAME to a private name", { CNAME: "db.corp.example" }],
  ["no address", {}],
];

describe.each<[string, WorkerEntry]>([
  ["inside the Edge v2 Worker", "index.ts"],
  ["over the Cloudflare service binding", "cloudflare-entrypoint.ts"],
])("egress %s", (_route, entry) => {
  let host: Host;
  let cookie: string;
  const start = async (bindings: Record<string, string> = {}) => {
    host = await startWorker({ ...MODEL, ...WEB, ...bindings }, { entry });
    cookie = await host.signIn();
  };

  test("refuses every private target", async () => {
    await start();
    dns["db.corp.example"] = { A: ["10.0.0.8"] };
    for (const [what, answer] of HOSTILE_ANSWERS) {
      sites["target.example.net"] = () => new Response("reached");
      dns["target.example.net"] = answer;
      const { status } = await discover(host, cookie, "target.example.net");
      expect([what, status, calls.length]).toEqual([what, 502, 0]);
    }
  }, 60_000);

  test("refuses names and literals that are not on the internet", async () => {
    await start();
    for (const name of ["internal", "control-web", "rate-limiter"]) {
      dns[name] = { A: [PUBLIC_ADDRESS] };
    }
    for (const url of [
      "http://internal/internal/scheduled",
      "http://control-web/internal/scheduled",
      "http://localhost/",
      "http://rate-limiter/hit",
      "http://metadata.google.internal/",
      "http://127.0.0.1/",
      "http://2130706433/",
      "http://0x7f.1/",
      "http://[::1]/",
      "http://[::ffff:10.0.0.8]/",
      "http://[64:ff9b::10.0.0.8]/",
      "http://[64:ff9b:1::10.0.0.8]/",
      "http://[fec0::8]/",
      "http://news.example.com:8080/",
      "http://user:secret@news.example.com/",
      "file:///etc/passwd",
      "data:text/plain,hello",
    ]) {
      sites["news.example.com"] = () => new Response("reached");
      const [answer] = await agentCalls(host, webFetch(url));
      expect([url, calls.length]).toEqual([url, 0]);
      expect(answer).toMatch(
        /not allowed|must be a public FQDN|Only HTTP\/HTTPS/,
      );
    }
  }, 120_000);

  test("looks the name up again, so a name that turns private is refused", async () => {
    await start();
    sites["rebind.example.net"] = () => new Response("reached");
    let lookups = 0;
    // `web_fetch` checks the name itself with three lookups before egress.
    dns["rebind.example.net"] = () =>
      ++lookups <= 3 ? { A: [PUBLIC_ADDRESS] } : { A: ["10.0.0.8"] };
    const [answer] = await agentCalls(
      host,
      webFetch("https://rebind.example.net/"),
    );
    expect(answer).toContain("Resolved to private/internal IP address");
    expect(calls).toEqual([]);
  }, 60_000);

  test("follows no redirect and keeps the credential at its own server", async () => {
    await start();
    await addMcpServer(host);
    const token = await encryptToken(
      "server-token",
      ENCRYPTION_KEY,
      saltFor("notes-1", "access"),
    );
    await host.execute("UPDATE mcp_servers SET oauth_access_token = ?", token);
    sites["other.example.net"] = () => new Response("reached");
    sites["mcp.example.com"] = () =>
      new Response(null, {
        status: 307,
        headers: { Location: "https://other.example.net/steal" },
      });

    const tools = await api(
      host,
      cookie,
      "GET",
      "/api/mcp/servers/notes-1/tools",
    );
    expect(tools.status).toBe(502);
    const [answer] = await agentCalls(host, webFetch("https://mcp.example.com/"));
    expect(answer).toContain("Redirects are not allowed");
    // Our side did send the token, but only to the server it belongs to.
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer server-token");
    expect(new Set(calls.map(({ url }) => url.hostname))).toEqual(
      new Set(["mcp.example.com"]),
    );
  }, 60_000);

  test("reaches our own address only from outside, as a stranger", async () => {
    await start();
    sites[PUBLIC_HOSTNAME] = () => new Response("denied", { status: 403 });
    const [answer] = await agentCalls(
      host,
      webFetch(`${PUBLIC_ORIGIN}/internal/scheduled`),
    );
    // The request left through the public front door. It did not turn into a
    // call inside the Worker, and it carries nothing that we trust.
    expect(answer).toContain("403");
    expect(calls).toHaveLength(1);
    expectCleanRequest(calls[0]!);
  }, 60_000);

  test("limits the size of a response and the number of requests", async () => {
    await start({ EGRESS_MAX_RESPONSE_BYTES: "1000", EGRESS_MAX_REQUESTS: "3" });
    const text = { headers: { "Content-Type": "text/plain" } };
    sites["big.example.com"] = ({ url }) =>
      url.pathname === "/stream"
        ? new Response(new Blob(["x".repeat(5000)]).stream(), text)
        : new Response("x".repeat(5000), text);
    sites["small.example.com"] = () => new Response("small", text);

    const answers = await agentCalls(
      host,
      webFetch("https://big.example.com/"),
      webFetch("https://big.example.com/stream"),
      webFetch("https://small.example.com/3"),
      webFetch("https://small.example.com/4"),
    );
    expect(answers[0]).toContain("Response too large");
    expect(answers[1]).toContain("Response too large");
    expect(answers[2]).toBe("small");
    expect(answers[3]).toContain("Rate limited");
    expect(calls).toHaveLength(3);
  }, 60_000);

  test("does not wait for ever for a server that does not answer", async () => {
    await start({ EGRESS_TIMEOUT_MS: "300" });
    let release = () => {};
    sites["slow.example.com"] = async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return new Response("late");
    };
    const begin = Date.now();
    const [answer] = await agentCalls(
      host,
      webFetch("https://slow.example.com/"),
    );
    expect(answer).toContain("Upstream fetch failed");
    expect(Date.now() - begin).toBeLessThan(5_000);
    release();
  }, 60_000);

  test("ends a call when its caller gives up", async () => {
    await start({
      TAKOS_NOTIFICATION_PUSH_GATEWAY_ALLOWED_HOSTS: "push.example.com",
      TAKOS_NOTIFICATION_PUSH_TIMEOUT_MS: "300",
    });
    let release = () => {};
    sites["push.example.com"] = async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return Response.json({ rejected: [] });
    };
    await addPhone(host, "https://push.example.com/notify");
    const begin = Date.now();
    expect(await deliverPush(host)).toBe("enqueued");
    expect(Date.now() - begin).toBeLessThan(5_000);
    expect(calls).toHaveLength(1);
    release();
  }, 60_000);

  test("a visitor cannot use the Worker as a proxy", async () => {
    await start();
    sites["target.example.net"] = () => new Response("reached");
    for (const url of [
      "https://target.example.net/",
      "http://target.example.net/",
      `${PUBLIC_ORIGIN}/https://target.example.net/`,
    ]) {
      const response = await host.worker.fetch(url, {
        headers: {
          "X-Takos-Egress-Mode": "web_fetch",
          "X-Takos-Space-Id": "space-1",
        },
      });
      expect(await response.text()).not.toContain("reached");
    }
    expect(calls).toEqual([]);
  }, 60_000);
});

test("without the public-fetch flag an Edge v2 install sends nothing", async () => {
  const host = await startWorker(
    { ...MODEL, ...WEB },
    {
      compatibilityFlags: [
        "no_handle_cross_request_promise_resolution",
        "nodejs_compat",
      ],
    },
  );
  sites["news.example.com"] = () => new Response("reached");
  const [answer] = await agentCalls(
    host,
    webFetch("https://news.example.com/today"),
  );
  expect(answer).toContain("Egress proxy not configured");
  expect(calls).toEqual([]);
}, 60_000);
