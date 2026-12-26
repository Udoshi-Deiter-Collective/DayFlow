# Switching calls on

Voice calls, video calls and conferences of up to 12. None of these steps has been run on the live
host. They need the messenger to be on already ([TRIAL.md](TRIAL.md)) and the product owner's word.

## How it works

- The browser asks the relay to join a room's call. The relay asks Synapse who is in the room, applies
  the rule for writing there (contacts, blocks, age), and only then signs a LiveKit token that lasts
  60 seconds. Every 2 seconds, and at each block or removal, it takes out whoever may not stay.
- Media is encrypted in the browser. LiveKit forwards it and cannot read it. LiveKit does see who is
  in which room, the media volume and IP addresses.
- A ring that was neither answered nor declined shows in the chat as a missed call, and the board counts
  it until the chat is read. It is read from the chat's history, so it also covers quiet hours (which
  silence the ringing only) and a closed app.
- There is no `lk-jwt-service`: it cannot check room membership and needs Matrix federation, which is off.

## What is needed

| What | Value |
|------|-------|
| DNS | `rtc.dayflow.my` with the same address as `www.dayflow.my` |
| Certificate | for `rtc.dayflow.my` |
| Router | UDP 7882 and TCP 7881, forwarded to 192.168.1.72, same numbers |
| Already open | TCP 443 (WAN) to 192.168.1.72:18443 |
| Free on the host | 7880, 7881 (TCP), 7882 (UDP). Free on 25 December 2026 |

## Steps

Use the shell set-up at the top of TRIAL.md (`dc`, `setting`, `settings_ok`, `healthy`).

### 1. DNS

```bash
dig +short rtc.dayflow.my        # must equal: dig +short www.dayflow.my
curl -4 -s https://ifconfig.me   # the public address; note it
```

### 2. Router

Add the two port forwards. Docker publishes past `ufw`'s input rules, so no `ufw` rule is needed for
the media ports.

### 3. Certificate

Add `rtc.dayflow.my` to the `ServerAlias` lines of the port 80 hosts, as for `matrix.` in TRIAL.md, then:

```bash
sudo -A apache2ctl configtest && sudo -A systemctl reload apache2
sudo -A certbot certonly --webroot -w /var/www/dayflow-acme -d rtc.dayflow.my
```

### 4. Apache (signalling only)

`/etc/apache2/sites-available/rtc.dayflow.my.conf`:

```apache
<VirtualHost 192.168.1.72:18443 *:443>
    ServerName rtc.dayflow.my

    SSLEngine on
    SSLProtocol -all +TLSv1.2 +TLSv1.3
    SSLCertificateFile /etc/letsencrypt/live/rtc.dayflow.my/fullchain.pem
    SSLCertificateKeyFile /etc/letsencrypt/live/rtc.dayflow.my/privkey.pem
    Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"

    # ModSecurity cannot read WebSocket traffic.
    <IfModule security2_module>
        SecRuleEngine Off
        SecAuditEngine Off
    </IfModule>

    # Only what a browser needs. The server API (/twirp) stays inside the host.
    <Location "/">
        Require all denied
    </Location>
    <LocationMatch "^/rtc(/|$)">
        Require all granted
    </LocationMatch>

    ProxyRequests Off
    ProxyPass "/rtc" "http://127.0.0.1:7880/rtc" upgrade=websocket connectiontimeout=5 timeout=120

    # The token is in the query, so paths are not logged.
    LogFormat "%t %m %>s %B %D" dayflow_rtc
    CustomLog "${APACHE_LOG_DIR}/dayflow-rtc-access.log" dayflow_rtc
    ErrorLog "${APACHE_LOG_DIR}/dayflow-rtc-error.log"
    LogLevel crit
</VirtualHost>
```

```bash
sudo -A a2enmod proxy_http && sudo -A a2ensite rtc.dayflow.my \
  && sudo -A apache2ctl configtest && sudo -A systemctl reload apache2
```

### 5. Settings (calls still off)

A `.env` from before has no LiveKit key. Make one, once:

```bash
grep -q '^DAYFLOW_LIVEKIT_API_SECRET=.' .env || { setting '' && \
  node scripts/messenger-keys.mjs | grep '^DAYFLOW_LIVEKIT_' >> .env; }
setting DAYFLOW_LIVEKIT_URL=wss://rtc.dayflow.my \
  DAYFLOW_LIVEKIT_INTERNAL_URL=http://127.0.0.1:7880 \
  DAYFLOW_LIVEKIT_NODE_IP=<public address from step 1> \
  DAYFLOW_LIVEKIT_MEDIA_BIND=0.0.0.0
settings_ok
```

LiveKit tells browsers to send media to `DAYFLOW_LIVEKIT_NODE_IP`. If the public address changes, set
it again and run `dc up -d livekit`. Devices inside the LAN reach it only if the router does NAT
loopback (hairpin); test that in step 8.

### 6. Code, Synapse, LiveKit

Deploy the new code as TRIAL.md step 3 does (no migration comes with calls). Then:

```bash
dc up -d --force-recreate synapse    # loads the module's new call_people path
dc up -d livekit
dc ps synapse livekit                # both up
dc logs --tail 20 livekit            # must not say "Calls are off"
curl -s http://127.0.0.1:7880/       # OK
```

Synapse first: a relay that cannot ask who is in a room lets nobody into a call.

### 7. Switch on

```bash
DAYFLOW_CALLS_ENABLED=1 settings_ok && setting DAYFLOW_CALLS_ENABLED=1 \
  && sudo -A systemctl restart dayflow-relay && healthy
```

A restart of the relay ends running calls; people join again.

### 8. Verify from outside the LAN

On a phone with Wi-Fi off, and on a computer at home:

1. `https://rtc.dayflow.my/twirp/x` answers 403.
2. From another network: `nc -vz <public address> 7881` connects.
3. Start a video call between the two. Both see moving pictures and hear each other within 10 seconds.
4. In desktop Chrome, `chrome://webrtc-internals`, the selected candidate pair goes to
   `<public address>:7882` over `udp`. `:7881` over `tcp` means UDP is not getting through.
5. Three people in a group call; one leaves and joins again; the others keep seeing each other.
6. Block one of two people in a call: it ends within a few seconds.

If it connects but stays black, check the port forwards and `DAYFLOW_LIVEKIT_NODE_IP`.

## The way back

```bash
setting DAYFLOW_CALLS_ENABLED=0 && sudo -A systemctl restart dayflow-relay && healthy
dc stop livekit
```

Then remove the two port forwards.

## Not set up: TURN over TLS

Networks that block both UDP and port 7881 (some workplaces, hotels) cannot join calls. LiveKit has a
built-in TURN server for this, but port 443 on this address belongs to Apache. It needs either a second
public address or an SNI-routing proxy in front of both, then a `turn:` block in `LIVEKIT_CONFIG` with
`enabled: true`, `domain`, `tls_port` and a certificate mounted into the container.

## Browser policy headers

The live site sends no `Content-Security-Policy` or `Permissions-Policy` today (checked 25 December
2026), so calls need no change. If one is added, it must allow `connect-src wss://rtc.dayflow.my`,
`worker-src 'self'`, and `camera=(self), microphone=(self), display-capture=(self)`.
