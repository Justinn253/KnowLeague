import { PermissionFlagsBits, SlashCommandBuilder, type SlashCommandSubcommandBuilder } from 'discord.js';
import { CHAMPION_CATALOGUE_SNAPSHOT_SECTION_OPTIONS, LEAGUE_ACCOUNT_VIEWER_PLATFORM_OPTIONS } from './league-account-viewer.js';

function addSkinIdOption(command: SlashCommandSubcommandBuilder) {
  return command.addIntegerOption((option) => option
    .setName('skin-id')
    .setDescription('The four-digit KnowLeague skin ID.')
    .setMinValue(1000)
    .setMaxValue(9999)
    .setRequired(true));
}

function addCollectionReorderOptions(command: SlashCommandSubcommandBuilder) {
  let configuredCommand = command;
  for (let slot = 1; slot <= 10; slot += 1) {
    configuredCommand = configuredCommand.addIntegerOption((option) => option
      .setName(`slot-${slot}`)
      .setDescription(`Four-digit KnowLeague skin ID for collection slot ${slot}.`)
      .setMinValue(1000)
      .setMaxValue(9999)
      .setRequired(false));
  }
  return configuredCommand;
}

function temporaryVoiceUserCommand(name: string, description: string) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .addUserOption((option) => option
      .setName('user')
      .setDescription('Member to update for this temporary voice channel.')
      .setRequired(true));
}

function temporaryVoiceAllCommand(name: string, description: string) {
  return new SlashCommandBuilder().setName(name).setDescription(description);
}

function addRandodraftPlayerOptions(command: SlashCommandSubcommandBuilder) {
  let configuredCommand = command;
  for (let slot = 1; slot <= 10; slot += 1) {
    configuredCommand = configuredCommand.addUserOption((option) => option
      .setName(`player-${slot}`)
      .setDescription(`Discord player ${slot}; an empty slot before a later player becomes a Wild Card.`)
        .setRequired(false));
  }
  return configuredCommand;
}

function addRandodraftExclusionOptions(command: SlashCommandSubcommandBuilder) {
  let configuredCommand = command;
  for (let slot = 1; slot <= 10; slot += 1) {
    configuredCommand = configuredCommand.addUserOption((option) => option
      .setName(`exclude-${slot}`)
      .setDescription(`Voice-channel member to exclude (${slot}).`)
      .setRequired(false));
  }
  return configuredCommand;
}

