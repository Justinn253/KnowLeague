# KnowLeague Discord Bot Guide

## Scope
- This is the standalone, single-guild Discord companion for the root KnowLeague web app.
- It is a long-running Node.js process. Do not move gateway handling into Next.js API routes.
- Chat leveling uses `GatewayIntentBits.GuildMessages` to observe message events. Message Content is deliberately enabled for the authorized `/snipe`, `/steal-emoji`, `/steal-sticker`, confirmed DISBOARD-bump, and configured message-log features: retain general message text only in the bounded in-memory snipe cache (plus metadata and URLs for up to three attachments). Staff-configured edit/delete logs may use cached human messages from the prior hour; never persist general message text or reuse it for unrelated features. Guild Members supports collection cleanup, member-lifecycle panels, the daily member and booster counter, and cached join placements. Lifecycle storage is limited to a member identifier/name snapshot, join attribution/date, roles at departure, chat level, and last observed message ID/channel/timestamp; never persist message text. Guild Invites is used only to compare invite use counts. Presence remains disabled.
- Keep every command guild-scoped and ignore events outside `DISCORD_GUILD_ID`.

## Data and identity
- The bot reuses the website's existing `profile_private_details.discord_user_id` association. Never create an alternate linking table or persist a Discord token.
- Bot reads and writes through a server-only Supabase service-role client. Never import bot modules into a browser component or expose its environment variables in a `NEXT_PUBLIC_*` value.
- Prefer the web app's existing public/profile semantics; avoid exposing private profile or multiplayer data in a public Discord reply. Default command replies to ephemeral.
- The optional General commands channels apply only to `/help`, `/rc`, `/link`, `/profile`, `/xp`, `/leaderboard`, `/event-create`, `/join-placement`, `/join-placement-list`, `/invite leaderboard`, `/knowbucks`, `/player`, and `/rob`. `/snipe` and administrator-only commands remain available in every readable channel; Fishing, Collections, and `/league` are feature-scoped. Every command-channel denial must be ephemeral and should direct members to the configured channel when the scope is restricted.

## Level rewards
- Register new level reward tracks in `src/level-rewards.ts` and use `syncLevelRewardRoles` for grants and manual changes. Keep only the highest unlocked tier per track, including every role at that level. Preserve roles still earned on other tracks.

## Commands and deployment
- Keep command definitions in `src/commands.ts`, then register them explicitly with `npm run discord:commands:register`.
- The bot must ignore every interaction outside `DISCORD_GUILD_ID`, even if its Discord application is invited elsewhere.
- Build its image from the repository root using `discord-bot/Dockerfile`; its dependency lock is the root `package-lock.json`.
- Run `npm run discord:check` after bot changes, and `npm run check` for changes that also alter shared website behavior.
