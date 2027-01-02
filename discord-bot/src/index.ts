import { Client, Events, GatewayIntentBits, MessageFlags, Partials } from 'discord.js';
import { loadBotConfig } from './config.js';
import { handleButtonInteraction, handleChatInputCommand, isDiscordAdministrativeCommand, isDiscordHiddenCommand } from './interactions.js';
import { closeLeagueAccountViewerBrowser } from './league-account-viewer.js';
import {
  awardMessageXp,
  handleDiscordVoiceStateUpdate,
  maybeSyncDiscordLeaderboardRoleOnMessage,
  reconcileDiscordVoiceXpSessions,
  resetBannedMemberXp,
  syncDiscordGuildRoles,
  syncDiscordGuildTextChannels,
  syncDiscordGuildVoiceChannels,
  syncDiscordLeaderboardRole,
} from './leveling.js';
import { forgetDiscordTemporaryVoiceChannel, handleDiscordTemporaryVoiceStateUpdate, reconcileDiscordTemporaryVoiceChannels } from './temporary-voice-channels.js';
import { attemptSkinClaimDropFromMessage, clearSkinCollection, handleSkinClaimReaction, startDiscordSkinClaimScheduler, startDiscordSkinCollectionUpkeepScheduler } from './skin-claims.js';
import { startDiscordFishingScheduler } from './fishing.js';
import { startMiningWebsitePanelDeliveryScheduler } from './mining-website-panels.js';
import { startDiscordMiningTopRoleScheduler } from './mining.js';
import { startDiscordSkindleShareScheduler } from './skindle-shares.js';
import { forgetEventChannel, forgetEventMessages, handleEventReaction, startEventPanels } from './event-signups.js';
import { invalidateMemberSnapshot } from './guild-members.js';
import { startMemberCounter } from './member-counter.js';
import { reconcileStackedRewards } from './level-rewards.js';
import { handleDisboardBump, restoreDisboardBumpReminder, startDisboardBumpReconciliation, stopDisboardBumpReminder } from './disboard.js';
import { rememberDiscordMemberBan } from './audit-log-reasons.js';
import { completeDiscordMemberJoin, handleDiscordMemberLeave, postDiscordMemberLeaveFailure, rememberDiscordInviteCreation, rememberDiscordInviteDeletion, refreshDiscordInviteCache, resolveDiscordJoinSource, startDiscordMemberJoinAnnouncements, trackDiscordMemberLastMessage, trackDiscordSingleUseInvite } from './member-lifecycle.js';
import { logDiscordBulkMessageDeletion, logDiscordMessageDeletion, logDiscordMessageEdit } from './message-logs.js';
import { maybeAwardMessageKnowBucks } from './message-rewards.js';
import { writeDiscordMinigameTierReferences } from './minigame-tier-references.js';
import { trackDeletedSnipeMessage, trackSnipeMessage } from './snipe.js';

if (process.env.NODE_ENV !== 'production') {
  try {
    const outputPaths = await writeDiscordMinigameTierReferences();
    console.info(`Updated local Discord minigame tier references:\n${outputPaths.map((path) => `- ${path}`).join('\n')}`);
  } catch (error) {
    console.error('Discord minigame tier reference generation failed.', error);
  }
}

const config = loadBotConfig();
const client = new Client({ intents: [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  // Tracks invite creation and deletion so member joins can be attributed to
  // the invite whose use count increased.
  GatewayIntentBits.GuildInvites,
  GatewayIntentBits.GuildMessageReactions,
  GatewayIntentBits.GuildModeration,
  // Required only to release claimed skins when a member leaves or is kicked.
  // This is the collection lifecycle contract; no member profiles are stored.
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildVoiceStates,
  // Required for the deliberately narrow snipe, external-expression import, and
  // DISBOARD confirmation flows. See discord-bot/AGENTS.md for retention.
  GatewayIntentBits.MessageContent,
], partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User] });
let stopMemberCounter: (() => void) | undefined;
let voiceXpInitialReconciliation: Promise<void> = Promise.resolve();

