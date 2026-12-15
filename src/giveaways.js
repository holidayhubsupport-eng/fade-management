const { randomInt } = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags
} = require('discord.js');
const config = require('./config');
const giveawayStore = require('./giveaway-store');

const giveawayEmojiId = '1581526451759353999';
const giveawayEmojiName = 'gift';
const maxDurationMs = 365 * 24 * 60 * 60 * 1000;
const maxTimerDelayMs = 2_147_483_647;
const retryDelayMs = 60_000;
const timers = new Map();
const messageUpdates = new Map();
let serviceRunning = false;

function parseDuration(value) {
  if (typeof value !== 'string' || value.length > 16) {
    throw new Error('Use a duration such as 30m, 2h, or 7d.');
  }
  const match = /^([1-9]\d*)([mhd])$/i.exec(value.trim());
  if (!match) throw new Error('Use a duration such as 30m, 2h, or 7d.');

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multiplier = unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  const durationMs = amount * multiplier;
  if (!Number.isSafeInteger(durationMs) || durationMs > maxDurationMs) {
    throw new Error('Giveaway duration must be no more than 365 days.');
  }
  return durationMs;
}

function normalizeGiveawayId(value) {
  const id = value.trim().toUpperCase();
  if (!/^GWY-\d{2,}$/.test(id)) {
    throw new Error('Use a giveaway ID such as GWY-01.');
  }
  return id;
}

function drawWinners(participants, winnerCount, excluded = []) {
  const excludedIds = new Set(excluded);
  const candidates = participants.filter((userId) => !excludedIds.has(userId));
  const winners = [];
  const count = Math.min(winnerCount, candidates.length);
  for (let index = 0; index < count; index += 1) {
    const selected = randomInt(index, candidates.length);
    [candidates[index], candidates[selected]] = [candidates[selected], candidates[index]];
    winners.push(candidates[index]);
  }
  return winners;
}

function buildGiveawayPayload(giveaway) {
  const ended = giveaway.status === 'ended';
  const endTime = Math.floor(giveaway.endsAt / 1000);
  const endText = ended ? 'Ended' : `<t:${endTime}:R> (<t:${endTime}:F>)`;
  const embed = new EmbedBuilder()
    .setColor(0x2B2D31)
    .setTitle(giveaway.prize)
    .setDescription(
      `${giveaway.description}\n\n` +
      `**Ends:** ${endText}\n` +
      `**Hosted by:** <@${giveaway.hostId}>\n` +
      `**Participants:** ${giveaway.participants.length}\n` +
      `**Winners:** ${giveaway.winnerCount}`
    )
    .setFooter({ text: `Giveaway ID: ${giveaway.id}` });
  const controls = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`giveaway:join:${giveaway.id}`)
      .setLabel('Join Giveaway')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji({ id: giveawayEmojiId, name: giveawayEmojiName })
      .setDisabled(ended),
    new ButtonBuilder()
      .setCustomId(`giveaway:participants:${giveaway.id}`)
      .setLabel(String(giveaway.participants.length))
      .setStyle(ButtonStyle.Secondary)
      .setEmoji({ name: '👤' })
      .setDisabled(true)
  );
  const payload = {
    embeds: [embed],
    components: [controls],
    allowedMentions: {
      parse: [],
      users: ended ? giveaway.winners : []
    }
  };
  if (ended) {
    payload.content = giveaway.winners.length
      ? `🎉 Giveaway ended! Winner${giveaway.winners.length === 1 ? '' : 's'}: ` +
        giveaway.winners.map((userId) => `<@${userId}>`).join(', ')
      : 'Giveaway ended — no valid entries.';
  }
  return payload;
}

async function fetchGiveawayMessage(client, giveaway) {
  const channel = await client.channels.fetch(giveaway.channelId);
  if (!channel?.isTextBased() || !channel.messages) {
    throw new Error(`Giveaway channel ${giveaway.channelId} is unavailable or not a text channel.`);
  }
  if (channel.guildId !== giveaway.guildId) {
    throw new Error('The saved giveaway channel belongs to a different server.');
  }
  return channel.messages.fetch(giveaway.messageId);
}

async function updateGiveawayMessage(client, id) {
  const previous = messageUpdates.get(id) || Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const giveaway = await giveawayStore.getGiveaway(id);
    if (!giveaway || !giveaway.messageId) {
      throw new Error(`Giveaway ${id} has no saved message.`);
    }
    const message = await fetchGiveawayMessage(client, giveaway);
    await message.edit(buildGiveawayPayload(giveaway));
    return giveaway;
  });
  messageUpdates.set(id, operation);
  try {
    return await operation;
  } finally {
    if (messageUpdates.get(id) === operation) messageUpdates.delete(id);
  }
}

