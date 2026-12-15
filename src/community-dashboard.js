const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ActionRowBuilder,
  ChannelType,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder
} = require('discord.js');

const bannerPath = path.join(__dirname, '..', 'assets', 'community-dashboard-banner.png');
const footerPath = path.join(__dirname, '..', 'assets', 'fade-interactive-footer.png');
const bannerName = 'community-dashboard-banner.png';
const footerName = 'fade-interactive-footer.png';
const dataDirectory = path.join(__dirname, '..', 'data');
const messageStatePath = path.join(dataDirectory, 'community-dashboard.json');
const panelRetryDelayMs = 30_000;
const updatesInProgress = new Set();

function smallDivider() {
  return new SeparatorBuilder()
    .setSpacing(SeparatorSpacingSize.Small)
    .setDivider(true);
}

function buildDashboardPayload(config) {
  const roleSelector = new StringSelectMenuBuilder()
    .setCustomId('community:roles')
    .setPlaceholder('Choose roles to add or remove')
    .setMinValues(1)
    .setMaxValues(config.communitySelfRoles.length)
    .addOptions(config.communitySelfRoles.map((role) => ({
      label: role.name,
      value: role.id,
      description: role.description
    })));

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
        '## Community Rules\n' +
        '**1. Be respectful.** Treat members with respect. Harassment, hate speech, threats, discrimination, and targeted abuse are not allowed.\n\n' +
        '**2. Keep content appropriate.** Do not post sexual content, graphic violence, or other content prohibited by Discord\'s Community Guidelines.\n\n' +
        '**3. No spam or harmful links.** Raids, spam, scams, phishing, malware, and malicious links are not allowed.\n\n' +
        '**4. Protect privacy.** Do not share private or identifying information about yourself or anyone else without permission.\n\n' +
        '**5. Use channels properly.** Keep posts relevant, follow channel instructions, and do not disrupt conversations.\n\n' +
        '**6. No unsolicited advertising.** Ask the moderators before promoting a server, product, or service.\n\n' +
        '**7. Follow Discord policies and moderator directions.** These rules apply throughout the server. Review the [Terms of Service](https://discord.com/terms) and [Community Guidelines](https://discord.com/guidelines).'
      )
    )
    .addSeparatorComponents(smallDivider())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## Self Roles\n' +
        'Choose one or more roles below. Selecting a role you already have removes it; select it again any time to toggle it back on.'
      )
    )
    .addActionRowComponents(new ActionRowBuilder().addComponents(roleSelector))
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
    allowedMentions: { parse: [] }
  };
}

function panelMatches(message, payload) {
  if (!message.flags.has(MessageFlags.IsComponentsV2)) return false;
  const actualParts = message.components[0]?.components;
  const expectedParts = payload.components[0].toJSON().components;
  if (!actualParts || actualParts.length !== expectedParts.length ||
      actualParts.some((part, index) => part.type !== expectedParts[index].type)) return false;

  const actualTexts = actualParts.filter((part) => part.type === 10).map((part) => part.content);
  const expectedTexts = expectedParts.filter((part) => part.type === 10).map((part) => part.content);
  const actualSelector = actualParts.find((part) => part.type === 1)?.components[0];
  const expectedSelector = expectedParts.find((part) => part.type === 1)?.components[0];
  const optionSignature = (options) => options?.map(({ label, value, description }) =>
    `${label}:${value}:${description}`
  ).join('|');
  const imageName = (part) => part.items?.[0]?.media?.url?.split('?')[0].split('/').pop();

  return JSON.stringify(actualTexts) === JSON.stringify(expectedTexts) &&
    actualSelector?.customId === expectedSelector?.custom_id &&
    optionSignature(actualSelector?.options) === optionSignature(expectedSelector?.options) &&
    imageName(actualParts[0]) === bannerName &&
    imageName(actualParts[actualParts.length - 1]) === footerName;
}

