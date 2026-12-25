# Meta App Review checklist (Facebook Pages + Instagram Business)

Status: readiness notes only. This is not an App Review submission.

PostPath publishes to Facebook Pages and Instagram professional accounts through the Meta Graph API. External users and marketplace reviewers need App Review before those OAuth grants work outside app roles.

## Permissions for external Pages / IG Business OAuth

Request only the permissions the current connector uses:

| Permission | Why PostPath needs it |
| --- | --- |
| `pages_show_list` | List Pages the user manages during `connect_socials` |
| `pages_read_engagement` | Read Page metadata needed to confirm the selected Page, and reaction, comment, and share counts for posts PostPath published |
| `pages_manage_posts` | Publish Page videos / Reels |
| `instagram_basic` | Read the Instagram professional account linked to the Page, and like and comment counts for posts PostPath published |
| `instagram_content_publish` | Create and publish Instagram media containers |
| `business_management` | Resolve Business assets when a Page is owned through Business Manager |

Two more permissions would add views and reach to post results: `read_insights` for Facebook and `instagram_manage_insights` for Instagram. PostPath already reads those numbers when the permission is there, but does not ask for it. Adding either one means a new App Review and asking owners to reconnect.

Do not request unused permissions. Threads uses a separate Threads OAuth app path (`threads_basic`, `threads_content_publish`).

## Callback URLs

Register the exact redirect on the Meta app:

- Local desk: `http://127.0.0.1:47831/oauth/callback`
- Hosted: `https://<POSTPATH_PUBLIC_BASE_URL host>/oauth/callback`

Examples already used in this repo:

- `https://mcp.postpath.ai/oauth/callback`
- `https://postpath-mcp.1ststep.ai/oauth/callback`
- `https://mcp.postpath.dev/oauth/callback` once that host terminates HTTPS

Also add the hosted desk origin to App Domains. OAuth must fail closed on any other callback.

## Reviewer / screencast requirements

Meta reviewers need a working login path that does **not** expose the owner's brands:

1. Hosted PostPath with `POSTPATH_OWNER_PIN` or `POSTPATH_OWNER_PIN_HASH` set
2. Reviewer sandbox: `POST /sandbox` creates an isolated empty workspace
3. Reviewer creates a brand, connects a test Facebook Page + Instagram professional account, drafts a post, and approves it on the owner page
4. Screencast must show: Meta login, Page/IG picker, draft, approval, publish result, and disconnect/reconnect after an invalid token

Provide:

- App icon, privacy policy URL, terms URL, data-deletion callback
- Test user or Page role for the reviewer if Advanced Access is not yet granted
- Step-by-step notes that tokens stay in the tenant vault and are not shared across workspaces

## Token health during review

If the reviewer changes the Facebook password or invalidates the session, Graph returns OAuth error **190**. PostPath now marks the Facebook/Instagram connection `needs_reconnect` with the provider message and timestamp. `list_accounts`, `status`, and the desk UI must show that state instead of `connected`.

## Submission gate

Do not click Submit for App Review from this change set. Confirm callback URLs, privacy policy, sandbox reviewer path, and a recorded screencast first.
