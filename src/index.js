const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  ContainerBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder
} = require('discord.js');
const config = require('./config');
const communityDashboard = require('./community-dashboard');
const giveaways = require('./giveaways');
const music = require('./music');
const moderation = require('./commands');
const { acquireInstanceLock } = require('./instance-lock');
const { startHoneypot } = require('./honeypot');
const { startStatusUpdater } = require('./status');
const staffFaq = require('./staff-faq');
const tickets = require('./tickets');

const releaseInstanceLock = acquireInstanceLock();
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates
  ]
});
let stopStatusUpdater = () => {};
let stopHoneypot = () => {};
let stopTicketSystem = () => {};
let stopCommunityDashboard = () => {};
let stopMusic = () => {};
let stopGiveaways = () => {};

process.once('exit', releaseInstanceLock);

function shutdown(signal) {
  console.log(`${signal} received; shutting down.`);
  stopStatusUpdater();
  stopHoneypot();
  stopTicketSystem();
  stopCommunityDashboard();
  stopMusic();
  stopGiveaways();
  client.destroy();
  releaseInstanceLock();
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}.`);
  stopStatusUpdater = startStatusUpdater(client, config);
  stopHoneypot = startHoneypot(client, config);
  stopTicketSystem = tickets.startTicketSystem(client, config);
  stopCommunityDashboard = communityDashboard.startCommunityDashboard(client, config);
  stopMusic = music.startMusic(client);
  stopGiveaways = giveaways.startGiveaways(client);
});

client.on(Events.GuildMemberAdd, async (member) => {
  if (member.guild.id !== config.welcomeGuildId || !config.welcomeChannelId) return;

  try {
    const channel = await member.guild.channels.fetch(config.welcomeChannelId);
    if (!channel?.isTextBased() || !channel.send) {
      throw new Error(`Welcome channel ${config.welcomeChannelId} is not a text channel.`);
    }

    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('welcome:dashboard')
        .setLabel('Dashboard')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('welcome:development')
        .setLabel('Development')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('welcome-member-count')
        .setLabel(`Members: ${member.guild.memberCount.toLocaleString()}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true)
    );
    const container = new ContainerBuilder()
      .setAccentColor(0x5865F2)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `${config.welcomeEmoji} | Welcome <@${member.id}> to **Fade Interactive**! ` +
          'Please be sure to check out our latest development projects using the buttons below, and read our regulations.'
        )
      )
      .addSeparatorComponents(
        new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small).setDivider(true)
      )
      .addActionRowComponents(buttons);

    await channel.send({
      components: [container],
      flags: MessageFlags.IsComponentsV2
    });
  } catch (error) {
    console.error(`Could not send the welcome message for ${member.user.tag}:`, error);
  }
});

client.on(Events.MessageCreate, async (message) => {
  try {
    await staffFaq.replyToMessage(message, config.guildId, config.honeypotChannelId);
  } catch (error) {
    console.error(`Could not reply to staff-application question ${message.id}:`, error);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (music.handlesInteraction(interaction)) {
      await music.handleInteraction(interaction);
      return;
    }

    if (communityDashboard.handlesInteraction(interaction)) {
      await communityDashboard.handleInteraction(interaction, config);
      return;
    }

    if (tickets.handlesInteraction(interaction)) {
      await tickets.handleInteraction(interaction, config);
      return;
    }

    if (giveaways.handlesInteraction(interaction)) {
      await giveaways.handleInteraction(interaction);
      return;
    }

    if (interaction.isButton()) {
      const destinations = {
        'welcome:dashboard': { label: 'Dashboard', url: config.dashboardUrl },
        'welcome:development': { label: 'Development', url: config.developmentUrl }
      };
      const destination = destinations[interaction.customId];
      if (!destination) return;
      if (interaction.guildId !== config.welcomeGuildId ||
          interaction.channelId !== config.welcomeChannelId) {
        throw new Error('This welcome link is only available in the configured welcome channel.');
      }

      const openButton = new ButtonBuilder()
        .setLabel(`Open ${destination.label}`)
        .setStyle(ButtonStyle.Link)
        .setURL(destination.url);
      await interaction.reply({
        content: `Continue to ${destination.label}:`,
        components: [new ActionRowBuilder().addComponents(openButton)],
        ephemeral: true
      });
      return;
    }

    if (!interaction.isChatInputCommand()) return;
    if (giveaways.handlesCommand(interaction)) {
      await giveaways.handleCommand(interaction);
      return;
    }
    if (music.handlesCommand(interaction)) {
      await music.handleCommand(interaction);
      return;
    }
    await moderation.execute(interaction);
  } catch (error) {
    const action = interaction.isChatInputCommand()
      ? `/${interaction.commandName}`
      : `interaction ${interaction.customId}`;
    console.error(`${action} failed:`, error);
    const response = {
      content: error.message || 'The command failed. Check the bot logs for details.',
      ephemeral: true
    };
    if (interaction.deferred && !interaction.replied) {
      await interaction.editReply({ content: response.content }).catch((replyError) => {
        console.error('Could not update the interaction error response:', replyError);
      });
    } else if (interaction.replied) {
      await interaction.followUp(response).catch((replyError) => {
        console.error('Could not send the moderation error response:', replyError);
      });
    } else {
      await interaction.reply(response).catch((replyError) => {
        console.error('Could not send the moderation error response:', replyError);
      });
    }
  }
});

client.login(config.token).catch((error) => {
  console.error('The bot could not log in. Verify DISCORD_TOKEN and your network connection:', error);
  client.destroy();
  releaseInstanceLock();
  process.exitCode = 1;
});
