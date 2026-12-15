const path = require('node:path');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');
const ticketStore = require('./ticket-store');

const bannerPath = path.join(__dirname, '..', 'assets', 'assistance-banner.png');
const footerPath = path.join(__dirname, '..', 'assets', 'fade-interactive-footer.png');
const bannerName = 'assistance-banner.png';
const footerName = 'fade-interactive-footer.png';
const panelRetryDelayMs = 30_000;
const openingTickets = new Set();

function getTicketType(key, config) {
  const types = {
    general: {
      key: 'general',
      label: 'General Inquiry',
      categoryId: config.generalTicketCategoryId,
      supportRoleId: config.generalSupportRoleId
    },
    community: {
      key: 'community',
      label: 'Community Support',
      categoryId: config.communityTicketCategoryId,
      supportRoleId: config.communitySupportRoleId
    }
  };
  return types[key] || null;
}

function smallDivider() {
  return new SeparatorBuilder()
    .setSpacing(SeparatorSpacingSize.Small)
    .setDivider(true);
}

function buildPanelPayload() {
  const typeSelector = new StringSelectMenuBuilder()
    .setCustomId('ticket:type')
    .setPlaceholder('Choose Assistance Type')
    .addOptions(
      {
        label: 'General Inquiry',
        value: 'general',
        description: 'Questions and general assistance'
      },
      {
        label: 'Community Support',
        value: 'community',
        description: 'Help with the Fade Interactive community'
      }
    );
  const panel = new ContainerBuilder()
    .setAccentColor(0xE83E69)
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${bannerName}`)
      )
    )
    .addSeparatorComponents(smallDivider())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '<:assistance:1581525586235494503> | *Welcome to the Assistance Channel. Please choose the ticket type that best matches your inquiry. ' +
        'You must fill out the form so our support team can assist you faster.*\n\n' +
        '*Please remember not to ping the support team or any members of the team.*'
      )
    )
    .addSeparatorComponents(smallDivider())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## Choose Assistance Type\n' +
        '**General Inquiry**\n' +
        '**Community Support**'
      )
    )
    .addActionRowComponents(new ActionRowBuilder().addComponents(typeSelector))
    .addSeparatorComponents(smallDivider())
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${footerName}`)
      )
    );

  return {
    components: [panel],
    flags: MessageFlags.IsComponentsV2,
    files: [
      { attachment: bannerPath, name: bannerName },
      { attachment: footerPath, name: footerName }
    ],
    allowedMentions: { parse: [] }
  };
}

function panelMatches(message, payload) {
  if (!message.flags.has(MessageFlags.IsComponentsV2)) return false;
  const actualParts = message.components[0]?.components;
  const expectedParts = payload.components[0].toJSON().components;
  if (!actualParts || actualParts.length !== expectedParts.length ||
      actualParts.some((part, index) => part.type !== expectedParts[index].type)) return false;

  const text = (parts) => parts.find((part) => part.type === 10)?.content;
  const actualSelector = actualParts.find((part) => part.type === 1)?.components[0]?.customId;
  const expectedSelector = expectedParts.find((part) => part.type === 1)?.components[0]?.custom_id;
  const imageName = (part) => part.items?.[0]?.media?.url?.split('?')[0].split('/').pop();

  return text(actualParts) === text(expectedParts) &&
    actualSelector === expectedSelector &&
    imageName(actualParts[0]) === bannerName &&
    imageName(actualParts[actualParts.length - 1]) === footerName;
}

async function ensurePanel(client, config) {
  const channel = await client.channels.fetch(config.ticketPanelChannelId);
  if (!channel?.isTextBased() || !channel.messages || !channel.send) {
    throw new Error(`Ticket panel channel ${config.ticketPanelChannelId} is not a text channel.`);
  }
  if (channel.guildId !== config.guildId) {
    throw new Error(`Ticket panel channel ${config.ticketPanelChannelId} is not in guild ${config.guildId}.`);
  }

  const state = await ticketStore.getState();
  const payload = buildPanelPayload();
  let panelMessage = null;
  if (state.panelMessageId) {
    try {
      panelMessage = await channel.messages.fetch(state.panelMessageId);
    } catch (error) {
      if (error.code !== 10008) throw error;
    }
  }
  if (panelMessage && panelMessage.author.id !== client.user.id) {
    throw new Error(`Saved ticket panel ${state.panelMessageId} was not created by this bot.`);
  }
  if (panelMessage && panelMatches(panelMessage, payload)) return;
  if (panelMessage && !panelMessage.flags.has(MessageFlags.IsComponentsV2)) {
    await panelMessage.delete();
    panelMessage = null;
  }
  if (panelMessage) {
    await panelMessage.edit(payload);
  } else {
    panelMessage = await channel.send(payload);
    await ticketStore.setPanelMessageId(panelMessage.id);
  }
}