async function readMessageId() {
  try {
    const state = JSON.parse(await fs.readFile(messageStatePath, 'utf8'));
    if (typeof state.messageId !== 'string' || state.messageId.length === 0) {
      throw new Error('The saved community dashboard message ID is invalid.');
    }
    return state.messageId;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeMessageId(messageId) {
  await fs.mkdir(dataDirectory, { recursive: true });
  const temporaryPath = `${messageStatePath}.${process.pid}.tmp`;
  await fs.writeFile(temporaryPath, `${JSON.stringify({ messageId }, null, 2)}\n`, 'utf8');
  await fs.rename(temporaryPath, messageStatePath);
}

async function ensurePanel(client, config) {
  if (!config.communitySelfRoles.length) {
    throw new Error('Configure at least one community self-role.');
  }

  const channel = await client.channels.fetch(config.communityDashboardChannelId);
  if (!channel?.isTextBased() || !channel.messages || !channel.send) {
    throw new Error(`Community dashboard channel ${config.communityDashboardChannelId} is not a text channel.`);
  }
  if (channel.guildId !== config.guildId) {
    throw new Error(`Community dashboard channel ${config.communityDashboardChannelId} is not in guild ${config.guildId}.`);
  }

  const roles = await Promise.all(
    config.communitySelfRoles.map(({ id }) => channel.guild.roles.fetch(id))
  );
  for (let index = 0; index < roles.length; index += 1) {
    const role = roles[index];
    if (!role) throw new Error(`Community self-role ${config.communitySelfRoles[index].id} does not exist.`);
    if (!role.editable) {
      throw new Error(`The bot cannot manage community self-role ${role.id}; move its role above this role and grant Manage Roles.`);
    }
  }

  const stateMessageId = await readMessageId();
  const payload = buildDashboardPayload(config);
  let panelMessage = null;
  if (stateMessageId) {
    try {
      panelMessage = await channel.messages.fetch(stateMessageId);
    } catch (error) {
      if (error.code !== 10008) throw error;
    }
  }
  if (panelMessage && panelMessage.author.id !== client.user.id) {
    throw new Error(`Saved community dashboard ${stateMessageId} was not created by this bot.`);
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
    await writeMessageId(panelMessage.id);
  }
}

function handlesInteraction(interaction) {
  return interaction.isStringSelectMenu() && interaction.customId === 'community:roles';
}

async function handleInteraction(interaction, config) {
  if (interaction.guildId !== config.guildId ||
      interaction.channelId !== config.communityDashboardChannelId ||
      !interaction.guild) {
    throw new Error('Choose self-roles from the community dashboard.');
  }

  const selectedRoles = interaction.values.map((roleId) =>
    config.communitySelfRoles.find((role) => role.id === roleId)
  );
  if (!selectedRoles.length || selectedRoles.some((role) => !role)) {
    throw new Error('That self-role selection is not available.');
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const updateKey = `${interaction.guildId}:${interaction.user.id}`;
  if (updatesInProgress.has(updateKey)) {
    return interaction.editReply({ content: 'Your previous role update is still processing. Please try again shortly.' });
  }
  updatesInProgress.add(updateKey);

  try {
    const member = await interaction.guild.members.fetch({
      user: interaction.user.id,
      force: true
    });
    const roles = await Promise.all(
      selectedRoles.map(({ id }) => interaction.guild.roles.fetch(id))
    );
    if (roles.some((role) => !role || !role.editable)) {
      throw new Error('One or more selected roles are currently unavailable to the bot.');
    }

    const rolesToAdd = [];
    const rolesToRemove = [];
    const addedNames = [];
    const removedNames = [];
    for (let index = 0; index < roles.length; index += 1) {
      const role = roles[index];
      if (member.roles.cache.has(role.id)) {
        rolesToRemove.push(role.id);
        removedNames.push(selectedRoles[index].name);
      } else {
        rolesToAdd.push(role.id);
        addedNames.push(selectedRoles[index].name);
      }
    }

    if (rolesToAdd.length) {
      await member.roles.add(rolesToAdd, 'Self-role selection from the community dashboard');
    }
    if (rolesToRemove.length) {
      await member.roles.remove(rolesToRemove, 'Self-role selection from the community dashboard');
    }

    const changes = [];
    if (addedNames.length) changes.push(`Added: **${addedNames.join(', ')}**.`);
    if (removedNames.length) changes.push(`Removed: **${removedNames.join(', ')}**.`);
    return interaction.editReply({ content: changes.join(' ') });
  } finally {
    updatesInProgress.delete(updateKey);
  }
}

function startCommunityDashboard(client, config) {
  let retryTimer = null;

  async function syncPanel() {
    try {
      await ensurePanel(client, config);
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    } catch (error) {
      console.error('[Community Dashboard] Could not create or update the dashboard; retrying in 30 seconds:', error);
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

module.exports = {
  buildDashboardPayload,
  handlesInteraction,
  handleInteraction,
  startCommunityDashboard
};
