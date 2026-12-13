# Private deployment

1. Install local MySQL and Node.js, configure the dedicated database account, and run the migration. Bind MySQL to `127.0.0.1`; use a Windows firewall that keeps the MySQL port inaccessible remotely.
2. Configure the production Express service for loopback and set `NODE_ENV=production`.
3. Install Tailscale on the desktop and approved client devices. Restrict the tailnet policy to approved sources and TCP 443 on this desktop. Review overlapping grants and remove any broad rules that grant access to the ERP desktop. Confirm device approval and permissions in the Tailnet admin console. [Tailscale access control](https://tailscale.com/docs/features/access-control)
4. Run `tailscale serve --help` on the desktop to confirm the installed CLI syntax. Configure Serve on a private HTTPS address. [Tailscale Serve CLI](https://tailscale.com/docs/reference/tailscale-cli/serve)

```powershell
tailscale serve --bg http://127.0.0.1:3000
tailscale serve status
```

5. Put the exact `https://desktop.tailnet.ts.net` origin printed by the CLI in `ALLOWED_ORIGINS`. Restart Express and open the URL from a permitted device.
6. Validate access on an approved device and denial from an unapproved device, and confirm the HTTP health check, synchronization, HTTPS and PWA installation. Keep this origin stable so the browser uses the same offline records.

Do not configure port forwarding or Tailscale Funnel. Anyone granted access to the private office ERP URL can operate the system. Tailscale can use external coordination and encrypted relays. WhatsApp explicitly sends selected content outside the local application when the user opens it. Document and backup downloads use the same private origin. Keep the desktop powered on and on the network for remote synchronization.

For local automatic startup and installer packaging, see [Windows setup](../deployment/windows/README.md). Installer source can be reviewed and built without altering the development host. Run recovery and device checks on the intended deployment desktop before entering live data.
