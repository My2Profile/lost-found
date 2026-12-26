# Lost & Found as a Microsoft Teams app

The Teams app is a personal tab that shows the web app (`https://lostnfoundkbtu.cloud-ip.cc`).

## One-time setup (owner of the Entra app registration)

Authentication → Single-page application → add the redirect URI
`brk-multihub://lostnfoundkbtu.cloud-ip.cc`. Without it, sign-in fails inside Teams.

The web server must also allow Teams to frame the site: no `X-Frame-Options` header, and if a
`Content-Security-Policy` is sent, its `frame-ancestors` must include `https://teams.microsoft.com`
`https://*.teams.microsoft.com` and `https://*.cloud.microsoft`.

## Package and install

```bash
cd lost-found-frontend/teams
zip ../lost-found-teams.zip manifest.json color.png outline.png
```

Teams → Apps → Manage your apps → Upload an app → Upload a custom app → pick the zip.
(The university tenant must allow custom app upload.)

Browser notifications are not available inside Teams; matches still appear under Saved searches.
