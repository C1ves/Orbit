# Set up Pi for a project

[中文](PI.md) · **English**

Open **Project settings → Pi assistant** to manage models, usage settings and request history for this project. The project owner and administrators can configure Pi. Members can use the features they enable. The Orbit server sends model requests, so Pi is unavailable while the Windows app is offline.

To connect your own Codex, Claude Code or [Windows CLI](CLI.en.md), you only need a [personal agent grant](AGENT-QUICKSTART.en.md). You can leave Pi disabled. Never enter an agent token in the model API key field.

## Enable Pi for the first time

1. Under **Model**, select **Add model**. Enter the model ID, optional display name, protocol, base URL and API key. Saving stores the configuration for this project only. It sends no test requests.
2. Select **Test model**. Check which service will receive the requests before confirming. You can test a model while Pi is disabled for the project. Orbit sends synthetic text, sample tool calls and an image of color swatches. No project content is included. A single test may make several requests and consume provider quota.
3. Expand the model to check the basic response, streaming, tool use and vision results. Once the basic response test passes, you can **Set as default**. Passing that test establishes that chat works. Check the separate results for tools and vision.
4. Select **Turn Pi on** and verify the default model and receiving service. Manage available skills under **Preferences**. By default, members have access to one model. To offer a choice, add, enable and test each model first, then turn on **Allow members to switch models**.

### Offer both DeepSeek protocols

Choose distinct names for the configurations, such as *Flash · Chat* and *Flash · Messages*. After choosing the protocol, you can select **Use DeepSeek URL**. Orbit uses the following official endpoints.

| Protocol | Base URL | Path Orbit appends |
| --- | --- | --- |
| OpenAI Chat Completions | `https://api.deepseek.com` | `/chat/completions` |
| Anthropic Messages | `https://api.deepseek.com/anthropic` | `/v1/messages` |

The form suggests `deepseek-flash`. Availability depends on the provider account. Enter only the base URL and leave the request path to Orbit. Switching protocols requires credentials for the new protocol. Members can switch between available models in the chat composer without seeing project keys.

For `deepseek-flash`, `deepseek-v4-flash`, `deepseek-v4-pro` and `deepseek-v4-flash-vision-exp` at the official endpoints, Orbit shows options for reasoning and web search. Both are on by default. Existing explicit choices take precedence. Project managers can change each model’s defaults. Members can toggle each option in the composer. Orbit omits these provider-specific parameters when using compatible gateways.