function ticketName(type, username, userId) {
  const safeUsername = (username || 'member')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 20) || 'member';
  return `${type.key}-${safeUsername}-${userId.slice(-4)}`;
}

function buildModal(type) {
  const subject = new TextInputBuilder()
    .setCustomId('ticket:subject')
    .setLabel('Subject')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);
  const description = new TextInputBuilder()
    .setCustomId('ticket:description')
    .setLabel(type.key === 'general' ? 'Describe your inquiry' : 'Describe the issue')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);
  const inputs = [subject];

  if (type.key === 'community') {
    inputs.push(
      new TextInputBuilder()
        .setCustomId('ticket:community-name')
        .setLabel('Discord/community username')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(100)
    );
  }
  inputs.push(description);

  return new ModalBuilder()
    .setCustomId(`ticket:submit:${type.key}`)
    .setTitle(`${type.label} Ticket`)
    .addComponents(inputs.map((input) => new ActionRowBuilder().addComponents(input)));
}

async function findExistingTicket(guild, userId, type) {
  const state = await ticketStore.getState();
  const existing = Object.entries(state.tickets).find(([, ticket]) =>
    ticket.guildId === guild.id && ticket.userId === userId && ticket.type === type.key
  );
  if (!existing) return null;

  const [channelId] = existing;
  try {
    const channel = await guild.channels.fetch(channelId);
    if (channel) return channel;
  } catch (error) {
    if (error.code !== 10003) throw error;
  }
  await ticketStore.removeTicket(channelId);
  return null;
}

function buildTicketMessage(type, ticket, userId) {
  const details = [
    `**Subject:** ${ticket.subject}`,
    ...(ticket.communityName ? [`**Discord/community username:** ${ticket.communityName}`] : []),
    `**Details:** ${ticket.description}`
  ].join('\n\n');
  const closeButton = new ButtonBuilder()
    .setCustomId('ticket:close')
    .setLabel('Close Ticket')
    .setStyle(ButtonStyle.Danger);
  const claimButton = new ButtonBuilder()
    .setCustomId('ticket:claim')
    .setLabel('Claim Ticket')
    .setStyle(ButtonStyle.Primary);
  const container = new ContainerBuilder()
    .setAccentColor(0xE83E69)
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${bannerName}`)
      )
    )
    .addSeparatorComponents(smallDivider())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `*Thank you for creating a **${type.label}** ticket. Please wait for <@&${type.supportRoleId}> to assist you shortly. ` +
        'While you are waiting, please add more detail to your inquiry so we can assist you to the fullest.*'
      )
    )
    .addSeparatorComponents(smallDivider())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(details))
    .addActionRowComponents(new ActionRowBuilder().addComponents(claimButton, closeButton))
    .addSeparatorComponents(smallDivider())
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${footerName}`)
      )
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    files: [
      { attachment: bannerPath, name: bannerName },
      { attachment: footerPath, name: footerName }
    ],
    allowedMentions: {
      users: [userId],
      roles: [type.supportRoleId]
    }
  };
}

