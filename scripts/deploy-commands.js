const { REST, Routes } = require('discord.js');
const config = require('../src/config');
const { commands } = require('../src/commands');

const rest = new REST({ version: '10' }).setToken(config.token);

rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body: commands })
  .then(() => {
    console.log(`Registered ${commands.length} slash commands in guild ${config.guildId}.`);
  })
  .catch((error) => {
    console.error('Could not register slash commands:', error);
    process.exitCode = 1;
  });