async function replyWithFailure(interaction: Parameters<typeof handleChatInputCommand>[0] | Parameters<typeof handleButtonInteraction>[0]) {
  const message = 'KnowLeague could not complete that request. Please try again shortly.';
  const ephemeral = !interaction.isChatInputCommand()
    || isDiscordAdministrativeCommand(interaction.commandName, interaction.options.getSubcommand(false))
    || isDiscordHiddenCommand(interaction.commandName, interaction.options.getSubcommand(false));
  if (interaction.deferred) {
    await interaction.editReply({ content: message });
    return;
  }
  if (interaction.replied) {
    await interaction.followUp({ content: message, ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}) });
    return;
  }

  await interaction.reply({ content: message, ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}) });
}

async function shutdown(signal: NodeJS.Signals) {
  console.info(`Received ${signal}; disconnecting KnowLeague Discord bot.`);
  stopDisboardBumpReminder();
  stopMemberCounter?.();
  client.destroy();
  await closeLeagueAccountViewerBrowser();
}

client.once(Events.ClientReady, (readyClient) => {
  if (!readyClient.guilds.cache.has(config.guildId)) {
    console.error(`KnowLeague bot is not a member of configured guild ${config.guildId}.`);
    readyClient.destroy();
    process.exitCode = 1;
    return;
  }

  console.info(`KnowLeague Discord bot connected as ${readyClient.user.tag} for guild ${config.guildId}.`);
  const guild = readyClient.guilds.cache.get(config.guildId)!;
  // Completion reconciliation does not depend on the role/channel metadata
  // sync. Start it immediately so a transient sync failure cannot leave an
  // otherwise valid expedition active past its completion time.
  startEventPanels(config, guild);
  stopMemberCounter = startMemberCounter(config, guild);
  startDiscordSkinClaimScheduler(config, guild);
  startDiscordSkinCollectionUpkeepScheduler(config);
  startDiscordFishingScheduler(config, guild);
  startDiscordMiningTopRoleScheduler(config, guild);
  startMiningWebsitePanelDeliveryScheduler(config, guild);
  startDiscordSkindleShareScheduler(config, guild);
  void reconcileStackedRewards(config, guild)
    .catch((error: unknown) => console.error('Discord reward tier reconciliation failed.', error));
  void restoreDisboardBumpReminder(config, guild)
    .catch((error: unknown) => console.error('DISBOARD bump reminder restoration failed.', error))
    .finally(() => startDisboardBumpReconciliation(config, guild));
  void refreshDiscordInviteCache(config, guild)
    .catch((error: unknown) => console.error('Discord invite cache initialization failed.', error));
  void syncDiscordGuildRoles(config, guild)
    .then(() => Promise.all([
      syncDiscordGuildTextChannels(config, guild),
      syncDiscordGuildVoiceChannels(config, guild),
    ]))
    .then(() => syncDiscordLeaderboardRole(config, guild))
    .catch((error: unknown) => console.error('Discord role synchronization failed.', error));
  void reconcileDiscordTemporaryVoiceChannels(config, guild)
    .catch((error: unknown) => console.error('Discord temporary voice-channel reconciliation failed.', error));
  voiceXpInitialReconciliation = reconcileDiscordVoiceXpSessions(config, guild)
    .catch((error: unknown) => console.error('Discord voice XP session reconciliation failed.', error));
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.guildId !== config.guildId || (!interaction.isChatInputCommand() && !interaction.isButton())) {
    return;
  }

  try {
    if (interaction.isChatInputCommand()) {
      await handleChatInputCommand(interaction, config);
    } else {
      await handleButtonInteraction(interaction, config);
    }
  } catch (error) {
    console.error('Discord command failed.', error);
    try {
      await replyWithFailure(interaction);
    } catch (replyError) {
      console.error('Discord command failure reply could not be sent.', replyError);
    }
  }
});

client.on(Events.MessageCreate, (message) => {
  if (!message.inGuild() || message.guildId !== config.guildId) {
    return;
  }

  trackSnipeMessage(config, message);

  void trackDiscordMemberLastMessage(config, message)
    .catch((error: unknown) => console.error('Discord member last-message tracking failed.', error));

  void awardMessageXp(config, message)
    .catch((error: unknown) => console.error('Discord chat leveling failed.', error));

  void maybeAwardMessageKnowBucks(config, message)
    .catch((error: unknown) => console.error('Discord message KnowBucks reward failed.', error));

  void handleDisboardBump(config, message)
    .catch((error: unknown) => console.error('DISBOARD bump processing failed.', error));

  void attemptSkinClaimDropFromMessage(config, message)
    .catch((error: unknown) => console.error('Discord skin-claim message trigger failed.', error));

  if (message.inGuild() && message.guildId === config.guildId && !message.author.bot && !message.system) {
    void maybeSyncDiscordLeaderboardRoleOnMessage(config, message.guild!)
      .catch((error: unknown) => console.error('Discord leaderboard role synchronization failed.', error));
  }
});