function escapeMarkdown(value) {
  return value.replace(/([\\_*~|`])/g, '\\$1');
}

function buildClaimGreeting(claimedById, claimedByName) {
  const container = new ContainerBuilder()
    .setAccentColor(0xE83E69)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `Greetings, I am <@${claimedById}> and I will be assisting you with your inquiry.`
      )
    )
    .addSeparatorComponents(smallDivider())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `*${escapeMarkdown(claimedByName)}*`
      )
    );
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: [claimedById] }
  };
}

async function openTicket(interaction, config, type) {
  if (!interaction.inGuild() || interaction.guildId !== config.guildId || !interaction.guild) {
    throw new Error('Tickets can only be opened in the configured server.');
  }

  await interaction.deferReply({ ephemeral: true });
  const userId = interaction.user.id;
  const openingKey = `${interaction.guildId}:${userId}:${type.key}`;
  if (openingTickets.has(openingKey)) {
    return interaction.editReply({ content: 'Your ticket is already being opened. Please wait.' });
  }
  openingTickets.add(openingKey);

  let ticketChannel = null;
  let shouldCleanup = false;
  try {
    const existingChannel = await findExistingTicket(interaction.guild, userId, type);
    if (existingChannel) {
      return interaction.editReply({
        content: `You already have an open ${type.label} ticket: <#${existingChannel.id}>`
      });
    }

    const subject = interaction.fields.getTextInputValue('ticket:subject').trim();
    const description = interaction.fields.getTextInputValue('ticket:description').trim();
    const communityName = type.key === 'community'
      ? interaction.fields.getTextInputValue('ticket:community-name').trim()
      : null;
    if (!subject || !description || (type.key === 'community' && !communityName)) {
      throw new Error('Please complete every required ticket form field.');
    }

    const [category, supportRole] = await Promise.all([
      interaction.guild.channels.fetch(type.categoryId),
      interaction.guild.roles.fetch(type.supportRoleId)
    ]);
    if (!category || category.type !== ChannelType.GuildCategory) {
      throw new Error(`Ticket category ${type.categoryId} is missing or is not a category.`);
    }
    if (!supportRole) throw new Error(`Support role ${type.supportRoleId} does not exist.`);

    const permissions = [
      {
        id: interaction.guild.id,
        type: OverwriteType.Role,
        deny: [PermissionFlagsBits.ViewChannel]
      },
      {
        id: interaction.client.user.id,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageChannels
        ]
      },
      {
        id: userId,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks
        ]
      },
      {
        id: supportRole.id,
        type: OverwriteType.Role,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks
        ]
      }
    ];
    const name = ticketName(type, interaction.user.username, userId);
    ticketChannel = await interaction.guild.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: category.id,
      permissionOverwrites: permissions,
      reason: `${type.label} ticket opened by ${interaction.user.tag}`
    });
    shouldCleanup = true;
    const ticket = {
      guildId: interaction.guildId,
      userId,
      type: type.key,
      supportRoleId: supportRole.id,
      userName: interaction.user.globalName || interaction.user.username,
      subject,
      description,
      communityName,
      createdAt: new Date().toISOString()
    };

    await ticketStore.addTicket(ticketChannel.id, ticket);
    await ticketChannel.send(buildTicketMessage(type, ticket, userId));
    shouldCleanup = false;

    return interaction.editReply({ content: `Your ticket is ready: <#${ticketChannel.id}>` });
  } catch (error) {
    if (ticketChannel && shouldCleanup) {
      await ticketStore.removeTicket(ticketChannel.id).catch((storeError) => {
        console.error(`[Tickets] Could not remove incomplete ticket ${ticketChannel.id} from storage:`, storeError);
      });
      await ticketChannel.delete('Ticket creation failed').catch((deleteError) => {
        console.error(`[Tickets] Could not remove incomplete ticket ${ticketChannel.id}:`, deleteError);
      });
    }
    throw error;
  } finally {
    openingTickets.delete(openingKey);
  }
}

async function getClosableTicket(interaction, config) {
  if (!interaction.inGuild() || interaction.guildId !== config.guildId || !interaction.guild) {
    throw new Error('Tickets can only be managed in the configured server.');
  }
  const ticket = await ticketStore.getTicket(interaction.channelId);
  if (!ticket || ticket.guildId !== interaction.guildId) {
    throw new Error('This channel is not an active support ticket.');
  }
  const member = await interaction.guild.members.fetch(interaction.user.id);
  const canClose = member.id === ticket.userId ||
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.roles.cache.has(ticket.supportRoleId);
  if (!canClose) throw new Error('Only the ticket opener, its support team, or an administrator can close this ticket.');
  return ticket;
}

