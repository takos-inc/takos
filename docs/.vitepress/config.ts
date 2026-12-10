import { spawnSync } from "node:child_process";
import { defineConfig } from "vitepress";

function canReadGitTimestamps(): boolean {
  try {
    return spawnSync("git", ["--version"], { stdio: "ignore" }).status === 0;
  } catch {
    return false;
  }
}

const enableLastUpdated = canReadGitTimestamps();

export default defineConfig({
  lang: "en-US",
  title: "Takos Docs",
  description:
    "Documentation for Takos — the pure JS/TS multi-provider AI agent workspace.",
  cleanUrls: true,
  lastUpdated: enableLastUpdated,
  srcExclude: ["**/_*.md", "contributing/**", "releases/**"],
  themeConfig: {
    siteTitle: "Takos Docs",
    search: {
      provider: "local",
    },
    nav: [
      { text: "Get Started", link: "/get-started/" },
      { text: "Apps & MCP", link: "/apps/" },
      { text: "Deploy", link: "/deploy/" },
      { text: "Architecture", link: "/architecture/" },
      { text: "Reference", link: "/reference/" },
    ],
    sidebar: [
      {
        text: "Overview",
        items: [{ text: "What is Takos", link: "/overview/" }],
      },
      {
        text: "Get Started",
        items: [
          { text: "Quickstart", link: "/get-started/" },
          { text: "Local Development", link: "/get-started/local-development" },
          { text: "Local Stack Commands", link: "/get-started/local-shell" },
        ],
      },
      {
        text: "Workspace & Platform",
        items: [
          { text: "Spaces, Threads & Models", link: "/platform/" },
          { text: "Upgrade & Export", link: "/platform/upgrade-export" },
        ],
      },
      {
        text: "Apps & Connections",
        items: [
          { text: "Overview", link: "/apps/" },
          { text: "Install Paths", link: "/apps/install-paths" },
          { text: "MCP Tools & Safety", link: "/apps/mcp" },
        ],
      },
      {
        text: "Operator",
        items: [
          { text: "Overview", link: "/operator/" },
          { text: "OIDC Setup", link: "/operator/oidc-setup" },
          { text: "Account Model", link: "/operator/account-model" },
        ],
      },
      {
        text: "Self-Hosting & Deploy",
        items: [
          { text: "Overview", link: "/deploy/" },
          { text: "Deployment Guides", link: "/deploy/deploy" },
          { text: "Environment & AI Models", link: "/deploy/environment" },
          { text: "Runtime Secrets", link: "/deploy/runtime-secrets" },
          {
            text: "Runtime Schema & Capabilities",
            link: "/deploy/runtime-schema-and-capabilities",
          },
          { text: "Rollback", link: "/deploy/rollback" },
          { text: "Troubleshooting", link: "/deploy/troubleshooting" },
        ],
      },
      {
        text: "Architecture",
        items: [
          { text: "Overview", link: "/architecture/" },
          {
            text: "System Architecture",
            link: "/architecture/system-architecture",
          },
          { text: "Service Topology", link: "/architecture/service-topology" },
          {
            text: "Internal Trust Boundaries",
            link: "/architecture/internal-trust-boundaries",
          },
          { text: "Diagrams", link: "/architecture/diagrams" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "Overview", link: "/reference/" },
          { text: "HTTP API", link: "/reference/api" },
          { text: "Database Ownership", link: "/reference/database" },
        ],
      },
      {
        text: "Legal & Compliance",
        items: [
          { text: "Overview", link: "/legal/" },
          {
            text: "Data Processing Agreement",
            link: "/legal/data-processing-agreement",
          },
          { text: "Sub-processors", link: "/legal/subprocessors" },
          { text: "Data Residency", link: "/legal/data-residency" },
          { text: "Privacy Rights", link: "/legal/privacy-rights" },
          { text: "Security Disclosure", link: "/legal/security-disclosure" },
          { text: "License Compliance", link: "/legal/license-compliance" },
          {
            text: "Third-party Licenses",
            link: "/legal/third-party-license-inventory",
          },
          { text: "SOC 2 Readiness", link: "/legal/soc2-readiness" },
        ],
      },
    ],
    outline: {
      level: [2, 3],
    },
  },
  head: [
    ["meta", { name: "theme-color", content: "#dc2626" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:site_name", content: "Takos Docs" }],
    ["meta", { property: "og:image", content: "https://docs.takos.jp/og.png" }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ["meta", { name: "twitter:image", content: "https://docs.takos.jp/og.png" }],
  ],
});
