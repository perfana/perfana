# Authentication and users

Perfana signs users in through [Keycloak](https://www.keycloak.org/). Keycloak holds the accounts and passwords; Perfana holds which organizations and teams each account belongs to. This page covers setting up Keycloak for Perfana and getting users in.

## The Perfana realm

The Perfana repository ships a realm export, `keycloak/realms/perfana-realm.json`. Import it when you start Keycloak (`--import-realm` with the file in `/opt/keycloak/data/import`). It creates the realm `perfana-prod` with:

| Part | Name | What it is for |
|---|---|---|
| Client | `perfana-web` | The public client the browser signs in with (authorization code with PKCE). |
| Client | `perfana-api` | A confidential, bearer-only client for the API. |
| Realm role | `perfana-admin` | Global administrator of Perfana. See [roles](#roles). |
| Realm roles | `perfana-user`, `perfana-viewer` | Created by the export but not used by Perfana: what a user can do comes from their organization and team roles. |
| Groups | `perfana-admins`, `perfana-users` | Grant `perfana-admin` and `perfana-user`. |
| User | `perfana@example.com` | An administrator with a published password. **Delete it, or change its password, before anyone else can reach Keycloak.** |

Before going live, change these in the imported realm:

1. **Add your address to `perfana-web`.** Under *Clients > perfana-web*, add `https://perfana.example.com/*` to **Valid redirect URIs** and `https://perfana.example.com` to **Web origins**. Without them, sign-in ends on a Keycloak error page about an invalid redirect URI. You can remove the `localhost` entries.
2. **Regenerate the `perfana-api` secret.** The export contains a placeholder secret.
3. **Decide on self-registration.** The export allows anyone who can reach Keycloak to register an account (*Realm settings > Login > User registration*). A registered account sees nothing in Perfana until someone adds it to an organization, but turn registration off if you add accounts yourself.
4. **Configure email** (*Realm settings > Email*) if you keep email verification and password reset on. The export turns both on with no mail server, so neither can send mail.
5. **Require TLS.** The export sets *Require SSL* to `none`, which suits a local trial only.

The password policy in the export requires at least 8 characters with an uppercase letter, a lowercase letter, a digit and a special character. Access tokens live 5 minutes and are refreshed by the browser.

You can use another realm or client name: set it in `KEYCLOAK_REALM` on the API and `NEXT_PUBLIC_KEYCLOAK_REALM` / `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID` on the web app.

### Single sign-on

Connect your company's identity provider in Keycloak: an OpenID Connect or SAML provider under *Identity providers*, or LDAP or Active Directory under *User federation*. Perfana needs nothing extra: it trusts whatever account Keycloak signs in. The export includes Google and GitHub providers, switched off and without credentials.

## Connect Perfana to Keycloak

| Service | Setting | Value |
|---|---|---|
| API | `KEYCLOAK_URL` | Keycloak as the API reaches it, for example `http://keycloak:8080`. |
| API | `KEYCLOAK_REALM` | `perfana-prod` |
| API | `KEYCLOAK_CLIENT_ID` | `perfana-api`. Required, though its value is not used. |
| Web | `NEXT_PUBLIC_USE_KEYCLOAK_AUTH` | `true`. Without it the sign-in page shows a form that cannot sign anyone in. |
| Web | `NEXT_PUBLIC_KEYCLOAK_URL` | Keycloak as the browser reaches it, for example `https://sso.example.com`. |
| Web | `NEXT_PUBLIC_KEYCLOAK_REALM` | `perfana-prod` |
| Web | `NEXT_PUBLIC_KEYCLOAK_CLIENT_ID` | `perfana-web` |

### When the browser and the API reach Keycloak at different addresses

The API checks that each token was issued by `<KEYCLOAK_URL>/realms/<realm>`. A token carries the address the *browser* used, so when the API reaches Keycloak on an internal address, every request is refused with 401. List every address tokens can be issued under:

```bash
KEYCLOAK_ACCEPTED_ISSUERS=https://sso.example.com/realms/perfana-prod,http://keycloak:8080/realms/perfana-prod
```

Alternatively, set Keycloak's own hostname (`KC_HOSTNAME`) so it always issues tokens under its public address.

### Let admins search users

To add a member to an organization or team, an administrator searches Keycloak's users from inside Perfana. The API does that with a Keycloak service account:

1. In the realm, create a client, for example `perfana-user-search`, with **Client authentication** on and **Service account roles** on (and every other flow off).
2. On its *Service account roles* tab, assign the `realm-management` client roles `view-users` and `query-users`.
3. Set on the API:

    ```bash
    KEYCLOAK_ADMIN_CLIENT_ID=perfana-user-search
    KEYCLOAK_ADMIN_CLIENT_SECRET=<the client's secret>
    ```

Without a secret, the API logs *KEYCLOAK_ADMIN_CLIENT_SECRET not configured - user search will not work* at start-up and the user search in Perfana finds nobody.

## Roles

Perfana has one global role, which comes from Keycloak, and the rest comes from membership inside Perfana.

| Role | Where it is set | What it allows |
|---|---|---|
| **Global administrator** | Keycloak realm role `perfana-admin` (the older `admin` also works) | Everything, in every organization. Only a global administrator can create and delete organizations, read audit logs, and use the log viewer and system export and import. |
| **Organization admin** | Perfana, on the organization's **Members** tab | Full control of the organization: members, teams, integrations, API keys, the proxy and profiles. |
| **Organization member** | Perfana | Day-to-day work: systems, SLOs, dashboards and test runs. Cannot delete test runs, manage integrations or create API keys. |
| **Organization viewer** | Perfana | Read-only. |
| **Team admin, member, viewer** | Perfana, on the team's **Members** tab | A team admin manages the team and its members. Team membership grants no extra permissions; it only decides who can see a team's systems when the team is set to restrict them to its members. |

Whoever created something can always change it.

A change to someone's memberships can take up to five minutes to apply (`AUTH_CACHE_TTL_SECONDS`).

## Give a user access

A Keycloak account on its own gives access to nothing. After signing in, a user with no memberships sees **No organization access**: *You are not a member of any organization. Ask an administrator to add you to an organization so you can start using Perfana.*

1. Make sure the user exists in Keycloak: created by you, registered, or signed in once through your identity provider.
2. In Perfana, an organization admin or global administrator opens **Organizations**, selects the organization, opens **Members** and selects **Add Member**.
3. In **Add Organization Member**, search for the user, pick their **Roles** and save.

See [Manage organizations](../administration/organizations.md) and [Manage teams](../administration/teams.md).

### The first administrator

Give one Keycloak account the `perfana-admin` realm role (or put it in the `perfana-admins` group). After signing in it sees **No organizations yet**; select **Create Organization**, then add yourself and others as members.

## API keys

Scripts, CI pipelines and load-test tools use API keys instead of Keycloak. A key belongs to one organization, works only inside that organization, and expires after the period chosen when it is made (one day up to one year; a key never lasts forever). Only organization admins create them. See [Create an API key](../administration/api-keys.md).

**Related**
- [Install Perfana](install.md)
- [Configuration reference](configuration.md)
- [Reverse proxy, TLS and OpenShift](network.md)