client.on(Events.MessageDelete, (message) => {
  if (message.guildId !== config.guildId) {
    return;
  }
  const guild = client.guilds.cache.get(config.guildId);
  if (guild) {
    void logDiscordMessageDeletion(config, guild, message.id)
      .catch((error: unknown) => console.error('Discord deleted-message logging failed.', error));
  }
  trackDeletedSnipeMessage(config, message.id);
  void forgetEventMessages(config, message.guildId, [message.id])
    .catch((error) => console.error('Event cleanup failed.', error));
});

client.on(Events.MessageUpdate, (_, message) => {
  if (!message.inGuild() || message.guildId !== config.guildId) {
    return;
  }
  void (message.partial ? message.fetch().catch(() => null) : Promise.resolve(message))
    .then((updatedMessage) => {
      if (!updatedMessage || !updatedMessage.inGuild() || updatedMessage.guildId !== config.guildId) return;
      void logDiscordMessageEdit(config, updatedMessage)
        .catch((error: unknown) => console.error('Discord edited-message logging failed.', error));
      trackSnipeMessage(config, updatedMessage);
      return handleDisboardBump(config, updatedMessage);
    })
    .catch((error: unknown) => console.error('DISBOARD bump update processing failed.', error));
});

client.on(Events.MessageBulkDelete, (messages) => {
  const deletedMessages = [...messages.values()].sort((first, second) => first.createdTimestamp - second.createdTimestamp);
  const guild = client.guilds.cache.get(config.guildId);
  if (guild) {
    const ids = deletedMessages.filter((message) => message.guildId === config.guildId).map((message) => message.id);
    void forgetEventMessages(config, guild.id, ids)
      .catch((error) => console.error('Bulk event cleanup failed.', error));
    void logDiscordBulkMessageDeletion(config, guild, ids)
      .catch((error: unknown) => console.error('Discord bulk-message logging failed.', error));
  }
  for (const message of deletedMessages) {
    if (message.guildId !== config.guildId) continue;
    trackDeletedSnipeMessage(config, message.id);
  }
});

client.on(Events.MessageReactionAdd, (reaction, user, { burst }) => {
  if (reaction.message.guildId !== config.guildId || user.bot) return;
  void handleEventReaction(config, { action: 'add', reaction, user, burst })
    .then((handled) => handled ? undefined : handleSkinClaimReaction(config, reaction, user))
    .catch((error: unknown) => console.error('Discord reaction processing failed.', error));
});

client.on(Events.MessageReactionRemove, (reaction, user, { burst }) => {
  void handleEventReaction(config, { action: 'remove', reaction, user, burst })
    .catch((error) => console.error('Event reaction removal failed.', error));
});

client.on(Events.MessageReactionRemoveEmoji, (reaction) => {
  void handleEventReaction(config, { action: 'clearEmoji', reaction })
    .catch((error) => console.error('Event emoji removal failed.', error));
});

client.on(Events.MessageReactionRemoveAll, (message) => {
  void handleEventReaction(config, { action: 'clear', message })
    .catch((error) => console.error('Event reaction reset failed.', error));
});

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  if (newState.guild.id !== config.guildId) {
    return;
  }
  void voiceXpInitialReconciliation
    .then(() => Promise.all([
      handleDiscordVoiceStateUpdate(config, oldState, newState),
      handleDiscordTemporaryVoiceStateUpdate(config, oldState, newState),
    ]))
    .catch((error: unknown) => console.error('Discord voice-state handling failed.', error));
});

client.on(Events.GuildBanAdd, (ban) => {
  if (ban.guild.id !== config.guildId) {
    return;
  }

  rememberDiscordMemberBan(ban.guild.id, ban.user.id);
  void resetBannedMemberXp(config, ban.user.id)
    .catch((error: unknown) => console.error('Discord ban XP reset failed.', error));
  void clearSkinCollection(config, ban.user.id)
    .catch((error: unknown) => console.error('Discord ban collection cleanup failed.', error));
});

