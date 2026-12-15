const staffTerms = /\b(?:staff|moderators?|mods?|administrators?|admins?|team)\b/i;
const applicationTerms = /\b(?:apply|applied|applying|applications?|apps?|hire|hiring|recruit(?:ment|ing)?|become|join|joining|volunteer|openings?|positions?|work\s+(?:with|for|as)|(?:can|could|may|want)\s+i\s+be)\b/i;
const replyText = 'We are **not** currently hiring staff. If you\'d like to recieve a ping when applications come out, head over to the [dashboard](https://discord.com/channels/1580737362303127633/1581178950141349908).';

function isStaffApplicationMessage(content) {
  return typeof content === 'string' &&
    staffTerms.test(content) &&
    applicationTerms.test(content);
}

async function replyToMessage(message, guildId, ignoredChannelId) {
  if (message.guildId !== guildId || message.author.bot || message.webhookId ||
      message.channelId === ignoredChannelId ||
      !isStaffApplicationMessage(message.content)) return false;

  await message.reply({
    content: replyText,
    allowedMentions: { repliedUser: false }
  });
  return true;
}

module.exports = { isStaffApplicationMessage, replyToMessage, replyText };