function clearTimer(id) {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
}

function scheduleRetry(client, id) {
  if (!serviceRunning) return;
  clearTimer(id);
  const timer = setTimeout(() => {
    timers.delete(id);
    void finishGiveaway(client, id, false).catch((error) => {
      console.error(`[Giveaways] Could not retry giveaway ${id}:`, error);
      scheduleRetry(client, id);
    });
  }, retryDelayMs);
  timer.unref();
  timers.set(id, timer);
}

function scheduleGiveaway(client, giveaway) {
  if (!serviceRunning || giveaway.status !== 'active') return;
  clearTimer(giveaway.id);
  const delay = Math.min(
    Math.max(0, giveaway.endsAt - Date.now()),
    maxTimerDelayMs
  );
  const timer = setTimeout(() => {
    timers.delete(giveaway.id);
    if (giveaway.endsAt > Date.now()) {
      scheduleGiveaway(client, giveaway);
      return;
    }
    void finishGiveaway(client, giveaway.id, false).catch((error) => {
      console.error(`[Giveaways] Could not finish giveaway ${giveaway.id}:`, error);
      scheduleRetry(client, giveaway.id);
    });
  }, delay);
  timer.unref();
  timers.set(giveaway.id, timer);
}

async function finishGiveaway(client, id, force) {
  let endedNow = false;
  const giveaway = await giveawayStore.updateGiveaway(id, (current) => {
    if (current.status !== 'active' || (!force && current.endsAt > Date.now())) {
      return current;
    }
    endedNow = true;
    current.status = 'ended';
    current.endedAt = Date.now();
    current.winners = drawWinners(current.participants, current.winnerCount);
    return current;
  });
  if (!giveaway) throw new Error(`Giveaway ${id} was not found.`);
  if (giveaway.status === 'active') {
    scheduleGiveaway(client, giveaway);
    return { giveaway, endedNow: false };
  }
  if (giveaway.status !== 'ended') {
    throw new Error(`Giveaway ${id} is not active.`);
  }

  clearTimer(id);
  await updateGiveawayMessage(client, id);
  return { giveaway, endedNow };
}

async function requireManagementRole(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    throw new Error('/giveaway can only be used in a server.');
  }
  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (!member.roles.cache.has(config.managementRoleId)) {
    throw new Error('Only members with the management role can manage giveaways.');
  }
}

async function createGiveaway(interaction) {
  const channel = interaction.channel;
  if (!channel?.isTextBased() || !channel.send) {
    throw new Error('Run /giveaway create in a text channel where I can post the giveaway.');
  }
  const prize = interaction.options.getString('prize', true).trim();
  const description = interaction.options.getString('description', true).trim();
  if (!prize) throw new Error('Giveaway prize cannot be empty.');
  if (!description) throw new Error('Giveaway description cannot be empty.');

  const endsAt = Date.now() + parseDuration(
    interaction.options.getString('duration', true)
  );
  const giveaway = await giveawayStore.createGiveaway({
    status: 'creating',
    guildId: interaction.guildId,
    channelId: channel.id,
    messageId: null,
    hostId: interaction.user.id,
    prize,
    description,
    endsAt,
    winnerCount: interaction.options.getInteger('winners') || 1,
    participants: [],
    winners: [],
    createdAt: Date.now(),
    endedAt: null
  });

  let message;
  try {
    message = await channel.send(buildGiveawayPayload({
      ...giveaway,
      status: 'active'
    }));
    const activeGiveaway = await giveawayStore.updateGiveaway(giveaway.id, (current) => ({
      ...current,
      status: 'active',
      messageId: message.id
    }));
    if (!activeGiveaway || activeGiveaway.status !== 'active') {
      throw new Error(`Could not save giveaway ${giveaway.id} after posting it.`);
    }
    if (serviceRunning) scheduleGiveaway(interaction.client, activeGiveaway);
  } catch (error) {
    await giveawayStore.updateGiveaway(giveaway.id, (current) => ({
      ...current,
      status: 'cancelled'
    })).catch((saveError) => {
      console.error(`[Giveaways] Could not mark failed giveaway ${giveaway.id} as cancelled:`, saveError);
    });
    if (message) {
      await message.delete().catch((deleteError) => {
        console.error(`[Giveaways] Could not remove incomplete giveaway ${giveaway.id}:`, deleteError);
      });
    }
    throw error;
  }

  return interaction.editReply({
    content: `Created giveaway **${giveaway.id}** in this channel.`
  });
}