client.on(Events.GuildMemberRemove, (member) => {
  if (member.guild.id !== config.guildId) {
    return;
  }

  invalidateMemberSnapshot(member.guild);
  void clearSkinCollection(config, member.id)
    .catch((error: unknown) => console.error('Discord member collection cleanup failed.', error));
  void handleDiscordMemberLeave(config, member)
    .catch(async (error: unknown) => {
      console.error('Discord member leave processing failed.', error);
      try {
        const posted = await postDiscordMemberLeaveFailure(config, member);
        if (!posted) console.warn('Discord member leave fallback could not be posted because no usable leave channel is configured.');
      } catch (fallbackError) {
        console.error('Discord member leave fallback failed.', fallbackError);
      }
    });
});

client.on(Events.GuildMemberAdd, (member) => {
  if (member.guild.id !== config.guildId) return;
  invalidateMemberSnapshot(member.guild);
  const sourceResolution = resolveDiscordJoinSource(config, member);
  void (async () => {
    let announcements = null;
    try {
      announcements = await startDiscordMemberJoinAnnouncements(config, member);
    } catch (error) {
      // Announcements are intentionally independent from attribution. A
      // temporarily unavailable destination must not stop the join record or
      // make later members wait behind this join's invite comparison.
      console.error('Discord immediate join announcement failed.', error);
    }
    const source = await sourceResolution;
    await completeDiscordMemberJoin(config, member, source, announcements);
  })()
    .catch((error: unknown) => console.error('Discord member join processing failed.', error));
});

client.on(Events.GuildMemberUpdate, (previous, member) => {
  if (member.guild.id !== config.guildId) return;
  if (previous.premiumSinceTimestamp !== member.premiumSinceTimestamp) invalidateMemberSnapshot(member.guild);
});

client.on(Events.InviteCreate, (invite) => {
  if (invite.guild?.id !== config.guildId) return;
  void rememberDiscordInviteCreation(config, invite)
    .then(() => trackDiscordSingleUseInvite(config, invite))
    .catch((error: unknown) => console.error('Discord invite-create tracking failed.', error));
});

client.on(Events.InviteDelete, (invite) => {
  if (invite.guild?.id !== config.guildId) return;
  void rememberDiscordInviteDeletion(config, invite)
    .catch((error: unknown) => console.error('Discord invite-delete tracking failed.', error));
});

function syncGuildRolesOnChange(guildId: string) {
  if (guildId !== config.guildId) {
    return;
  }

  const guild = client.guilds.cache.get(guildId);
  if (guild) {
    void syncDiscordGuildRoles(config, guild)
      .catch((error: unknown) => console.error('Discord role synchronization failed.', error));
  }
}

function syncGuildChannelsOnChange(guildId: string) {
  if (guildId !== config.guildId) {
    return;
  }
  const guild = client.guilds.cache.get(guildId);
  if (guild) {
    void Promise.all([
      syncDiscordGuildTextChannels(config, guild),
      syncDiscordGuildVoiceChannels(config, guild),
    ])
      .catch((error: unknown) => console.error('Discord channel synchronization failed.', error));
  }
}

client.on(Events.GuildRoleCreate, (role) => syncGuildRolesOnChange(role.guild.id));
client.on(Events.GuildRoleUpdate, (_, role) => syncGuildRolesOnChange(role.guild.id));
client.on(Events.GuildRoleDelete, (role) => syncGuildRolesOnChange(role.guild.id));
client.on(Events.ChannelCreate, (channel) => {
  if ('guild' in channel) syncGuildChannelsOnChange(channel.guild.id);
});
client.on(Events.ChannelUpdate, (_, channel) => {
  if ('guild' in channel) syncGuildChannelsOnChange(channel.guild.id);
});
client.on(Events.ChannelDelete, (channel) => {
  if (!('guild' in channel)) return;
  syncGuildChannelsOnChange(channel.guild.id);
  void forgetEventChannel(config, channel.guild.id, channel.id)
    .catch((error) => console.error('Event channel cleanup failed.', error));
  void forgetDiscordTemporaryVoiceChannel(config, channel.id)
    .catch((error: unknown) => console.error('Discord temporary voice-channel cleanup failed.', error));
});

client.on(Events.Error, (error) => {
  console.error('Discord client error.', error);
});

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

void client.login(config.token);
