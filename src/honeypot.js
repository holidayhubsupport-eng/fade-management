const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  Events,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder
} = require('discord.js');

const dataDirectory = path.join(__dirname, '..', 'data');
const statePath = path.join(dataDirectory, 'honeypot.json');
const bannerPath = path.join(__dirname, '..', 'assets', 'honeypot-banner.png');
const footerPath = path.join(__dirname, '..', 'assets', 'fade-interactive-footer.png');
const bannerName = 'honeypot-banner.png';
const footerName = 'fade-interactive-footer.png';
const softbanReason = 'Honeypot channel message; temporary softban to remove the member.';
const softbanDm = 'You have triggered the automatic security system in **Fade Interactive**. ' +
  'You have been **softbanned (kicked)** from the server. If this was a mistake, you may join back.';
const administratorDm = 'You have triggered the automatic security system in **Fade Interactive**. ' +
  'Server administrators are exempt from the automatic softban (kick).';
const panelRetryDelayMs = 30_000;
let stateWriteQueue = Promise.resolve();
let panelRefreshQueue = Promise.resolve();

function readState() {
  return fs.readFile(statePath, 'utf8').then((contents) => {
    const state = JSON.parse(contents);
    if (!state || typeof state !== 'object' || Array.isArray(state) ||
        !Number.isSafeInteger(state.softbanCount) || state.softbanCount < 0 ||
        (state.messageId !== null && typeof state.messageId !== 'string')) {
      throw new Error('The honeypot state file is invalid.');
    }
    return state;
  }).catch((error) => {
    if (error.code === 'ENOENT') return { messageId: null, softbanCount: 0 };
    throw error;
  });
}

function updateState(update) {
  const operation = stateWriteQueue.then(async () => {
    const nextState = update(await readState());
    await fs.mkdir(dataDirectory, { recursive: true });
    const temporaryPath = `${statePath}.${process.pid}.tmp`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');
    await fs.rename(temporaryPath, statePath);
    return nextState;
  });
  stateWriteQueue = operation.catch(() => {});
  return operation;
}

async function getState() {
  await stateWriteQueue;
  return readState();
}

