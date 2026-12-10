# App Install Paths

Workspaces never pre-install third-party apps implicitly. Installing an app into a Takos workspace is always an explicit, reviewable flow backed by Takosumi:

1. **Plan**: Submit a Git repository URL, ref (commit SHA or tag), and OpenTofu module path to `POST /api/spaces/:spaceId/capsules/git-url/plan`. Takosumi scans the repository tree and reads `.well-known/takosumi.json` interface hints.
2. **Review**: Inspect the planned resources, outputs, and declared UI/MCP interfaces.
3. **Apply**: Confirm via `POST /api/spaces/:spaceId/capsules/git-url/apply`. Takosumi owns the OpenTofu `Run`, `StateVersion`, `Output`, and `InterfaceBinding` records.
4. **Consume**: Once active, Takos projects the app's launcher into the workspace sidebar and exposes its approved MCP tools to the agent.

Takos itself has no embedded cloud deployer or separate app registry authority; all lifecycle operations remain owned by Takosumi.
