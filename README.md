# Deploy and Host Logto on Railway

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/logto-server?referralCode=sLjDXb&utm_medium=integration&utm_source=button&utm_campaign=logto-server)

[Logto](https://github.com/logto-io/logto) is an open-source identity platform, an alternative to Auth0: sign-in and sign-up pages, OIDC and OAuth 2.1 for your apps, social and enterprise SSO, multi-factor sign-in, organizations, and roles for your APIs. This template runs the official Logto 1.47.0 image, on a security-patched Node.js, with its own Postgres, creates your administrator before anyone can reach the Admin Console, and keeps sign-up closed until you open it.

## About Hosting Logto

**Two addresses.** Logto serves your apps and its Admin Console on separate host names, so the template has two Logto services built from the same image. **Logto** is the address your apps use for sign-in and the Management API (`ENDPOINT`). **Console** is where you manage everything (`ADMIN_ENDPOINT`). Both share one Postgres.

**Sign in.** Wait for the first deploy, open the **Console** service's domain and sign in with `ADMIN_USERNAME` and `ADMIN_PASSWORD` from that service's **Variables** tab. Nobody else can create a Console account: the administrator exists before the Console answers, and Logto allows no further sign-ups there. Change the password in the Console under your profile. If you forget it, set a new `ADMIN_PASSWORD` in Railway: the Console applies it at the next start and also lifts a lock-out from failed sign-ins.

**Connect an app.** In the Console, **Applications** > **Create application**, pick your framework and follow the guide. The Logto endpoint the guides ask for is the **Logto** service's domain, not the Console's.

**Let people sign up.** Upstream Logto lets anyone register in your tenant from the start. This template switches that off on the first boot, so only users you create or invite exist until you decide otherwise. Turn sign-up on under **Sign-in experience** > **Sign-up and sign-in** when your app needs it.

**Email and SMS.** Verification codes, password resets and invitations need a connector (**Connectors** in the Console). Railway opens outbound SMTP on the Pro plan and above only; on any plan, an HTTP-based email connector (SendGrid, Mailgun, AWS SES, Postmark and others) or an SMS connector works.

## Common Use Cases

- Sign-in, sign-up and password reset for your web or mobile app without building them
- Single sign-on across several of your apps, with Google, GitHub, Microsoft and other social logins
- Enterprise SSO (SAML or OIDC) and organizations for a B2B SaaS
- Machine-to-machine tokens and role-based access for your APIs

## Dependencies for Logto Hosting

- Postgres (included, private)

### Deployment Dependencies

- [Logto on GitHub](https://github.com/logto-io/logto)
- [Logto documentation: integrate an app, connectors, Management API](https://docs.logto.io/)
- [Template source on GitHub](https://github.com/two-workspaces/logto-server)

### Implementation Details

- **Three services.** Logto, Console and Postgres. The two Logto services run the same image and code; each knows the other's address through Railway's variables, and Logto tells them apart by host name. No Redis: Logto works without it, and keeps what must be shared in Postgres.
- **Your data:** users, applications, connectors, settings and signing keys are all in Postgres on its volume. Redeploys and upgrades keep them; the Logto services keep nothing of their own.
- **Custom domains:** add one to the Logto service and set its `ENDPOINT` to `https://your-domain`; for the Console, add one there and set its `ADMIN_ENDPOINT`. The other service follows by itself. Apps already connected need the new endpoint too.
- **Sign-in limits:** Logto locks a username for an hour after 100 failed attempts within an hour; for your apps' users you can change that under **Security** > **General**. The administrator's username has a random ending so strangers can't guess it to lock you out, and a new `ADMIN_PASSWORD` lifts a lock-out.
- **Private addresses are off limits** for webhooks and SSO discovery, as upstream sets it. To reach one of your own services on a private network, list its IP address or range (CIDR) in `SSRF_ALLOWED_ADDRESSES` on both Logto services.
- **A clear page instead of a crash loop:** if a variable is malformed, Postgres can't be reached or refuses the password, or the service has too little memory, the domain shows a page that says what to fix.
- **Postgres restarts:** Logto exits when its database connections drop. The template then waits for Postgres, showing a short "starting" page, and starts Logto again in the same container, usually within 10 seconds.
- **Memory and cost:** each Logto service holds about 0.2 GB at rest. Railway's graph shows about 0.4 GB each, because it also counts the Node program files the system keeps in memory, and Postgres adds under 0.1 GB: about 0.9 GB in all as Railway counts it, roughly $8 to $10 a month at Railway's usage prices, CPU included. Every service works within 0.5 GB: with 16 sign-ins in flight at once at that limit, Logto stayed under 0.3 GB with no errors. One Logto service handles about 7 password sign-ins a second, limited by CPU. Logto checks passwords with a library that leaves about 8 MB behind per check until Node cleans up, which can fill a small service within minutes of steady sign-ins; the template cleans up as soon as 64 MB has piled up.
- **Upgrades:** the template pins a Logto release. New releases are tested and pushed to the template's repository, and Railway offers them to your deploys as an update; Logto's database alterations run at the next start, one service at a time.

## Why Deploy Logto on Railway?

Railway is a singular platform to deploy your infrastructure stack. Railway will host your infrastructure so you don't have to deal with configuration, while allowing you to vertically and horizontally scale it.

By deploying Logto on Railway, you are one step closer to supporting a complete full-stack application with minimal burden. Host your servers, databases, AI agents, and more on Railway.

---

This is an independent community template, not affiliated with or endorsed by Logto or Silverhand Inc. Logto is licensed under MPL-2.0, Copyright Silverhand Inc.; the template's own files are MIT, and its icon is drawn for the template.
