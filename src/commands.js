const path = require('node:path');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SlashCommandBuilder,
  MessageFlags,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  PermissionFlagsBits,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder
} = require('discord.js');
const config = require('./config');
const moderationStore = require('./moderation-store');
const footerBannerPath = path.join(__dirname, '..', 'assets', 'fade-interactive-footer.png');

const commands = [
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a member from this server.')
    .addUserOption((option) => option.setName('user').setDescription('Member to ban').setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for the ban').setMaxLength(400).setRequired(false))
    .addIntegerOption((option) => option.setName('delete_message_days').setDescription('Delete this many days of messages (0-7)').setMinValue(0).setMaxValue(7).setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Remove a member from this server.')
    .addUserOption((option) => option.setName('user').setDescription('Member to kick').setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for the kick').setMaxLength(400).setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),
  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Temporarily prevent a member from interacting.')
    .addUserOption((option) => option.setName('user').setDescription('Member to timeout').setRequired(true))
    .addIntegerOption((option) => option.setName('duration_minutes').setDescription('Timeout duration in minutes (1-40320)').setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for the timeout').setMaxLength(400).setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription('Remove a member timeout.')
    .addUserOption((option) => option.setName('user').setDescription('Member to untimeout').setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for removing the timeout').setMaxLength(400).setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Delete up to 100 recent messages in this channel.')
    .addIntegerOption((option) => option.setName('amount').setDescription('Number of messages to delete (1-100)').setMinValue(1).setMaxValue(100).setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Issue and record a warning for a member.')
    .addUserOption((option) => option.setName('user').setDescription('Member to warn').setRequired(true))
    .addStringOption((option) => option.setName('reason').setDescription('Reason for the warning').setMaxLength(400).setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('View a member’s recent warnings.')
    .addUserOption((option) => option.setName('user').setDescription('Member whose warnings to view').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder()
    .setName('clearwarnings')
    .setDescription('Clear all recorded warnings for a member.')
    .addUserOption((option) => option.setName('user').setDescription('Member whose warnings to clear').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder()
    .setName('say')
    .setDescription('Send a normal text message as the bot (management only).')
    .addStringOption((option) => option
      .setName('message')
      .setDescription('Message to send in this channel')
      .setMaxLength(2000)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a direct audio or Internet-radio URL in your voice channel.')
    .addStringOption((option) => option
      .setName('url')
      .setDescription('Direct public HTTP(S) audio stream URL')
      .setMaxLength(2000)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Skip the current track in the music player.'),
  new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Stop music playback and clear the queue.'),
  new SlashCommandBuilder()
    .setName('shuffle')
    .setDescription('Shuffle the queued tracks without changing the current track.'),
  new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Create and manage server giveaways.')
    .addSubcommand((subcommand) => subcommand
      .setName('create')
      .setDescription('Post a giveaway in this channel.')
      .addStringOption((option) => option
        .setName('prize')
        .setDescription('What entrants can win')
        .setMaxLength(256)
        .setRequired(true))
      .addStringOption((option) => option
        .setName('duration')
        .setDescription('How long it runs (for example 30m, 2h, or 7d)')
        .setMaxLength(16)
        .setRequired(true))
      .addStringOption((option) => option
        .setName('description')
        .setDescription('Details about the prize or giveaway')
        .setMaxLength(1000)
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('winners')
        .setDescription('Number of winners (defaults to 1)')
        .setMinValue(1)
        .setMaxValue(25)
        .setRequired(false)))
    .addSubcommand((subcommand) => subcommand
      .setName('end')
      .setDescription('End a giveaway early.')
      .addStringOption((option) => option
        .setName('giveaway_id')
        .setDescription('Giveaway ID, such as GWY-01')
        .setMaxLength(20)
        .setRequired(true)))
    .addSubcommand((subcommand) => subcommand
      .setName('reroll')
      .setDescription('Choose new winners for an ended giveaway.')
      .addStringOption((option) => option
        .setName('giveaway_id')
        .setDescription('Giveaway ID, such as GWY-01')
        .setMaxLength(20)
        .setRequired(true)))
].map((command) => command.toJSON());

const permissionByCommand = {
  ban: PermissionFlagsBits.BanMembers,
  kick: PermissionFlagsBits.KickMembers,
  timeout: PermissionFlagsBits.ModerateMembers,
  untimeout: PermissionFlagsBits.ModerateMembers,
  purge: PermissionFlagsBits.ManageMessages,
  warn: PermissionFlagsBits.ModerateMembers,
  warnings: PermissionFlagsBits.ModerateMembers,
  clearwarnings: PermissionFlagsBits.ModerateMembers
};

function auditReason(interaction, reason) {
  return `${interaction.user.tag}: ${reason || 'No reason provided'}`.slice(0, 512);
}

function requirePermission(interaction, permission) {
  if (!interaction.memberPermissions?.has(permission)) {
    throw new Error('You do not have permission to use this moderation command.');
  }
}

async function recordModerationAction(guildId) {
  try {
    return await moderationStore.incrementModerationActions(guildId);
  } catch (error) {
    console.error('A moderation action succeeded, but its total could not be recorded:', error);
    return null;
  }
}

function counterSaveNotice(actionCount) {
  return actionCount === null ? ' The moderation action counter could not be saved.' : '';
}

async function getMemberTarget(interaction, { allowSelf = false } = {}) {
  const user = interaction.options.getUser('user', true);
  if (!allowSelf && user.id === interaction.user.id) throw new Error('You cannot moderate yourself.');
  if (user.id === interaction.client.user.id) throw new Error('You cannot moderate the bot.');
  const member = await interaction.guild.members.fetch(user.id).catch((error) => {
    if (error.code === 10007) return null;
    throw error;
  });
  if (!member) throw new Error('That user is not currently a member of this server.');
  return member;
}

async function execute(interaction) {
  if (interaction.commandName === 'say') {
    if (!interaction.inGuild() || !interaction.guild) {
      throw new Error('The /say command can only be used in a server.');
    }
    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (!member.roles.cache.has(config.managementRoleId)) {
      throw new Error('Only members with the management role can use /say.');
    }
    const channel = interaction.channel;
    if (!channel?.isTextBased() || !channel.send) {
      throw new Error('This channel cannot receive messages.');
    }
    await channel.send(interaction.options.getString('message', true));
    return interaction.reply({ content: 'Message sent.', ephemeral: true });
  }

  const permission = permissionByCommand[interaction.commandName];
  requirePermission(interaction, permission);

  if (interaction.commandName === 'purge') {
    const amount = interaction.options.getInteger('amount', true);
    const deleted = await interaction.channel.bulkDelete(amount, true);
    const actionCount = deleted.size > 0
      ? await recordModerationAction(interaction.guildId)
      : 0;
    return interaction.reply({
      content: `Deleted ${deleted.size} recent message${deleted.size === 1 ? '' : 's'}.${counterSaveNotice(actionCount)}`,
      ephemeral: true
    });
  }

  if (interaction.commandName === 'ban') {
    const user = interaction.options.getUser('user', true);
    if (user.id === interaction.user.id || user.id === interaction.client.user.id) {
      throw new Error('You cannot ban yourself or the bot.');
    }
    const member = await interaction.guild.members.fetch(user.id).catch((error) => {
      if (error.code === 10007) return null;
      throw error;
    });
    if (member?.id === interaction.guild.ownerId) {
      throw new Error('Discord does not allow the bot to ban the server owner.');
    }
    const days = interaction.options.getInteger('delete_message_days') ?? 0;
    const reason = auditReason(interaction, interaction.options.getString('reason'));
    await interaction.guild.members.ban(user, {
      deleteMessageSeconds: days * 24 * 60 * 60,
      reason
    });
    const actionCount = await recordModerationAction(interaction.guildId);
    return interaction.reply({
      content: `Banned **${user.tag}**.${counterSaveNotice(actionCount)}`,
      ephemeral: true
    });
  }

  if (interaction.commandName === 'kick') {
    const member = await getMemberTarget(interaction);
    if (member.id === interaction.guild.ownerId) {
      throw new Error('Discord does not allow the bot to kick the server owner.');
    }
    if (!member.kickable) throw new Error('I cannot kick that member. Check my role position and permissions.');
    await member.kick(auditReason(interaction, interaction.options.getString('reason')));
    const actionCount = await recordModerationAction(interaction.guildId);
    return interaction.reply({
      content: `Kicked **${member.user.tag}**.${counterSaveNotice(actionCount)}`,
      ephemeral: true
    });
  }

  if (interaction.commandName === 'timeout' || interaction.commandName === 'untimeout') {
    const member = await getMemberTarget(interaction);
    if (member.id === interaction.guild.ownerId) {
      throw new Error('Discord does not allow the bot to timeout the server owner.');
    }
    if (!member.moderatable) throw new Error('I cannot timeout that member. Check my role position and permissions.');
    const reason = auditReason(interaction, interaction.options.getString('reason'));
    if (interaction.commandName === 'timeout') {
      const minutes = interaction.options.getInteger('duration_minutes', true);
      await member.timeout(minutes * 60 * 1000, reason);
      const actionCount = await recordModerationAction(interaction.guildId);
      return interaction.reply({
        content: `Timed out **${member.user.tag}** for ${minutes} minute${minutes === 1 ? '' : 's'}.${counterSaveNotice(actionCount)}`,
        ephemeral: true
      });
    }
    await member.timeout(null, reason);
    const actionCount = await recordModerationAction(interaction.guildId);
    return interaction.reply({
      content: `Removed the timeout for **${member.user.tag}**.${counterSaveNotice(actionCount)}`,
      ephemeral: true
    });
  }

  if (interaction.commandName === 'warn') {
    const member = await getMemberTarget(interaction, { allowSelf: true });
    const reason = interaction.options.getString('reason', true);
    const warning = {
      reason,
      moderatorId: interaction.user.id,
      createdAt: new Date().toISOString()
    };
    const { actionCount } = await moderationStore.addWarning(interaction.guildId, member.id, warning);
    const warningCard = new ContainerBuilder()
      .setAccentColor(0xFEE75C)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent('## <:warning:1581537212422561904> Warning Issued')
      )
      .addSeparatorComponents(
        new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true)
      )
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `**Punished User:** <@${member.id}>\n**Issuer:** <@${interaction.user.id}>`
        )
      )
      .addSeparatorComponents(
        new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true)
      )
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('warning-total-moderation-actions')
            .setLabel(`Total Moderation Actions: ${actionCount.toLocaleString()}`)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true)
        )
      );
    return interaction.reply({
      components: [warningCard],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { users: [member.id] }
    });
  }

  if (interaction.commandName === 'warnings') {
    const user = interaction.options.getUser('user', true);
    const records = await moderationStore.getWarnings(interaction.guildId, user.id);
    if (records.length === 0) {
      return interaction.reply({ content: `**${user.tag}** has no recorded warnings.` });
    }
    const recent = records.slice(-10).reverse();
    const warningDescription = recent.map((warning, index) =>
        `**${records.length - index}.** ${warning.reason.slice(0, 250)}\nBy <@${warning.moderatorId}> · <t:${Math.floor(new Date(warning.createdAt).getTime() / 1000)}:R>`
      ).join('\n\n');
    const warningCard = new ContainerBuilder()
      .setAccentColor(0x5865F2)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`## Warnings for ${user.tag}\n\n${warningDescription}`)
      )
      .addSeparatorComponents(
        new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large).setDivider(true)
      )
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `${records.length} total warning${records.length === 1 ? '' : 's'} · showing up to 10 most recent`
        )
      )
      .addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(
          new MediaGalleryItemBuilder().setURL('attachment://fade-interactive-footer.png')
        )
      );
    return interaction.reply({
      components: [warningCard],
      flags: MessageFlags.IsComponentsV2,
      files: [{ attachment: footerBannerPath, name: 'fade-interactive-footer.png' }],
      allowedMentions: { users: [...new Set(recent.map((warning) => warning.moderatorId))] }
    });
  }

  if (interaction.commandName === 'clearwarnings') {
    const user = interaction.options.getUser('user', true);
    const existing = await moderationStore.getWarnings(interaction.guildId, user.id);
    await moderationStore.clearWarnings(interaction.guildId, user.id);
    const actionCount = existing.length > 0
      ? await recordModerationAction(interaction.guildId)
      : 0;
    return interaction.reply({
      content: `Cleared ${existing.length} warning${existing.length === 1 ? '' : 's'} for **${user.tag}**.${counterSaveNotice(actionCount)}`
    });
  }
}

module.exports = { commands, execute };