async function claimTicket(interaction, config) {
  if (!interaction.inGuild() || interaction.guildId !== config.guildId || !interaction.guild) {
    throw new Error('Tickets can only be claimed in the configured server.');
  }
  await interaction.deferReply({ ephemeral: true });

  const ticket = await ticketStore.getTicket(interaction.channelId);
  if (!ticket || ticket.guildId !== interaction.guildId) {
    throw new Error('This channel is not an active support ticket.');
  }
  const member = await interaction.guild.members.fetch(interaction.user.id);
  const canClaim = member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.roles.cache.has(ticket.supportRoleId);
  if (!canClaim) throw new Error('Only this ticket’s support team or a server administrator can claim it.');

  const result = await ticketStore.claimTicket(interaction.channelId, member.id);
  if (!result.ticket) throw new Error('This ticket is no longer available.');
  if (!result.claimed) {
    const alreadyClaimed = result.ticket.claimedBy === member.id
      ? 'You have already claimed this ticket.'
      : `This ticket has already been claimed by <@${result.ticket.claimedBy}>.`;
    return interaction.editReply({
      content: alreadyClaimed,
      allowedMentions: { parse: [] }
    });
  }

  try {
    if (!interaction.channel?.isTextBased() || !interaction.channel.send) {
      throw new Error('This ticket channel cannot send messages.');
    }
    await interaction.channel.send(buildClaimGreeting(member.id, member.displayName));
  } catch (error) {
    await ticketStore.releaseTicketClaim(interaction.channelId, member.id).catch((storeError) => {
      console.error(`[Tickets] Could not release failed claim on ${interaction.channelId}:`, storeError);
    });
    throw error;
  }
  return interaction.editReply({ content: 'You claimed this ticket.' });
}

async function requestClose(interaction, config) {
  await interaction.deferReply({ ephemeral: true });
  await getClosableTicket(interaction, config);
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket:close:confirm')
      .setLabel('Delete Ticket')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('ticket:close:cancel')
      .setLabel('Keep Open')
      .setStyle(ButtonStyle.Secondary)
  );
  return interaction.editReply({
    content: 'Are you sure you want to delete this ticket? This cannot be undone.',
    components: [buttons],
  });
}

async function confirmClose(interaction, config) {
  await interaction.deferReply({ ephemeral: true });
  const ticket = await getClosableTicket(interaction, config);
  const channel = interaction.channel;
  if (!channel || channel.type !== ChannelType.GuildText) {
    throw new Error('The ticket channel is no longer available.');
  }
  await interaction.editReply({ content: 'Closing ticket...' });
  await ticketStore.removeTicket(channel.id);
  try {
    await channel.delete(`Ticket deleted by ${interaction.user.tag}`);
  } catch (error) {
    if (error.code !== 10003) {
      await ticketStore.addTicket(channel.id, ticket).catch((storeError) => {
        console.error(`[Tickets] Could not restore ticket ${channel.id} after failed deletion:`, storeError);
      });
    }
    throw error;
  }
}

async function handleInteraction(interaction, config) {
  if (interaction.isStringSelectMenu() && interaction.customId === 'ticket:type') {
    if (interaction.guildId !== config.guildId ||
        interaction.channelId !== config.ticketPanelChannelId) {
      throw new Error('Choose a ticket type from the assistance panel.');
    }
    const type = getTicketType(interaction.values[0], config);
    if (!type) throw new Error('That ticket type is not available.');
    return interaction.showModal(buildModal(type));
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith('ticket:submit:')) {
    const type = getTicketType(interaction.customId.slice('ticket:submit:'.length), config);
    if (!type) throw new Error('That ticket type is not available.');
    return openTicket(interaction, config, type);
  }

  if (!interaction.isButton()) return;
  if (interaction.customId === 'ticket:claim') return claimTicket(interaction, config);
  if (interaction.customId === 'ticket:close') return requestClose(interaction, config);
  if (interaction.customId === 'ticket:close:confirm') return confirmClose(interaction, config);
  if (interaction.customId === 'ticket:close:cancel') {
    return interaction.update({ content: 'The ticket remains open.', components: [] });
  }
}

function handlesInteraction(interaction) {
  return (interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) &&
    interaction.customId.startsWith('ticket:');
}

function startTicketSystem(client, config) {
  let retryTimer = null;

  async function syncPanel() {
    try {
      await ensurePanel(client, config);
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    } catch (error) {
      console.error('[Tickets] Could not create or update the assistance panel; retrying in 30 seconds:', error);
      if (!retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void syncPanel();
        }, panelRetryDelayMs);
        retryTimer.unref();
      }
    }
  }

  void syncPanel();
  return () => {
    if (retryTimer) clearTimeout(retryTimer);
  };
}

module.exports = { buildPanelPayload, handlesInteraction, handleInteraction, startTicketSystem };