function buildPanelPayload(softbanCount) {
  const divider = () => new SeparatorBuilder()
    .setSpacing(SeparatorSpacingSize.Small)
    .setDivider(true);
  const countButton = new ButtonBuilder()
    .setCustomId('honeypot-softban-count')
    .setLabel(`Softbans: ${softbanCount.toLocaleString()}`)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(true);
  const panel = new ContainerBuilder()
    .setAccentColor(0xE83E69)
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${bannerName}`)
      )
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## <:security:1581725341452476587> | *Automated Security Channel*\n' +
        '-# **Do not send messages here**\n\n' +
        '> <:warning:1581537212422561904> | *This channel protects our server from spammers, NSFW links, or attempted raids. ' +
        'Messages from non-administrators sent here will result in an automatic **softban (kick)**. Please keep this channel free of messages.*'
      )
    )
    .addSeparatorComponents(divider())
    .addActionRowComponents(new ActionRowBuilder().addComponents(countButton))
    .addSeparatorComponents(divider())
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

  const actualText = actualParts.find((part) => part.type === 10)?.content;
  const expectedText = expectedParts.find((part) => part.type === 10)?.content;
  const actualCount = actualParts.find((part) => part.type === 1)?.components[0]?.label;
  const expectedCount = expectedParts.find((part) => part.type === 1)?.components[0]?.label;
  const imageName = (part) => part.items?.[0]?.media?.url?.split('?')[0].split('/').pop();

  return actualText === expectedText &&
    actualCount === expectedCount &&
    imageName(actualParts[0]) === bannerName &&
    imageName(actualParts[actualParts.length - 1]) === footerName;
}

async function updatePanel(client, config) {
  const channel = await client.channels.fetch(config.honeypotChannelId);
  if (!channel?.isTextBased() || !channel.messages || !channel.send) {
    throw new Error(`Honeypot channel ${config.honeypotChannelId} is not a text channel.`);
  }
  if (channel.guildId !== config.guildId) {
    throw new Error(`Honeypot channel ${config.honeypotChannelId} is not in guild ${config.guildId}.`);
  }

  const state = await getState();
  const payload = buildPanelPayload(state.softbanCount);
  let panelMessage = null;
  if (state.messageId) {
    try {
      panelMessage = await channel.messages.fetch(state.messageId);
    } catch (error) {
      if (error.code !== 10008) throw error;
    }
  }

  if (panelMessage && panelMessage.author.id !== client.user.id) {
    throw new Error(`Saved honeypot message ${state.messageId} was not created by this bot.`);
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
    await updateState((currentState) => ({
      ...currentState,
      messageId: panelMessage.id
    }));
  }
}

function refreshPanel(client, config) {
  const operation = panelRefreshQueue.then(() => updatePanel(client, config));
  panelRefreshQueue = operation.catch(() => {});
  return operation;
}

async function handleHoneypotMessage(message, config, synchronizePanel) {
  if (message.author.id === message.client.user.id || message.webhookId ||
      message.guildId !== config.guildId ||
      message.channelId !== config.honeypotChannelId) return;

  let member;
  try {
    member = await message.guild.members.fetch(message.author.id);
  } catch (error) {
    console.error(`[Honeypot] Could not fetch member ${message.author.id}:`, error);
    return;
  }
  let dmChannel = null;
  try {
    dmChannel = await member.user.createDM();
  } catch (error) {
    console.error(`[Honeypot] Could not open a DM with ${member.user.tag}; continuing to process the trigger:`, error);
  }

  const isAdministrator = member.id === message.guild.ownerId ||
    member.permissions.has(PermissionFlagsBits.Administrator);
  if (isAdministrator) {
    if (dmChannel) {
      try {
        await dmChannel.send(administratorDm);
      } catch (error) {
        console.error(`[Honeypot] Could not DM administrator ${member.user.tag}:`, error);
      }
    }
    await deleteTriggerMessage(message, member);
    console.log(`[Honeypot] Exempted administrator ${member.user.tag} from the softban.`);
    return;
  }

  if (!member.bannable) {
    if (dmChannel) {
      try {
        await dmChannel.send('You triggered the automatic security system in **Fade Interactive**, but the bot cannot remove your account. Please contact a server administrator.');
      } catch (error) {
        console.error(`[Honeypot] Could not DM unmanageable member ${member.user.tag}:`, error);
      }
    }
    await deleteTriggerMessage(message, member);
    console.error(`[Honeypot] Cannot softban ${member.user.tag}; check the bot's role position and Ban Members permission.`);
    return;
  }

  let dmSent = false;
  if (dmChannel) {
    try {
      await dmChannel.send(softbanDm);
      dmSent = true;
    } catch (error) {
      console.error(`[Honeypot] Could not DM ${member.user.tag}; continuing with the softban:`, error);
    }
  }

  try {
    await message.guild.members.ban(member.user, {
      deleteMessageSeconds: 0,
      reason: softbanReason
    });
  } catch (error) {
    if (dmSent) {
      try {
        await dmChannel.send('The automatic softban could not be completed, and you remain in the server. Please contact a server administrator.');
      } catch (dmError) {
        console.error(`[Honeypot] Could not send the softban failure notice to ${member.user.tag}:`, dmError);
      }
    }
    console.error(`[Honeypot] Could not start the softban for ${member.user.tag}:`, error);
    return;
  }

  try {
    await message.guild.members.unban(member.user, softbanReason);
  } catch (error) {
    console.error(`[Honeypot] Softban started but unban failed for ${member.user.tag}; the member may remain banned:`, error);
    if (dmSent) {
      try {
        await dmChannel.send('The kick was applied, but the temporary ban could not be removed. Please contact a server administrator before trying to rejoin.');
      } catch (dmError) {
        console.error(`[Honeypot] Could not send the unban failure notice to ${member.user.tag}:`, dmError);
      }
    }
    return;
  }

  await deleteTriggerMessage(message, member);

  let softbanCount;
  try {
    const state = await updateState((currentState) => ({
      ...currentState,
      softbanCount: currentState.softbanCount + 1
    }));
    softbanCount = state.softbanCount;
  } catch (error) {
    console.error(`[Honeypot] Softban succeeded, but its count could not be saved for ${member.user.tag}:`, error);
    return;
  }

  await synchronizePanel(`softban count ${softbanCount}`);
}

async function deleteTriggerMessage(message, member) {
  try {
    await message.delete();
  } catch (error) {
    console.error(`[Honeypot] Could not delete the triggering message from ${member.user.tag}:`, error);
  }
}

function startHoneypot(client, config) {
  const processingUsers = new Set();
  let retryTimer = null;

  async function synchronizePanel(context) {
    try {
      await refreshPanel(client, config);
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    } catch (error) {
      console.error(`[Honeypot] Could not update the panel for ${context}; retrying in 30 seconds:`, error);
      if (!retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void synchronizePanel('scheduled retry');
        }, panelRetryDelayMs);
        retryTimer.unref();
      }
    }
  }

  const onMessageCreate = async (message) => {
    const key = `${message.guildId}:${message.channelId}:${message.author.id}`;
    if (processingUsers.has(key)) return;
    processingUsers.add(key);
    try {
      await handleHoneypotMessage(message, config, synchronizePanel);
    } catch (error) {
      console.error(`[Honeypot] Could not process message ${message.id}:`, error);
    } finally {
      processingUsers.delete(key);
    }
  };

  client.on(Events.MessageCreate, onMessageCreate);
  void synchronizePanel('startup');
  return () => {
    client.off(Events.MessageCreate, onMessageCreate);
    if (retryTimer) clearTimeout(retryTimer);
  };
}

module.exports = { buildPanelPayload, refreshPanel, startHoneypot };