function createCollectionsCommand() {
  return new SlashCommandBuilder()
    .setName('collections')
    .setDescription('Browse and manage KnowLeague collections.')
    .addSubcommand((subcommand) => subcommand
      .setName('collection')
      .setDescription('Browse a member\'s claimed collection entries one at a time.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member whose collection to browse. Defaults to you.')
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('catalogue')
      .setDescription('View total and claimed skins, items and runes by rarity across this server.'))
    .addSubcommand((subcommand) => subcommand
      .setName('upkeep-view')
      .setDescription('View your daily Collection upkeep and how long your funds cover it.'))
    .addSubcommand((subcommand) => subcommand
      .setName('upkeep-pay')
      .setDescription('Irreversibly set aside KnowBucks for Collection upkeep, up to 100,000 total.')
      .addIntegerOption((option) => option
        .setName('amount')
        .setDescription('KnowBucks to set aside. Any amount above your remaining allocation cap stays in your balance.')
        .setMinValue(1)
        .setMaxValue(1_000_000_000)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('give')
      .setDescription('Give one claimed collection entry to another server member.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member who should receive the skin.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('skin-id')
        .setDescription('The four-digit KnowLeague skin ID.')
        .setMinValue(1000)
        .setMaxValue(9999)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('spawn')
      .setDescription('Immediately post a collection drop in this channel.')
      .addStringOption((option) => option
        .setName('type')
        .setDescription('Drop type. Defaults to a random skin, item, or rune.')
        .addChoices(
          { name: 'Skin', value: 'skin' },
          { name: 'Item', value: 'item' },
          { name: 'Rune', value: 'rune' },
        )
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('summon')
      .setDescription('Spend 5,000 KnowBucks to summon a skin drop in this channel.'))
    .addSubcommand((subcommand) => subcommand
      .setName('summon-force')
      .setDescription('During your summon cooldown, force a drop for 5,000 KnowBucks with a 50% weekly escalation.'))
    .addSubcommand((subcommand) => subcommand
      .setName('capacity-add')
      .setDescription('Spend 500 KnowBucks per added slot to expand your collection up to 50 slots.')
      .addIntegerOption((option) => option
        .setName('slots')
        .setDescription('Slots to add, up to the 50-slot collection maximum.')
        .setMinValue(1)
        .setMaxValue(50)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('capacity-force-add')
      .setDescription('Add collection slots to a member without a cost.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member who should receive the slots.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('slots')
        .setDescription('Slots to add, up to the 50-slot collection maximum.')
        .setMinValue(1)
        .setMaxValue(50)
        .setRequired(true)))
    .addSubcommand((subcommand) => addSkinIdOption(subcommand
      .setName('steal')
      .setDescription('Spend 3x its sell price to attempt to steal an owned collection entry.')))
    .addSubcommand((subcommand) => addSkinIdOption(subcommand
      .setName('favorite')
      .setDescription('Show one collection entry first.')))
    .addSubcommand((subcommand) => addCollectionReorderOptions(subcommand
      .setName('collection-reorder')
      .setDescription('Set one to ten collection entries as the first slots, in order.')))
    .addSubcommand((subcommand) => addSkinIdOption(subcommand
      .setName('gamble')
      .setDescription('Risk a collection entry for a 25–65% chance to win a skin directly into your collection.')))
    .addSubcommand((subcommand) => subcommand
      .setName('search')
      .setDescription('Preview a catalogue skin; the result cannot be claimed.')
      .addStringOption((option) => option
        .setName('skin-name')
        .setDescription('All or part of a skin name.')
        .setMinLength(1)
        .setMaxLength(150)
        .setRequired(false))
      .addIntegerOption((option) => option
        .setName('skin-id')
        .setDescription('The four-digit KnowLeague ID assigned to a spawned skin.')
        .setMinValue(1000)
        .setMaxValue(9999)
        .setRequired(false)))
    .addSubcommand((subcommand) => addSkinIdOption(subcommand
      .setName('sell')
      .setDescription('Sell one collection entry for KnowBucks.')));
}

function createLeagueCommand() {
  return new SlashCommandBuilder()
    .setName('league')
    .setDescription('Use KnowLeague features from Discord.')
    .addSubcommand((subcommand) => subcommand
      .setName('account')
      .setDescription('Post a League Account Viewer image for a Riot ID.')
      .addStringOption((option) => option
        .setName('riot-id')
        .setDescription('Riot ID in the format GameName#TagLine.')
        .setMinLength(3)
        .setMaxLength(64)
        .setRequired(true))
      .addStringOption((option) => option
        .setName('region')
        .setDescription('League region for this Riot ID.')
        .addChoices(...LEAGUE_ACCOUNT_VIEWER_PLATFORM_OPTIONS.map((platform) => ({
          name: platform.label,
          value: platform.value,
        })))
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('account-link')
      .setDescription('Save your Riot account for /league account-mine.')
      .addStringOption((option) => option
        .setName('riot-id')
        .setDescription('Riot ID in the format GameName#TagLine.')
        .setMinLength(3)
        .setMaxLength(64)
        .setRequired(true))
      .addStringOption((option) => option
        .setName('region')
        .setDescription('League region for this Riot ID.')
        .addChoices(...LEAGUE_ACCOUNT_VIEWER_PLATFORM_OPTIONS.map((platform) => ({
          name: platform.label,
          value: platform.value,
        })))
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('account-mine')
      .setDescription('Post League Account Viewer images for your linked Riot account.'))
    .addSubcommand((subcommand) => subcommand
      .setName('champion')
      .setDescription('Post Champion Catalogue images for a champion.')
      .addStringOption((option) => option
        .setName('champion')
        .setDescription('Champion name, such as Aatrox or Miss Fortune.')
        .setMinLength(2)
        .setMaxLength(64)
        .setRequired(true))
      .addStringOption((option) => option
        .setName('section')
        .setDescription('Champion Catalogue section or all sections to post.')
        .addChoices(...CHAMPION_CATALOGUE_SNAPSHOT_SECTION_OPTIONS.map((section) => ({
          name: section.label,
          value: section.value,
        })))
        .setRequired(true)))
    .addSubcommand((subcommand) => addRandodraftPlayerOptions(subcommand
      .setName('randodraft')
      .setDescription('Draft random champions and Random builds for selected Discord players.')
      .addStringOption((option) => option
        .setName('mode')
        .setDescription('League game mode.')
        .addChoices(
          { name: 'Summoner\'s Rift (SR)', value: 'summoners-rift' },
          { name: 'ARAM', value: 'aram' },
        )
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('teams')
        .setDescription('Create one team or two evenly sized teams.')
        .addChoices(
          { name: 'One team', value: 1 },
          { name: 'Two teams', value: 2 },
        )
        .setRequired(true))))
    .addSubcommand((subcommand) => addRandodraftExclusionOptions(subcommand
      .setName('randodraft-vc')
      .setDescription('Draft members from your current voice channel with Random builds.')
      .addStringOption((option) => option
        .setName('mode')
        .setDescription('League game mode.')
        .addChoices(
          { name: 'Summoner\'s Rift (SR)', value: 'summoners-rift' },
          { name: 'ARAM', value: 'aram' },
        )
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('teams')
        .setDescription('Create one team or two evenly sized teams.')
        .addChoices(
          { name: 'One team', value: 1 },
          { name: 'Two teams', value: 2 },
        )
        .setRequired(true))))
    .addSubcommandGroup((group) => group
      .setName('skindle')
      .setDescription('Play the daily Skindle puzzle.')
      .addSubcommand((subcommand) => subcommand
        .setName('play')
        .setDescription('Play the daily Skindle from KnowLeague.net.'))
      .addSubcommand((subcommand) => subcommand
        .setName('guess')
        .setDescription('Submit one skin guess for today\'s Skindle.')
        .addStringOption((option) => option
          .setName('skin')
          .setDescription('Exact skin name, such as Spirit Blossom Ahri.')
          .setMinLength(2)
          .setMaxLength(150)
          .setRequired(true)))
      .addSubcommand((subcommand) => subcommand
        .setName('status')
        .setDescription('View your private progress in today\'s Skindle.')));
}

const RIFTBOUND_MOCK_SET_CHOICES = [
  { name: 'Origins', value: 'OGN' },
  { name: 'Spiritforged', value: 'SFD' },
  { name: 'Unleashed', value: 'UNL' },
  { name: 'Vendetta', value: 'VEN' },
  { name: 'Radiance', value: 'RAD' },
] as const;

function addRiftboundSetOption(command: SlashCommandSubcommandBuilder) {
  return command.addStringOption((option) => option
    .setName('set')
    .setDescription('Riftbound set.')
    .addChoices(...RIFTBOUND_MOCK_SET_CHOICES)
    .setRequired(true));
}

function createRiftboundCommand() {
  return new SlashCommandBuilder()
    .setName('riftbound')
    .setDescription('Buy and open mock Riftbound products with KnowBucks.')
    .addSubcommand((subcommand) => subcommand
      .setName('shop')
      .setDescription('View this week\'s mock booster pack and box prices.'))
    .addSubcommand((subcommand) => addRiftboundSetOption(subcommand
      .setName('buy')
      .setDescription('Buy unopened mock Riftbound packs or boxes.'))
      .addStringOption((option) => option
        .setName('product')
        .setDescription('Mock sealed product to buy.')
        .addChoices({ name: 'Pack', value: 'pack' }, { name: 'Booster box (24 packs)', value: 'box' })
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('amount')
        .setDescription('How many sealed products to buy.')
        .setMinValue(1)
        .setMaxValue(120)
        .setRequired(true)))
    .addSubcommand((subcommand) => addRiftboundSetOption(subcommand
      .setName('open')
      .setDescription('Open purchased mock packs individually or in bulk.'))
      .addStringOption((option) => option
        .setName('product')
        .setDescription('Open packs or entire 24-pack booster boxes.')
        .addChoices({ name: 'Pack', value: 'pack' }, { name: 'Booster box (24 packs)', value: 'box' })
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('amount')
        .setDescription('How many sealed products to open.')
        .setMinValue(1)
        .setMaxValue(120)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('inventory')
      .setDescription('View unopened mock Riftbound products and open the website inventory.'));
}

export const commandDefinitions = [
  createLeagueCommand(),
  createRiftboundCommand(),
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('See KnowLeague Discord bot commands and usage.'),
  new SlashCommandBuilder()
    .setName('rc')
    .setDescription('Repeat your most recent slash command in this bot session.'),
  new SlashCommandBuilder()
    .setName('link')
    .setDescription('Learn how to link your KnowLeague account.'),
  new SlashCommandBuilder()
    .setName('profile')
    .setDescription('View your linked KnowLeague profile.'),
  new SlashCommandBuilder()
    .setName('event-create')
    .setDescription('Post an event with an ordered reaction signup list.')
    .addStringOption((option) => option
      .setName('event-name')
      .setDescription('Name of your event.')
      .setMaxLength(100)
      .setRequired(true))
    .addStringOption((option) => option
      .setName('event-description')
      .setDescription('Details to show on the event panel.')
      .setMaxLength(1500))
    .addStringOption((option) => option
      .setName('event-date')
      .setDescription('When the event takes place, in your own words. For example, Friday after dinner or TBD.')
      .setMaxLength(160))
    .addStringOption((option) => option
      .setName('priority-roles')
      .setDescription('Role mentions or IDs separated by spaces, or comma-separated role names. Any matching role counts.')
      .setMaxLength(1000)),
  new SlashCommandBuilder()
    .setName('join-placement')
    .setDescription('Find your join position, look up a member, or see who joined at a given number.')
    .addUserOption((option) => option
      .setName('member')
      .setDescription('Current server member to look up. Defaults to you.'))
    .addIntegerOption((option) => option
      .setName('position')
      .setDescription('Join number among current members, starting at 1. Use instead of member.')
      .setMinValue(1)),
  new SlashCommandBuilder()
    .setName('join-placement-list')
    .setDescription('Browse current members in join order with their chat levels and join dates.'),
  new SlashCommandBuilder()
    .setName('dice-roll')
    .setDescription('Roll a number from 1 to an upper limit.')
    .addIntegerOption((option) => option
      .setName('upper-limit')
      .setDescription('Highest number that can be rolled.')
      .setMinValue(2)
      .setMaxValue(1_000_000)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('create-vc')
    .setDescription('Create a temporary voice channel.')
    .addStringOption((option) => option
      .setName('name')
      .setDescription('Name for the temporary voice channel.')
      .setMinLength(1)
      .setMaxLength(100)
      .setRequired(true))
    .addStringOption((option) => option
      .setName('status')
      .setDescription('Optional status shown on the temporary voice channel.')
      .setMinLength(1)
      .setMaxLength(500)
      .setRequired(false))
    .addIntegerOption((option) => option
      .setName('maximum-users')
      .setDescription('Maximum users; use 0 or leave empty for no limit.')
      .setMinValue(0)
      .setMaxValue(99)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('excluded-users')
      .setDescription('Optional @mentions, IDs, or All to deny access.')
      .setMaxLength(4_000)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('included-users')
      .setDescription('Optional @mentions or IDs allowed into a members-only channel.')
      .setMaxLength(4_000)
      .setRequired(false)),
  new SlashCommandBuilder()
    .setName('config-vc')
    .setDescription('Configure the temporary voice channel you own and are in.')
    .addStringOption((option) => option
      .setName('name')
      .setDescription('New name for the temporary voice channel.')
      .setMinLength(1)
      .setMaxLength(100)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('status')
      .setDescription('New status for the temporary voice channel.')
      .setMinLength(1)
      .setMaxLength(500)
      .setRequired(false))
    .addIntegerOption((option) => option
      .setName('maximum-users')
      .setDescription('Maximum users; use 0 for no limit or leave empty to keep it.')
      .setMinValue(0)
      .setMaxValue(99)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('visibility')
      .setDescription('Lock hides the channel; unlock restores its access-list visibility.')
      .addChoices(
        { name: 'Lock', value: 'lock' },
        { name: 'Unlock', value: 'unlock' },
      )
      .setRequired(false))
    .addStringOption((option) => option
      .setName('excluded-users')
      .setDescription('Optional @mentions, IDs, or All to deny access.')
      .setMaxLength(4_000)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('clear-exclusions')
      .setDescription('Optional @mentions, IDs, or All to clear exclusions.')
      .setMaxLength(4_000)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('included-users')
      .setDescription('Optional @mentions or IDs allowed into an access-list channel.')
      .setMaxLength(4_000)
      .setRequired(false))
    .addStringOption((option) => option
      .setName('clear-inclusions')
      .setDescription('Optional @mentions, IDs, or All to clear the access list.')
      .setMaxLength(4_000)
      .setRequired(false)),
  new SlashCommandBuilder()
    .setName('config-vc-save')
    .setDescription('Save the current temporary voice channel settings as your preset.'),
  new SlashCommandBuilder()
    .setName('create-vc-preset')
    .setDescription('Create a temporary voice channel from your saved preset.'),
  temporaryVoiceUserCommand('config-vc-kick', 'Remove a member from this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-ban', 'Exclude and remove a member from this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-mute', 'Mute a member in this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-unmute', 'Unmute a member in this temporary voice channel.'),
  temporaryVoiceAllCommand('config-vc-mute-all', 'Mute every member in this temporary voice channel.'),
  temporaryVoiceAllCommand('config-vc-unmute-all', 'Unmute every member in this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-deafen', 'Deafen a member while they are in this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-undeafen', 'Undeafen a member in this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-undeafon', 'Compatibility alias for /config-vc-undeafen.'),
  temporaryVoiceAllCommand('config-vc-deafen-all', 'Deafen every member while they are in this temporary voice channel.'),
  temporaryVoiceAllCommand('config-vc-undeafen-all', 'Undeafen every member in this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-set-admin', 'Let a member manage this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-remove-admin', 'Remove a member as a temporary voice channel administrator.'),
  temporaryVoiceUserCommand('config-vc-set-priority-speaker', 'Give a member priority speaker in this temporary voice channel.'),
  temporaryVoiceUserCommand('config-vc-unset-priority-speaker', 'Remove a member as a priority speaker in this temporary voice channel.'),
  new SlashCommandBuilder()
    .setName('config-vc-set-autoping')
    .setDescription('Add a user or role ping for preset-created temporary voice channels.')
    .addMentionableOption((option) => option
      .setName('target')
      .setDescription('User or role to ping when this saved configuration creates a channel.')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('message')
      .setDescription('Message to send with the ping.')
      .setMinLength(1)
      .setMaxLength(1_500)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('config-vc-remove-autoping')
    .setDescription('Remove a configured user or role automatic ping.')
    .addMentionableOption((option) => option
      .setName('target')
      .setDescription('User or role used by the configured automatic ping.')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('message')
      .setDescription('Exact message from the configured automatic ping.')
      .setMinLength(1)
      .setMaxLength(1_500)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('anonymize')
    .setDescription('Post a message anonymously.')
    .addStringOption((option) => option
      .setName('message')
      .setDescription('Message to post without your account being shown.')
      .setMinLength(1)
      .setMaxLength(4_000)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('anonymize-report')
    .setDescription('Report an anonymous message to server staff.')
    .addStringOption((option) => option
      .setName('anonymize-id')
      .setDescription('The ANON identifier shown on the anonymous message.')
      .setMinLength(12)
      .setMaxLength(17)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('anonymize-view')
    .setDescription('View the sender of an anonymous message.')
    .addStringOption((option) => option
      .setName('anonymize-id')
      .setDescription('The ANON identifier shown on the anonymous message.')
      .setMinLength(12)
      .setMaxLength(17)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('player')
    .setDescription('Browse your player progression, shared skills, and shop.')
    .addSubcommand((subcommand) => subcommand
      .setName('shop')
      .setDescription('Browse player skills and robbery equipment to buy with KnowBucks.'))
    .addSubcommand((subcommand) => subcommand
      .setName('inventory')
      .setDescription('View a player inventory. More inventory features are coming soon.')
      .addUserOption((option) => option
        .setName('user')
        .setDescription('Player whose inventory to view. Defaults to you.')
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('stats')
      .setDescription('View player levels, XP, KnowBucks, and shared skills.')
      .addUserOption((option) => option
        .setName('user')
        .setDescription('Player whose stats to view. Defaults to you.')
        .setRequired(false))),
  new SlashCommandBuilder()
    .setName('rob')
    .setDescription('Attempt to rob a server member for KnowBucks.')
    .addUserOption((option) => option
      .setName('user')
      .setDescription('Server member to rob.')
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('fish')
    .setDescription('Send fishing expeditions and manage fishing upgrades.')
    .addSubcommand((subcommand) => subcommand
      .setName('help')
      .setDescription('Learn how Discord fishing expeditions and progression work.'))
    .addSubcommand((subcommand) => subcommand
      .setName('expedition-set')
      .setDescription('Send one available crew slot on a fishing expedition.')
      .addStringOption((option) => option
        .setName('biome')
        .setDescription('Fishing biome to visit.')
        .addChoices(
          { name: 'Harbor — free', value: 'harbor' },
          { name: 'Warm Ocean — Sail', value: 'warm-ocean' },
          { name: 'Hydroplant Reservoir — Abiotic Turbine', value: 'hydroplant-reservoir' },
          { name: 'Sunken Sea — Submersible Pod', value: 'sunken-sea' },
          { name: 'Kelp Forest — Magic Conch Navigator', value: 'kelp-forest' },
          { name: 'Crystaline Caverns — Drill Unit', value: 'crystaline-caverns' },
          { name: 'Rallypoint Delta — Radar Scanner', value: 'rallypoint-delta' },
        )
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('length')
        .setDescription('1 = 5s, 2 = 60s, 3 = 10m, 4 = 1h. Longer trips return more fish.')
        .addChoices(
          { name: 'Length 1 — level 0 · 5 seconds · 1 fish roll', value: 1 },
          { name: 'Length 2 — level 10 · 60 seconds · 12 fish rolls', value: 2 },
          { name: 'Length 3 — level 20 · 10 minutes · 120 fish rolls', value: 3 },
          { name: 'Length 4 — level 30 · 1 hour · 720 fish rolls', value: 4 },
        )
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('crew')
        .setDescription('Unlocked crew slot to use. Defaults to the first available slot.')
        .setMinValue(1)
        .setMaxValue(3)
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('expedition-progress')
      .setDescription('View active expeditions and your latest completed trip.'))
    .addSubcommand((subcommand) => subcommand
      .setName('toggle-pings')
      .setDescription('Enable or disable Fishing expedition pings from KnowLeague.')
      .addBooleanOption((option) => option
        .setName('enabled')
        .setDescription('Whether KnowLeague may ping you for Fishing updates.')
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('shop')
      .setDescription('Browse fishing upgrades and spend KnowBucks.'))
    .addSubcommand((subcommand) => subcommand
      .setName('inventory')
      .setDescription('View owned upgrades and equip rods or bait.')
      .addUserOption((option) => option.setName('user').setDescription('Member whose inventory to view. Defaults to you.').setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('simulate')
      .setDescription('Role-gated read-only Fishing expedition samples.')
      .addStringOption((option) => option.setName('biome').setDescription('Fishing biome to sample.').addChoices(
        { name: 'Harbor', value: 'harbor' }, { name: 'Warm Ocean', value: 'warm-ocean' }, { name: 'Hydroplant Reservoir', value: 'hydroplant-reservoir' }, { name: 'Sunken Sea', value: 'sunken-sea' }, { name: 'Kelp Forest', value: 'kelp-forest' }, { name: 'Crystaline Caverns', value: 'crystaline-caverns' }, { name: 'Rallypoint Delta', value: 'rallypoint-delta' },
      ).setRequired(true))
      .addIntegerOption((option) => option.setName('length').setDescription('Expedition length tier.').addChoices({ name: '1', value: 1 }, { name: '2', value: 2 }, { name: '3', value: 3 }, { name: '4', value: 4 }).setRequired(true))
      .addIntegerOption((option) => option.setName('x').setDescription('Number of samples, 1–500.').setMinValue(1).setMaxValue(500).setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('catalogue')
      .setDescription('Browse the fishing field guide by biome.'))
    .addSubcommand((subcommand) => subcommand
      .setName('event-help')
      .setDescription('See the active fishing event, its catches, crates, and title.'))
    .addSubcommand((subcommand) => subcommand
      .setName('event-catalogue')
      .setDescription('View your active fishing event fish and title discoveries.')),
  new SlashCommandBuilder()
    .setName('mining')
    .setDescription('Mine resources, craft upgrades, and build your fossil collection.')
    .addSubcommandGroup((group) => group
      .setName('expedition')
      .setDescription('Start, inspect, or recall your minecart expedition.')
      .addSubcommand((subcommand) => subcommand
        .setName('set')
        .setDescription('Start descending to a tool-gated mining depth.')
        .addIntegerOption((option) => option
          .setName('depth')
          .setDescription('Mining depth to explore.')
          .addChoices(
            { name: 'Depth 1 — Shallow Quarry', value: 1 },
            { name: 'Depth 2 — Copper Veins', value: 2 },
            { name: 'Depth 3 — Iron Delve', value: 3 },
            { name: 'Depth 4 — Silverworks', value: 4 },
            { name: 'Depth 5 — Gilded Depths', value: 5 },
            { name: 'Depth 6 — Cobalt Hollow', value: 6 },
            { name: 'Depth 7 — Adamant Abyss', value: 7 },
          )
          .setRequired(true)))
      .addSubcommand((subcommand) => subcommand
        .setName('view')
        .setDescription('View your current minecart phase and stored cargo.'))
      .addSubcommand((subcommand) => subcommand
        .setName('return')
        .setDescription('Stop mining and start the minecart ascent.')))
    .addSubcommand((subcommand) => subcommand
      .setName('shop')
      .setDescription('Browse and craft permanent mining upgrades.'))
    .addSubcommand((subcommand) => subcommand
      .setName('inventory')
      .setDescription('View ores, gems, fossils, and mining equipment.')
      .addUserOption((option) => option.setName('user').setDescription('Member whose inventory to view. Defaults to you.').setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('simulate')
      .setDescription('Role-gated read-only full-cart Mining samples.')
      .addIntegerOption((option) => option.setName('depth').setDescription('Mining depth to sample.').setMinValue(1).setMaxValue(7).setRequired(true))
      .addIntegerOption((option) => option.setName('x').setDescription('Number of samples, 1–500.').setMinValue(1).setMaxValue(500).setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('catalogue')
      .setDescription('Browse Mining discoveries by depth.'))
    .addSubcommand((subcommand) => subcommand
      .setName('sell')
      .setDescription('Sell a processor-ready ore or gem for KnowBucks.')
      .addStringOption((option) => option
        .setName('resource')
        .setDescription('Ore or gem to sell, such as Copper, Ruby, or Moissanite.')
        .setMinLength(2)
        .setMaxLength(50)
        .setRequired(true))
      .addStringOption((option) => option
        .setName('amount')
        .setDescription('A positive whole number or all.')
        .setMinLength(1)
        .setMaxLength(12)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('help')
      .setDescription('Learn how mining expeditions and progression work.')),
  new SlashCommandBuilder()
    .setName('woodcutting')
    .setDescription('Hire lumberjacks, assign axes, and claim continuous Woodcutting rewards.')
    .addSubcommand((subcommand) => subcommand
      .setName('claim')
      .setDescription('Claim all Woodcutting rewards earned since your last claim.'))
    .addSubcommand((subcommand) => subcommand
      .setName('hire')
      .setDescription('Hire your next lumberjack. The first hire includes a Quartz Axe.'))
    .addSubcommand((subcommand) => subcommand
      .setName('craft-axe')
      .setDescription('Craft one axe or saw for a lumberjack.')
      .addIntegerOption((option) => option
        .setName('tier')
        .setDescription('Axe tier to craft.')
        .addChoices(
          { name: 'Tier 1 — Quartz Axe', value: 1 }, { name: 'Tier 2 — Copper Axe', value: 2 }, { name: 'Tier 3 — Iron Axe', value: 3 },
          { name: 'Tier 4 — Silver Axe', value: 4 }, { name: 'Tier 5 — Platinum Saw', value: 5 }, { name: 'Tier 6 — Cobalt Saw', value: 6 }, { name: 'Tier 7 — Titanium Chainsaw', value: 7 },
        )
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('buy-saplings')
      .setDescription('Buy an unlocked Woodcutting sapling type.')
      .addIntegerOption((option) => option
        .setName('type')
        .setDescription('Type of sapling to buy.')
        .addChoices(
          { name: 'Oak Sapling — Tier 1', value: 1 },
          { name: 'Willow Sapling — Tier 2', value: 2 },
          { name: 'Cherry Blossom Sapling — Tier 3', value: 3 },
          { name: 'Baobob Sapling — Tier 4', value: 4 },
          { name: 'Redwood Sapling — Tier 5', value: 5 },
          { name: 'Rainbow Eucalyptus Sapling — Tier 6', value: 6 },
          { name: 'Dragons Blood Sapling — Tier 7', value: 7 },
        )
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('quantity')
        .setDescription('How many to buy, up to 1,000,000 for this sapling type.')
        .setMinValue(1)
        .setMaxValue(1_000_000)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('assign')
      .setDescription('Assign an available axe and sapling tier to a lumberjack.')
      .addIntegerOption((option) => option.setName('worker').setDescription('Purchased lumberjack number.').setMinValue(1).setMaxValue(10).setRequired(true))
      .addIntegerOption((option) => option.setName('axe-tier').setDescription('Tier of an available axe.').setMinValue(1).setMaxValue(7).setRequired(true))
      .addIntegerOption((option) => option.setName('sapling-tier').setDescription('Tier of saplings to chop.').setMinValue(1).setMaxValue(7).setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('assign-auto')
      .setDescription('Assign the highest owned axes to the highest stocked eligible saplings.'))
    .addSubcommand((subcommand) => subcommand
      .setName('craft-upgrade')
      .setDescription('Craft one lodging, sharpening-station, or meal upgrade.')
      .addStringOption((option) => option
        .setName('upgrade')
        .setDescription('Woodcutting upgrade to craft.')
        .addChoices(
          { name: 'Lodging: Windows', value: 'lodging-windows' }, { name: 'Lodging: Beds', value: 'lodging-beds' }, { name: 'Lodging: Appliances', value: 'lodging-appliances' }, { name: 'Lodging: Internet', value: 'lodging-internet' }, { name: 'Lodging: Decorations', value: 'lodging-decorations' },
          { name: 'Sharpening Station I', value: 'sharpening-1' }, { name: 'Sharpening Station II', value: 'sharpening-2' }, { name: 'Sharpening Station III', value: 'sharpening-3' }, { name: 'Sharpening Station IV', value: 'sharpening-4' }, { name: 'Sharpening Station V', value: 'sharpening-5' }, { name: 'Sharpening Station VI', value: 'sharpening-6' }, { name: 'Sharpening Station VII', value: 'sharpening-7' },
          { name: 'Woodland Chowder', value: 'meal-woodland-chowder' }, { name: "Lumberjack's Stew", value: 'meal-lumberjacks-stew' }, { name: "Sap-Saver's Stew", value: 'meal-sap-savers-stew' }, { name: "Tracker's Stew", value: 'meal-trackers-stew' }, { name: 'Bountiful Stew', value: 'meal-bountiful-stew' },
        )
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('shop')
      .setDescription('Browse Woodcutting workers, axes, saplings, and upgrades.'))
    .addSubcommand((subcommand) => subcommand
      .setName('inventory')
      .setDescription('View your Woodcutting equipment, supplies, and assigned workers.'))
    .addSubcommand((subcommand) => subcommand
      .setName('catalogue')
      .setDescription('Browse discovered Woodcutting wood, critters, and amber.'))
    .addSubcommand((subcommand) => subcommand
      .setName('help')
      .setDescription('Learn how continuous Woodcutting progression works.')),
  createCollectionsCommand(),
  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Show the server chat XP leaderboard.')
    .addIntegerOption((option) => option
      .setName('count')
      .setDescription('Number of members to show, from 1 to 25. Defaults to 10.')
      .setMinValue(1)
      .setMaxValue(25)
      .setRequired(false)),
  new SlashCommandBuilder()
    .setName('invite')
    .setDescription('View the server invite leaderboard.')
    .addSubcommand((subcommand) => subcommand
      .setName('leaderboard')
      .setDescription('Show the top ten inviters, or one member\'s invite count.')
      .addUserOption((option) => option
        .setName('user')
        .setDescription('Member whose invite count to show. Defaults to the top ten.')
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('set-invite-count')
      .setDescription('Set a member\'s current invite total. Administrator only.')
      .addUserOption((option) => option
        .setName('user')
        .setDescription('Member whose invite total should be set.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('count')
        .setDescription('Current total invite count, from 0 to 1,000,000.')
        .setMinValue(0)
        .setMaxValue(1_000_000)
        .setRequired(true))),
  new SlashCommandBuilder()
    .setName('knowbucks')
    .setDescription('View, wager, or manage KnowBucks.')
    .addSubcommand((subcommand) => subcommand
      .setName('balance')
      .setDescription('View your KnowBucks balance or another member\'s balance.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member whose KnowBucks balance to view. Defaults to you.')
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('coinflip')
      .setDescription('Wager KnowBucks on a 50/50 coinflip. A win returns double your wager.')
      .addIntegerOption((option) => option
        .setName('amount')
        .setDescription('KnowBucks to wager, from 1 to 1,000,000,000.')
        .setMinValue(1)
        .setMaxValue(1_000_000_000)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('leaderboard')
      .setDescription('Show the server KnowBucks leaderboard.')
      .addIntegerOption((option) => option
        .setName('count')
        .setDescription('Number of members to show, from 1 to 25. Defaults to 10.')
        .setMinValue(1)
        .setMaxValue(25)
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('add')
      .setDescription('Give KnowBucks to a server member.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member who should receive KnowBucks.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('amount')
        .setDescription('KnowBucks to give, from 1 to 1,000,000,000.')
        .setMinValue(1)
        .setMaxValue(1_000_000_000)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('remove')
      .setDescription('Remove KnowBucks from a server member.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member whose KnowBucks should be removed.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('amount')
        .setDescription('KnowBucks to remove, from 1 to 1,000,000,000.')
        .setMinValue(1)
        .setMaxValue(1_000_000_000)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('set')
      .setDescription('Set a server member\'s KnowBucks balance.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member whose KnowBucks balance should be set.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('amount')
        .setDescription('KnowBucks balance to set, from 0 to 1,000,000,000.')
        .setMinValue(0)
        .setMaxValue(1_000_000_000)
        .setRequired(true))),
  new SlashCommandBuilder()
    .setName('snipe')
    .setDescription('Spend 1,000 KnowBucks to reveal this channel\'s latest cached deleted message.'),
  new SlashCommandBuilder()
    .setName('steal-emoji')
    .setDescription('Import external custom emoji used in a message from this server.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) => option
      .setName('message-id')
      .setDescription('Message ID in this channel, or a copied message link from this server.')
      .setMinLength(17)
      .setMaxLength(200)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('steal-sticker')
    .setDescription('Import external stickers used in a message from this server.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) => option
      .setName('message-id')
      .setDescription('Message ID in this channel, or a copied message link from this server.')
      .setMinLength(17)
      .setMaxLength(200)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('xp')
    .setDescription('Manage Discord chat leveling XP.')
    .addSubcommand((subcommand) => subcommand
      .setName('add')
      .setDescription('Give a server member chat XP.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member who should receive XP.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('amount')
        .setDescription('XP to give, from 1 to 1,000,000.')
        .setMinValue(1)
        .setMaxValue(1_000_000)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('set-level')
      .setDescription('Set a server member to a specific chat level.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member whose level should be set.')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('level')
        .setDescription('Level to set, from 1 to 10,000.')
        .setMinValue(1)
        .setMaxValue(10_000)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('view')
      .setDescription('View a member\'s chat leveling progress.')
      .addUserOption((option) => option
        .setName('member')
        .setDescription('Member whose progress to view. Defaults to you.')
        .setRequired(false))),
];

export function serializedCommandDefinitions() {
  return commandDefinitions.map((command) => command.toJSON());
}
