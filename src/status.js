const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder
} = require('discord.js');

const refreshIntervalMs = 60_000;
const dataDirectory = path.join(__dirname, '..', 'data');
const statusMessagePath = path.join(dataDirectory, 'status-message.json');

function formatUptime(milliseconds) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];

  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

function buildStatusContainer(client) {
  const ping = Math.round(client.ws.ping);
  const latency = ping >= 0 ? `\`${ping} ms\`` : '`Connecting…`';
  const updatedAt = Math.floor(Date.now() / 1000);
  return new ContainerBuilder()
    .setAccentColor(0x5865F2)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('## Fade Management • Bot Status')
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large).setDivider(true)
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('🟢 **Bot Status:** Online')
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large).setDivider(true)
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `⚡ **Gateway Latency:** ${latency}  |  ⏱️ **Uptime:** \`${formatUptime(client.uptime || 0)}\``
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large).setDivider(true)
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Last Updated:** <t:${updatedAt}:R> · auto-refreshes every minute`
      )
    );
}

async function readStatusMessageId() {
  try {
    const state = JSON.parse(await fs.readFile(statusMessagePath, 'utf8'));
    if (typeof state.messageId !== 'string' || state.messageId.length === 0) {
      throw new Error('The saved status message ID is invalid.');
    }
    return state.messageId;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeStatusMessageId(messageId) {
  await fs.mkdir(dataDirectory, { recursive: true });
  const temporaryPath = `${statusMessagePath}.${process.pid}.tmp`;
  await fs.writeFile(temporaryPath, `${JSON.stringify({ messageId }, null, 2)}\n`, 'utf8');
  await fs.rename(temporaryPath, statusMessagePath);
}

function startStatusUpdater(client, config) {
  let messageId = null;
  let stateLoaded = false;
  let updating = false;

  async function updateStatus() {
    if (updating) return;
    updating = true;

    try {
      if (!stateLoaded) {
        messageId = await readStatusMessageId();
        stateLoaded = true;
      }

      const channel = await client.channels.fetch(config.statusChannelId);
      if (!channel?.isTextBased() || !channel.messages || !channel.send) {
        throw new Error(`Status channel ${config.statusChannelId} is not a text channel.`);
      }
      if (channel.guildId !== config.guildId) {
        throw new Error(`Status channel ${config.statusChannelId} is not in guild ${config.guildId}.`);
      }

      const payload = {
        components: [buildStatusContainer(client)],
        flags: MessageFlags.IsComponentsV2
      };
      let statusMessage = null;

      if (messageId) {
        try {
          statusMessage = await channel.messages.fetch(messageId);
        } catch (error) {
          if (error.code !== 10008) throw error;
          messageId = null;
        }
      }

      if (statusMessage && statusMessage.author.id !== client.user.id) {
        throw new Error(`Saved status message ${messageId} was not created by this bot.`);
      }

      if (statusMessage && !statusMessage.flags.has(MessageFlags.IsComponentsV2)) {
        await statusMessage.delete();
        statusMessage = null;
        messageId = null;
      }

      if (statusMessage) {
        await statusMessage.edit(payload);
      } else {
        statusMessage = await channel.send(payload);
        messageId = statusMessage.id;
        await writeStatusMessageId(messageId);
      }
    } catch (error) {
      console.error('Could not update the bot status message:', error);
    } finally {
      updating = false;
    }
  }

  void updateStatus();
  const timer = setInterval(() => {
    void updateStatus();
  }, refreshIntervalMs);

  return () => clearInterval(timer);
}

module.exports = { buildStatusContainer, formatUptime, startStatusUpdater };
