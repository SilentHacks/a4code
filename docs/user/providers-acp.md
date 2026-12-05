# ACP providers

T3 Code can run any coding agent from the official [ACP Registry](https://agentclientprotocol.com/get-started/registry) or any local ACP-compatible command. Enable built-in providers such as Codex, Claude, Grok Build, OpenCode, Pi, and Antigravity directly in **Settings → Providers**.

A4 Code negotiates ACP v2 preview when supported and falls back to ACP v1 automatically. For `claude-agent-acp`, set `CLAUDE_AGENT_ACP_EXPERIMENTAL_V2=0` in the instance's environment overrides if you need ACP v1.

## Add an agent

- **From the ACP Registry**: Open **Settings → Providers → Add provider → Show more**, search for an agent compatible with your server, click **Add**, and complete sign-in. Registry agents are third-party code—review an agent's source and license before adding it.
- **Local ACP command**: Under **Show more → Local ACP command**, enter the executable path/name, literal arguments (one per row—no shell expansion; e.g., `dsh` with `--profile` and `acp`), and a display name.

## Installation and updates

Registry agents run on your A4 Code server (including when accessed remotely) and install under `<t3-home>/tools/<agent-id>/<version>/` with SHA-256 verification when provided. A4 Code checks for Registry updates in the background and installs them on the next provider refresh. Set **Executable override** to use your own local binary instead.

## Sign in

Open the agent's account section in **Settings → Providers** and click **Sign in** (choose an auth method if multiple are offered).

- **Browser sign-in**: Opens the auth URL on your device while the agent runs on the server.
- **Terminal sign-in**: Runs in an in-app terminal on the server (or uses a response field on mobile).
- **API keys**: Add required variables in the instance's **Environment** settings.

Credentials stay in the agent's own store; changing a shared login stops running threads for that agent on the server while keeping history.

## Models, commands, and native sessions

- **Models & options**: Reported automatically by the agent in the model picker. Add unlisted model IDs under **Custom models**. Selecting a model loads its reasoning levels before the first turn when it offers adjustable thinking. For remote environments, update both the server and client.
- **Commands & skills**: Agent slash commands appear under **Provider** in `/`; `$`-prefixed commands appear in the `$` skill menu.
- **Native sessions**: When supported by the agent, expand its provider card, choose a project, and select **List sessions** to import existing sessions into A4 Code threads.
- **Text generation**: Select an ACP model in **Settings → Threads → Text generation model** to generate titles, commit messages, and PR descriptions.

## Permissions and terminals

Registry agents enforce their own sandbox and approval rules (switchable via their mode picker in model options). When an agent asks for approval, A4 Code answers according to the thread's [permission mode](./permission-modes.md):

- **Supervised**: Shows approval requests in chat.
- **Auto-accept edits**: Auto-approves edits inside the thread's folders; asks for everything else.
- **Auto** and **Full access**: Approves automatically.

File reads and searches never wait for approval. Devin runs commands in A4 Code terminals; other agents run their own terminals and report output/exit status.

Devin’s daily and weekly usage limits appear in Usage limits once you sign in to the Devin CLI on the environment.

## Multiple Devin accounts

Devin instances share the Devin CLI login on the environment. To run another account, add Devin again from the ACP Registry, name it (for example **Work**), and paste a [personal access token](https://docs.devin.ai/api-reference/personal-access-tokens) for that account into **Devin token**, either while adding it or later under the instance's **Setup** settings. A4 Code signs that instance in with the token and never puts it in the agent's environment. Each account shows its own limits under **Devin** in Usage limits. A token that Devin rejects shows on the instance as a sign-in problem. To sign such an instance out, choose **Remove token**; the Devin CLI login is left alone.

## Checkpoints

Checkpoint rollback restores workspace files as usual. Because ACP agents cannot rewind their own conversation, the next turn starts a fresh session with the kept conversation history.
