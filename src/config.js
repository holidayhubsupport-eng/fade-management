const dotenv = require('dotenv');

dotenv.config();

function required(name) {
  const value = process.env[name];
  if (!value || value.startsWith('PASTE_')) {
    throw new Error(`Set ${name} in your .env file before starting the bot.`);
  }
  return value;
}

module.exports = {
  token: required('DISCORD_TOKEN'),
  clientId: required('DISCORD_CLIENT_ID'),
  guildId: required('DISCORD_GUILD_ID'),
  statusChannelId: required('STATUS_CHANNEL_ID'),
  honeypotChannelId: process.env.HONEYPOT_CHANNEL_ID || '1581722706859139194',
  managementRoleId: process.env.MANAGEMENT_ROLE_ID || '1581510139289141370',
  ticketPanelChannelId: process.env.TICKET_PANEL_CHANNEL_ID || '1581179043141783602',
  generalTicketCategoryId: process.env.GENERAL_TICKET_CATEGORY_ID || '1581731588025090078',
  communityTicketCategoryId: process.env.COMMUNITY_TICKET_CATEGORY_ID || '1581731621520810077',
  generalSupportRoleId: process.env.GENERAL_SUPPORT_ROLE_ID || '1581510515686117536',
  communitySupportRoleId: process.env.COMMUNITY_SUPPORT_ROLE_ID || '1581510139289141370',
  communityDashboardChannelId: process.env.COMMUNITY_DASHBOARD_CHANNEL_ID || '1581178950141349908',
  communitySelfRoles: [
    {
      id: process.env.NEWS_PING_ROLE_ID || '1581523974444023868',
      name: 'News Ping',
      description: 'Get notified about server news'
    },
    {
      id: process.env.DEVELOPMENT_PING_ROLE_ID || '1581524020661329920',
      name: 'Development Ping',
      description: 'Get notified about development updates'
    },
    {
      id: process.env.HIRING_PING_ROLE_ID || '1581524062507892927',
      name: 'Hiring Ping',
      description: 'Get notified about hiring announcements'
    },
    {
      id: process.env.SHOWCASE_PING_ROLE_ID || '1581524083928203304',
      name: 'Showcase Ping',
      description: 'Get notified about showcase posts'
    }
  ],
  welcomeGuildId: process.env.WELCOME_GUILD_ID || required('DISCORD_GUILD_ID'),
  welcomeChannelId: process.env.WELCOME_CHANNEL_ID || '',
  welcomeEmoji: process.env.WELCOME_EMOJI || '👋',
  dashboardUrl: process.env.WELCOME_DASHBOARD_URL || '',
  developmentUrl: process.env.WELCOME_DEVELOPMENT_URL || ''
};
