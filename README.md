# Fade Interactive Discord Bot

A Discord.js bot with moderation slash commands, persistent server warnings, and a welcome message with Dashboard and Development links.

The welcome message uses a Discord Components V2 container with one text block, a small separator, and Dashboard, Development, and member-count buttons. Dashboard and Development launch a private link flow. It is sent for every new member of the configured welcome server, and its member count comes from the live guild count maintained by Discord's gateway events.

A polished Components V2 status card is maintained in the channel configured by `STATUS_CHANNEL_ID`. The bot edits one saved message in place every 60 seconds with online state, gateway latency, uptime, and last-updated time.

The configured honeypot channel (`HONEYPOT_CHANNEL_ID`, defaulting to `1581722706859139194`) contains an automatically maintained security panel. Any account other than the bot itself or a server administrator that sends a message there is softbanned (banned and immediately unbanned), which kicks them without deleting their other server messages. The bot attempts a plain-text DM for every trigger; administrators receive an exemption notice and are not kicked. Closed DMs do not prevent moderation. The triggering message is deleted and a persistent softban count is shown on the panel. The panel and its count are created or updated when the bot starts.

The `/say` command posts plain text in the current channel and is restricted by a runtime role check. `MANAGEMENT_ROLE_ID` defaults to `1581510139289141370`.

The ticket panel is maintained in `TICKET_PANEL_CHANNEL_ID` (default `1581179043141783602`). It offers General Inquiry and Community Support forms, creates private channels under their configured categories, and pings the assigned support role. Staff can claim a ticket, and the opener, assigned staff, or administrators can close it; closing deletes the channel. Ticket state is stored in `data/tickets.json`.

The community rules and self-role dashboard is maintained in `COMMUNITY_DASHBOARD_CHANNEL_ID` (default `1581178950141349908`). Members can toggle the News Ping, Development Ping, Hiring Ping, and Showcase Ping roles from its select menu. Its message ID is stored in `data/community-dashboard.json`. The bot's role must be above all four self-roles and have Manage Roles permission.

Giveaways are created in the channel where `/giveaway create` is run. The form asks for a prize, duration (`30m`, `2h`, or `7d`), and description; winners is optional and defaults to one. Only the configured management role can create, end, or reroll giveaways. Entries and active timers persist in `data/giveaways.json`; the join button toggles entry, and winners are drawn when the timer ends.

The `/play` command streams direct public HTTP(S) audio and Internet-radio URLs (not YouTube/Spotify page links or platform extraction) into the caller's voice channel. It creates a shared control panel with pause/resume, skip, stop, shuffle, and volume buttons, plus the upcoming queue. The `/skip`, `/stop`, and `/shuffle` commands provide the same queue controls; shuffle changes only the upcoming tracks. Members in the same voice channel as the bot can use the controls. The bot needs Connect and Speak permissions in voice channels. Audio is decoded to 48 kHz stereo PCM for Discord voice, and is limited to public hosts, common web/radio ports, and supported direct audio content types.

The bot replies in plain text to messages asking how to apply for or join the staff team, directing members to the dashboard's Hiring Ping role. This requires the privileged Message Content intent to be enabled in the Discord Developer Portal.

## Setup

1. Install Node.js 18.17 or newer.
2. Create a bot in the [Discord Developer Portal](https://discord.com/developers/applications), copy its token and Application ID, and put them in `.env` as `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`.
3. Invite the bot to the server with the `bot` and `applications.commands` scopes. Grant it View Channels, Read Message History, Send Messages, Embed Links, Manage Channels, Manage Roles, Ban Members, Kick Members, Moderate Members, and Manage Messages as appropriate. Place its role above the members it needs to moderate and above ticket support and self-roles; grant it access to the status, honeypot, ticket, and community dashboard channels.
4. Enable **Server Members Intent** and **Message Content Intent** on the bot's Developer Portal page. The bot uses these for join welcomes and staff-application replies. The honeypot also requires the standard **Guild Messages** gateway intent.
5. Run `npm install`, then `npm run deploy-commands` to register the moderation commands in the configured server.
6. Run `npm start`.

The `.env` file is ignored by Git. Never share or commit your bot token. If it is exposed, reset it in the Developer Portal immediately.

## Commands

- `/ban`, `/kick`, `/timeout`, `/untimeout`, `/say`, `/giveaway`
- `/purge`
- `/warn`, `/warnings`, `/clearwarnings`

Warnings and warning-management responses are public in the channel where the command is used. Warning cards use a Components V2 layout with the punished user, issuer, and a disabled total-action counter. The counter tracks successful moderation actions per server and is stored alongside warnings in `data/warnings.json`. Back up this file if you need to preserve warning history.

Moderation commands no longer block you based on the target's role compared with your role. Discord still enforces the bot's own role hierarchy and does not let bots ban, kick, or timeout the server owner.

The bot takes a local process lock so a second copy cannot connect using the same project folder. The lock is released on shutdown and stale locks from a crashed process are recovered automatically.