- **Reasoning.** When enabled, Orbit requests `high` effort. When turned off, Orbit explicitly disables thinking. Reasoning blocks needed across tool calls remain in the server process to maintain context and stay out of the displayed answer. Members can stop generation while it is running.
- **Web search.** The model must pass both streaming and tool tests. Pi calls `web_search` as needed. The server contacts the [DeepSeek Search API](https://api-docs.deepseek.com/zh-cn/guides/search/) directly. Only public keywords from the current question may be used. If your question includes internal material, put public search terms on a separate line. Use the literal prefix `公开关键词：` as in `公开关键词：Vue 版本发布` (“Vue releases”). Enabling search leaves project access unchanged.
- **Usage.** Orbit counts model requests and searches separately. For direct Search API calls, the provider charges separately for successful searches that return results. Check the provider’s [billing rules](https://api-docs.deepseek.com/zh-cn/guides/search/#计费). Orbit also counts failed requests and searches with no results, so its counter alone cannot determine your bill.

## Check what Pi can read before sending

| Chat setting | Material available to Pi |
| --- | --- |
| Messages and attachments only | The current message, attachments and references you select, and context still authorized in the same conversation. |
| Tasks, documents and canvases | Everything above, plus the project name, tasks, documents and whiteboards. |
| Project materials and comments | Everything above, plus comments in the project. |

Orbit requests confirmation before your first message, when the receiving service changes, when you expand access or when you choose to forward earlier messages. Switching models does not automatically send old conversations to a new recipient. If Pi can read whiteboards and the model supports vision, ask “What’s written on the whiteboard?” to have it read hand-drawn strokes as needed. Preview the transcription before placing it on the whiteboard.

### Authorize access to shared files

Open **Shared files** to choose files from the current project. Even with **Project materials and comments** selected, Pi needs separate permission to read shared files. The selected model must pass the streaming and tool tests. Review the permission labels before sending.

- **Selected version only** allows Pi to read the selected version in full. PDF page numbers and text line numbers locate passages within that version. They do not restrict access to the indicated passage.
- **All versions** includes past and future versions of the file. Selecting a folder also covers its subfolders and files added later. After removing an attachment, check for other permissions covering the same file. You cannot recall content already sent to a model.
- **Readable content** depends on the model and the checks Orbit runs on each file version. Pi can read text from previewable UTF-8 files, Markdown and PDFs. Images and scanned pages require vision support. The preview limit is 4 MiB for text and Markdown. Images must be at most 32 MiB and 32 million pixels. The original PDF must be at most 64 MiB for Pi to read it.

You can upload any file type to Shared files. For Office files, archives, audio, video and versions that fail preview checks, Pi can only look up authorized file metadata. It cannot infer the contents from that information. To analyze a spreadsheet, consider saving a UTF-8 CSV, checking its contents, uploading it and granting access to just that version. See [deployment settings](DEPLOYMENT.en.md#optional-settings-and-troubleshooting) for upload limits and project quotas.

Only you have access to your private Pi conversations and unpublished drafts in the project. The selected model service receives the messages you send and authorized material. Once you confirm publication to a task, document or whiteboard, teammates can see the published content.

Under **Call history**, project managers can check the model, time, request type, token counts, searches, duration and redacted status. **Pi usage** in **Administration** aggregates usage by project. Neither view exposes private conversation text, prompts, tool arguments or keys.

## Change a key or disable Pi

- **Duplicate settings** works only within the same project, protocol and base URL. When editing a model, keep its current key or choose **Replace key for this model only** to give it separate credentials. Orbit encrypts saved keys and never displays the stored value.
- Before choosing **Replace shared key** or **Clear key**, review the affected models. Both operations invalidate their test results. Retest after changing the URL, protocol, model ID or credentials. Editing just the display name preserves test results.
- If the change affects the active default model, first choose a different model that has passed testing or confirm that Pi should also be turned off for this project. Turning Pi off preserves settings and personal history. Verify the recipient before turning it back on. Pausing the service never reroutes requests to a model from another project.

## Deployment policy and troubleshooting

Start with deployment settings, then check the affected project. The [deployment guide](DEPLOYMENT.en.md) lists the environment variables. With Compose, edit `.env` in the deployment directory and run `docker compose up -d --wait` to apply the changes. During a restore rehearsal, you can set `PI_FORCE_OFF=1` until you have verified the recipients and model configurations.

| Symptom | What to check |
| --- | --- |
| Pi is disabled across the instance | Ask the operator to check for `PI_FORCE_OFF=1`. After lifting the override, check the global Pi switch under **Administration → Security policy**. `PI_MODE` applies only before the platform policy is initialized and defaults to `live`. Restarts preserve the administrator’s choice. |
| The endpoint is blocked | The operator sets `PI_TRUSTED_HOSTS` to a comma-separated list of hostnames including any non-default ports. A platform administrator can narrow that list under **Model recipients**. Orbit accepts only approved public HTTPS addresses and rejects redirects. |
| Orbit cannot read a key | With Compose, check that the `keys` volume came from the same backup. When running from source, check `PI_MASTER_KEY`. Instance-wide keys from before an upgrade remain isolated and unassigned. Configure credentials again in the intended project. |
| Pi is off in this project | New projects start with Pi disabled. A project manager must test the model, select a default and enable Pi. Archived projects are read-only. |
| Orbit asks for confirmation after a project restore | Moving a project to the trash stops access and clears confirmations for Pi recipients. After restoring it, check the original archive status and reconfirm the recipient and access scope. Permanent deletion removes the project’s Pi conversations, models and settings. Platform usage totals and separate backups may remain. |
| An upload succeeded but Pi cannot read the contents | Check that the file has synced to the server, is outside the trash and has the intended version and permissions. Then check preview eligibility and the model’s streaming, tool and vision support. |
| The server reports incompatible request components, DNS errors or certificate errors | Rebuild the backend from the lockfile so requests and the connection pool use the same Undici installation. Check server DNS, outbound connectivity and the certificate chain separately. A connection failure gives no information about key validity. |
| The model service returns an error | For 401, check this project’s credentials. For 403, check access to the model and account. For 402, check the balance and billing limits. For 429, retry later. |
| Chat works but there are no web sources | Check streaming and tool support, then the access scope, search toggle and current search status. A search that never ran, returned no results or failed cannot verify information online. |