async function endGiveawayCommand(interaction) {
  const id = normalizeGiveawayId(interaction.options.getString('giveaway_id', true));
  const giveaway = await giveawayStore.getGiveaway(id);
  if (!giveaway || giveaway.guildId !== interaction.guildId) {
    throw new Error(`Giveaway ${id} was not found in this server.`);
  }
  const result = await finishGiveaway(interaction.client, id, true);
  if (!result.endedNow) throw new Error(`Giveaway ${id} has already ended.`);
  return interaction.editReply({ content: `Ended giveaway **${id}**.` });
}

async function rerollGiveawayCommand(interaction) {
  const id = normalizeGiveawayId(interaction.options.getString('giveaway_id', true));
  const existing = await giveawayStore.getGiveaway(id);
  if (!existing || existing.guildId !== interaction.guildId) {
    throw new Error(`Giveaway ${id} was not found in this server.`);
  }

  let rerolled = false;
  const giveaway = await giveawayStore.updateGiveaway(id, (current) => {
    if (current.status !== 'ended') return current;
    const winners = drawWinners(
      current.participants,
      current.winnerCount,
      current.winners
    );
    if (!winners.length) {
      throw new Error('There are no new eligible entrants to choose as winners.');
    }
    current.winners = winners;
    rerolled = true;
    return current;
  });
  if (!giveaway || !rerolled) {
    throw new Error(`Giveaway ${id} must be ended before it can be rerolled.`);
  }
  await updateGiveawayMessage(interaction.client, id);
  return interaction.editReply({ content: `Rerolled the winners for giveaway **${id}**.` });
}

async function handleCommand(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    throw new Error('/giveaway can only be used in a server.');
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await requireManagementRole(interaction);

  switch (interaction.options.getSubcommand()) {
    case 'create':
      return createGiveaway(interaction);
    case 'end':
      return endGiveawayCommand(interaction);
    case 'reroll':
      return rerollGiveawayCommand(interaction);
    default:
      throw new Error('That giveaway action is not available.');
  }
}

async function handleInteraction(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    throw new Error('Giveaways can only be joined in a server.');
  }
  const [, action, rawId] = interaction.customId.split(':');
  if (action !== 'join' || !rawId) {
    throw new Error('That giveaway control is not available.');
  }
  const id = normalizeGiveawayId(rawId);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  let entered;
  const giveaway = await giveawayStore.updateGiveaway(id, (current) => {
    if (current.status !== 'active' || current.guildId !== interaction.guildId) {
      return current;
    }
    const index = current.participants.indexOf(interaction.user.id);
    entered = index === -1;
    if (entered) {
      current.participants.push(interaction.user.id);
    } else {
      current.participants.splice(index, 1);
    }
    return current;
  });
  if (!giveaway || giveaway.guildId !== interaction.guildId) {
    throw new Error(`Giveaway ${id} was not found in this server.`);
  }
  if (entered === undefined) throw new Error('This giveaway has already ended.');

  await updateGiveawayMessage(interaction.client, id);
  return interaction.editReply({
    content: entered ? 'You joined the giveaway!' : 'You left the giveaway.'
  });
}

function handlesCommand(interaction) {
  return interaction.isChatInputCommand() && interaction.commandName === 'giveaway';
}

function handlesInteraction(interaction) {
  return interaction.isButton() && interaction.customId.startsWith('giveaway:join:');
}

function startGiveaways(client) {
  serviceRunning = true;
  void giveawayStore.getState().then(async (state) => {
    for (const giveaway of Object.values(state.giveaways)) {
      if (!serviceRunning) return;
      if (giveaway.status === 'creating') {
        await giveawayStore.updateGiveaway(giveaway.id, (current) => ({
          ...current,
          status: 'cancelled'
        }));
      } else if (giveaway.status === 'active') {
        scheduleGiveaway(client, giveaway);
      } else if (giveaway.status === 'ended') {
        void updateGiveawayMessage(client, giveaway.id).catch((error) => {
          console.error(`[Giveaways] Could not refresh ended giveaway ${giveaway.id}:`, error);
          scheduleRetry(client, giveaway.id);
        });
      }
    }
  }).catch((error) => {
    console.error('[Giveaways] Could not load saved giveaways:', error);
  });

  return () => {
    serviceRunning = false;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  };
}

module.exports = {
  buildGiveawayPayload,
  handlesCommand,
  handlesInteraction,
  handleCommand,
  handleInteraction,
  parseDuration,
  startGiveaways
};
